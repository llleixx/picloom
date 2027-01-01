<script setup lang="ts">
import OrganizationEditor from "./OrganizationEditor.vue";
import ReplaceImage from "./ReplaceImage.vue";
import AccessLinkBuilder from "./AccessLinkBuilder.vue";
import DeleteScope from "./DeleteScope.vue";
import ProcessingSheet from "./ProcessingSheet.vue";
import { onImagesProcessed } from "@/lib/processing";
import ProcessingStatus from "./ProcessingStatus.vue";
import { canOfferRetry, useFileOperations } from "@/lib/file-operations";
import { t } from "@/lib/i18n";
import { computed, ref, watch } from "vue";
import {
  Expand,
  ChevronLeft,
  ChevronRight,
  Copy,
  UserRound,
  X,
} from "lucide-vue-next";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetClose,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import type { FileView } from "../../../shared/api";
import {
  callApi,
  errorMessage,
  errorText,
  queryClient,
  isAdmin,
  copy,
} from "@/lib/api";
import { date, size, fileStatus } from "@/lib/utils";
import ImagePreview from "./ImagePreview.vue";
import { apiPath } from "@/lib/api-contract";
import { removeFiles } from "@/lib/library-api";
const props = defineProps<{
    id: string;
    open: boolean;
    sourceId?: string;
    canPrevious?: boolean;
    canNext?: boolean;
    navigating?: boolean;
    navigationError?: string;
  }>(),
  emit = defineEmits<{
    close: [];
    view: [];
    previous: [];
    next: [];
    replaced: [id: string];
  }>();
const processing = ref(false);
const {
  detail,
  file,
  missing,
  operations,
  pipeline,
  operationError,
  retrying,
  retryTask,
} = useFileOperations(
  props.id,
  computed(() => props.open && !processing.value),
);
onImagesProcessed((items) => {
  if (processing.value) return;
  const item = items.find((item) => item.fileId === props.id);
  if (!item) return;
  if (item.currentFileId && item.currentFileId !== props.id) {
    if (props.open) emit("replaced", item.currentFileId);
  } else void detail.refetch();
});
watch(
  () => props.open && missing.value,
  (gone) => {
    if (gone) emit("close");
  },
);
const restoring = ref(false);
async function restoreAccess() {
  restoring.value = true;
  operationError.value = "";
  try {
    await callApi("unblockFile", { params: { id: props.id } });
    await detail.refetch();
    await queryClient.invalidateQueries({ queryKey: ["files"] });
  } catch (error) {
    operationError.value = errorText(error);
  } finally {
    restoring.value = false;
  }
}
const storagePanel = ref<HTMLDetailsElement>();
const replicas = computed(() => {
  const current = operations.data.value;
  return current?.replicas.map((replica) => ({
    ...replica,
    tasks: current.tasks.filter(
      (task) => task.kind !== "action" && task.replicaId === replica.id,
    ),
  }));
});
const storageFailures = computed(
  () =>
    operations.data.value?.tasks.filter(
      (task) => task.kind !== "action" && canOfferRetry(task),
    ).length,
);
function inspectStorage() {
  const panel = storagePanel.value;
  if (panel) {
    panel.open = true;
    panel.querySelector("summary")?.focus();
    panel.scrollIntoView({ block: "nearest" });
  }
}
const operationStatuses = computed<Record<string, string>>(() => ({
  pending: t("ui.pending"),
  running: t("ui.running"),
  success: t("ui.completed"),
  failed: t("ui.failed"),
  cancelled: t("ui.cancelled"),
  writing: t("ui.writing"),
  ready: t("ui.ready"),
  write_failed: t("ui.writeFailed"),
  delete_pending: t("ui.pendingDeletion"),
  deleting: t("ui.deleting"),
  delete_failed: t("ui.deleteFailed"),
  deleted: t("removal.removed"),
}));
const confirming = ref(false),
  deleting = ref(false),
  deleteError = ref("");
function navigateKey(event: KeyboardEvent) {
  if (
    confirming.value ||
    processing.value ||
    deleting.value ||
    props.navigating ||
    event.defaultPrevented ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey
  )
    return;
  const target = event.target as HTMLElement | null;
  if (
    target?.closest(
      "input,textarea,select,[contenteditable=true],[role=menu],[role=option],summary",
    )
  )
    return;
  if (event.key === "ArrowLeft" && props.canPrevious) {
    event.preventDefault();
    emit("previous");
  }
  if (event.key === "ArrowRight" && props.canNext) {
    event.preventDefault();
    emit("next");
  }
}
const deleteWhole = ref(false),
  removalMode = ref<"delete" | "detach">("delete"),
  replicaTarget = ref("");
const replicaScope = computed(
  () => !!replicaTarget.value || (!!props.sourceId && !deleteWhole.value),
);
const removalTitle = computed(() =>
  t(
    removalMode.value === "detach"
      ? replicaScope.value
        ? "removal.detachReplicaTitle"
        : "removal.detachImageTitle"
      : replicaScope.value
        ? "removal.deleteReplicaTitle"
        : "ui.deleteImage2",
  ),
);
const deletionNeedsRetry = computed(() => {
  if (removalMode.value !== "delete") return false;
  if (file.value?.status === "delete_failed") return true;
  const target = operations.data.value?.replicas.find((replica) =>
    replicaTarget.value
      ? replica.id === replicaTarget.value
      : props.sourceId &&
        !deleteWhole.value &&
        replica.instanceId === props.sourceId,
  );
  return (
    target?.status === "delete_failed" &&
    !operations.data.value?.tasks.some(
      (task) =>
        task.replicaId === target.id &&
        ["pending", "running"].includes(task.status),
    )
  );
});
function confirmRemoval(replicaId = "") {
  removalMode.value = "delete";
  replicaTarget.value = replicaId;
  deleteWhole.value = false;
  deleteError.value = "";
  confirming.value = true;
}
async function remove() {
  if (deletionNeedsRetry.value) return;
  deleting.value = true;
  deleteError.value = "";
  try {
    const id = props.id;
    if (replicaTarget.value) {
      const params = { id, replicaId: replicaTarget.value };
      if (removalMode.value === "detach")
        await callApi("detachReplica", {
          params,
          body: { confirm: true, includeLast: true },
        });
      else
        await callApi("deleteReplica", {
          params,
          query: { includeLast: true },
        });
    } else if (props.sourceId && !deleteWhole.value) {
      const result = await removeFiles(removalMode.value, {
        ids: [id],
        sourceId: props.sourceId,
        includeLast: true,
      });
      if (!result.results[0]?.accepted)
        throw new Error(errorMessage(result.results[0]?.error));
    } else {
      if (removalMode.value === "detach")
        await callApi("detachFile", {
          params: { id },
          body: { confirm: true },
        });
      else await callApi("deleteFile", { params: { id } });
      queryClient.setQueryData<FileView>(["file", props.id], (old) =>
        old
          ? {
              ...old,
              status: removalMode.value === "detach" ? "deleted" : "deleting",
              error: null,
            }
          : old,
      );
    }
    if (isAdmin.value) await operations.refetch();
    confirming.value = false;
    await queryClient.invalidateQueries({ queryKey: ["files"] });
    await detail.refetch();
  } catch (e) {
    deleteError.value = errorText(e);
  } finally {
    deleting.value = false;
  }
}
</script>
<template>
  <Sheet
    :open="open"
    :unmount-on-hide="false"
    @update:open="
      (value) => {
        if (!value) emit('close');
      }
    "
  >
    <SheetContent
      @keydown="navigateKey"
      hide-close
      class="flex h-dvh w-full flex-col gap-0 overflow-hidden p-0 sm:max-w-xl"
    >
      <header
        class="flex shrink-0 items-start gap-2 border-b px-4 py-4 sm:px-6"
      >
        <div class="min-w-0 flex-1">
          <SheetTitle class="truncate text-base" :title="file?.logicalKey">{{
            file?.logicalKey.split("/").pop() ?? t("ui.imageDetails")
          }}</SheetTitle>
          <SheetDescription class="sr-only">{{
            t("ui.imageDetails")
          }}</SheetDescription>
          <div
            v-if="file"
            class="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted-foreground"
          >
            <span>{{
              file.mimeType
                ?.replace("image/", "")
                .replace("svg+xml", "svg")
                .toUpperCase() ?? t("ui.unknown")
            }}</span
            ><span>· {{ file.width ?? "—" }} × {{ file.height ?? "—" }}</span
            ><span>· {{ size(file.byteSize) }}</span>
            <span
              v-if="isAdmin"
              class="inline-flex min-w-0 items-center gap-1"
              :title="t('users.owner')"
              ><UserRound :size="12" class="shrink-0" /><span
                class="truncate"
                >{{
                  file.ownerName ??
                  file.ownerId ??
                  file.guestIp ??
                  t("users.guest")
                }}</span
              ></span
            >
            <span
              v-if="file.status !== 'ready'"
              class="rounded bg-muted px-1.5 py-0.5 text-foreground"
              >{{ fileStatus(file) }}</span
            >
          </div>
        </div>
        <div class="flex shrink-0 gap-0.5 max-sm:[&>button]:size-10">
          <Button
            variant="ghost"
            size="icon-sm"
            :disabled="!canPrevious || navigating || deleting || confirming"
            :aria-label="t('images.previousImage')"
            @click="emit('previous')"
            ><ChevronLeft
          /></Button>
          <Button
            variant="ghost"
            size="icon-sm"
            :disabled="!canNext || navigating || deleting || confirming"
            :aria-label="t('images.nextImage')"
            @click="emit('next')"
            ><ChevronRight
          /></Button>
          <SheetClose as-child>
            <Button variant="ghost" size="icon-sm" :aria-label="t('ui.close')"
              ><X
            /></Button>
          </SheetClose>
        </div>
      </header>
      <div
        class="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6"
        data-testid="detail-body"
      >
        <p v-if="navigationError" role="alert" class="error-box">
          {{ navigationError }}
        </p>
        <p v-if="detail.isPending.value" role="status" class="subtle">
          {{ t("ui.loading") }}
        </p>
        <div
          v-else-if="detail.error.value"
          role="alert"
          class="error-box flex flex-wrap items-center justify-between gap-3"
        >
          <span>{{ errorText(detail.error.value) }}</span>
          <Button variant="outline" size="sm" @click="detail.refetch()">{{
            t("ui.retry")
          }}</Button>
        </div>
        <template v-else-if="file">
          <div
            v-if="
              file.status === 'ready' || (isAdmin && file.status === 'blocked')
            "
            class="relative h-[clamp(12rem,32dvh,20rem)] overflow-hidden rounded-lg border"
          >
            <ImagePreview
              :src="apiPath('previewFile', { id: file.id })"
              contain
            />
            <button
              type="button"
              class="absolute inset-0 flex cursor-zoom-in items-start justify-end p-2 focus-visible:-outline-offset-2"
              :aria-label="t('viewer.open')"
              :title="t('viewer.open')"
              @click="emit('view')"
            >
              <span
                class="grid size-9 place-items-center rounded-md bg-black/60 text-white"
                ><Expand :size="18"
              /></span>
            </button>
          </div>
          <div
            v-else
            class="rounded-lg bg-muted px-4 py-8 text-center text-sm"
            role="status"
          >
            {{ fileStatus(file) }}
            <p
              v-if="file.status === 'deleting'"
              class="mt-2 text-xs text-muted-foreground"
            >
              {{ t("ui.publicAccessDisabledCleanupPending") }}
            </p>
          </div>
          <div v-if="file.ownerId !== null">
            <OrganizationEditor :files="[file]" />
          </div>
          <div
            v-if="file.status === 'blocked'"
            class="flex flex-wrap items-center gap-2 text-sm"
          >
            <span class="text-muted-foreground">{{
              t("images.blockedHint")
            }}</span
            ><Button
              v-if="isAdmin"
              variant="outline"
              size="sm"
              :loading="restoring"
              @click="restoreAccess"
              >{{ t("images.restoreAccess") }}</Button
            >
          </div>
          <p v-if="file.error" class="error-box">
            {{
              file.error === "DELETE_FAILED"
                ? t("ui.cleanupFailedCheckStorageIfRetriesKeep")
                : errorMessage(file.error)
            }}
          </p>
          <p v-if="operationError" role="alert" class="error-box">
            {{ operationError }}
          </p>
          <Button
            v-if="isAdmin && storageFailures"
            variant="link"
            size="sm"
            class="h-auto p-0 text-destructive"
            @click="inspectStorage"
            >{{
              t("images.storageFailures", { count: storageFailures })
            }}</Button
          >
          <AccessLinkBuilder
            v-if="file.status === 'ready'"
            :key="file.id"
            :url="file.url"
          />
          <div
            v-if="
              file.status === 'ready' ||
              file.status === 'blocked' ||
              (isAdmin && (pipeline || file.processingResults?.length))
            "
            class="flex flex-wrap items-center gap-3 border-t pt-3"
          >
            <Button
              v-if="file.status === 'ready'"
              size="sm"
              variant="outline"
              :disabled="file.backgroundPending"
              @click="processing = true"
              >{{ t("manual.process") }}</Button
            >
            <RouterLink
              :to="{ query: { ...$route.query, history: file.id } }"
              aria-haspopup="dialog"
              class="flex flex-wrap items-center gap-2 text-sm text-primary"
              :aria-label="t('manual.history')"
              :aria-describedby="
                isAdmin && pipeline ? 'pipeline-status' : undefined
              "
            >
              <span class="underline underline-offset-4">{{
                t("manual.history")
              }}</span>
              <span
                v-if="isAdmin && pipeline"
                id="pipeline-status"
                class="flex items-center gap-1.5 text-xs text-muted-foreground"
              >
                {{ t("ui.postSaveAction") }}
                <ProcessingStatus :status="pipeline.status" />
              </span>
            </RouterLink>
          </div>
          <details
            open
            class="group/information border-t pt-3"
            data-testid="file-information"
          >
            <summary
              role="button"
              class="flex cursor-pointer list-none flex-wrap items-center gap-2 text-sm font-medium [&::-webkit-details-marker]:hidden"
            >
              <ChevronRight
                :size="14"
                class="group-open/information:rotate-90"
              />
              {{ t("images.fileInformation") }}
            </summary>
            <dl
              class="mt-3 grid grid-cols-1 gap-x-4 gap-y-1 text-sm [&>dd]:mb-2 sm:grid-cols-[6rem_minmax(0,1fr)] sm:gap-y-3 sm:[&>dd]:mb-0"
            >
              <template v-if="file.origin"
                ><dt class="text-muted-foreground">
                  {{ t("organization.origin") }}
                </dt>
                <dd>
                  {{
                    t(
                      file.origin.kind === "import"
                        ? "organization.import"
                        : "organization.upload",
                    )
                  }}
                  ·
                  {{
                    file.origin.userName ??
                    file.origin.userId ??
                    file.guestIp ??
                    t("users.guest")
                  }}
                </dd></template
              >
              <dt class="text-muted-foreground">{{ t("ui.logicalPath") }}</dt>
              <dd class="break-all">{{ file.logicalKey }}</dd>
              <template v-if="file.storageKey !== file.logicalKey">
                <dt class="text-muted-foreground">{{ t("ui.storagePath") }}</dt>
                <dd class="break-all">{{ file.storageKey }}</dd>
              </template>
              <dt class="text-muted-foreground">{{ t("ui.fileId") }}</dt>
              <dd class="flex min-w-0 items-start gap-2">
                <span class="min-w-0 flex-1 break-all font-mono text-xs">{{
                  file.id
                }}</span
                ><Button
                  variant="ghost"
                  size="icon-sm"
                  :aria-label="t('ui.copyId')"
                  @click="copy(file.id)"
                  ><Copy
                /></Button>
              </dd>
              <dt class="text-muted-foreground">{{ t("ui.created") }}</dt>
              <dd>{{ date(file.createdAt) }}</dd>
            </dl>
          </details>
          <details
            v-if="isAdmin"
            ref="storagePanel"
            open
            class="group/storage border-t pt-3"
            data-testid="file-storage"
          >
            <summary
              role="button"
              class="flex cursor-pointer list-none flex-wrap items-center gap-2 text-sm font-medium [&::-webkit-details-marker]:hidden"
            >
              <ChevronRight :size="14" class="group-open/storage:rotate-90" />{{
                t("ui.storage")
              }}
              <span
                class="ml-auto text-xs font-normal"
                :class="
                  storageFailures || operations.error.value
                    ? 'text-destructive'
                    : 'text-muted-foreground'
                "
              >
                {{
                  t("images.replicaCount", {
                    count: operations.data.value?.replicas.length ?? 0,
                  })
                }}<template v-if="storageFailures">
                  · {{ t("images.replicaError") }}</template
                >
              </span>
            </summary>
            <div class="mt-3 space-y-3">
              <div
                v-if="operations.error.value"
                role="alert"
                class="error-box flex flex-wrap items-center justify-between gap-3"
              >
                <span>{{ errorText(operations.error.value) }}</span>
                <Button
                  variant="outline"
                  size="sm"
                  @click="operations.refetch()"
                  >{{ t("ui.retry") }}</Button
                >
              </div>
              <div
                v-for="replica in replicas"
                :key="replica.id"
                class="border-b py-2.5 text-sm last:border-0"
                data-testid="replica-row"
              >
                {{
                  replica.instanceDeleted
                    ? t("replicas.instanceDeleted", { id: replica.instanceId })
                    : replica.name
                }}
                ·
                {{ operationStatuses[replica.status] ?? replica.status }}
                <Button
                  v-if="
                    [
                      'ready',
                      'blocked',
                      'failed',
                      'delete_failed',
                      'deleting',
                    ].includes(file.status) &&
                    [
                      'ready',
                      'pending',
                      'write_failed',
                      'delete_failed',
                    ].includes(replica.status) &&
                    !replica.tasks.some((task) => task.status === 'running')
                  "
                  variant="ghost"
                  size="sm"
                  class="ml-2"
                  @click="confirmRemoval(replica.id)"
                  >{{ t("replicas.delete") }}</Button
                >
                <details
                  v-for="task in replica.tasks"
                  :key="task.id"
                  class="mt-2 text-sm"
                  :open="task.status === 'failed'"
                >
                  <summary class="cursor-pointer text-muted-foreground">
                    {{
                      t(
                        task.kind === "write"
                          ? "ui.replication"
                          : "ui.replicaDeletion",
                      )
                    }}
                    · {{ operationStatuses[task.status] }}
                  </summary>
                  <p class="mt-1 subtle">
                    {{ t("tasks.attempts", { count: task.attempts }) }}
                    <span v-if="task.error">
                      · {{ errorMessage(task.error) }}</span
                    >
                  </p>
                  <div
                    v-if="canOfferRetry(task)"
                    class="mt-2 flex flex-wrap items-center gap-2"
                  >
                    <Button
                      variant="outline"
                      size="sm"
                      :loading="retrying === task.id"
                      :disabled="!!retrying || !!task.retryError"
                      @click="retryTask(task.id)"
                      >{{ t("ui.retry") }}</Button
                    >
                    <span v-if="task.retryError" class="subtle">
                      {{ errorMessage(task.retryError) }}
                    </span>
                  </div>
                </details>
              </div>
            </div>
          </details>
        </template>
      </div>
      <footer
        v-if="
          file &&
          !['deleted', 'deleting'].includes(file.status) &&
          (isAdmin || file.status !== 'delete_failed')
        "
        class="flex shrink-0 items-center justify-between gap-2 border-t px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6"
        data-testid="detail-actions"
      >
        <ReplaceImage
          v-if="file.status === 'ready'"
          :file="file"
          @replaced="(id) => emit('replaced', id)"
        />
        <Button
          variant="ghost"
          size="sm"
          class="ml-auto text-destructive hover:bg-destructive/10 hover:text-destructive"
          @click="confirmRemoval()"
          >{{
            t(props.sourceId ? "replicas.delete" : "ui.deleteImage")
          }}</Button
        >
      </footer>
      <ProcessingSheet
        v-if="file && processing"
        v-model="processing"
        :files="[file]"
        @replaced="(id) => emit('replaced', id)"
        @complete="detail.refetch()"
      />
      <Dialog
        :open="confirming"
        @update:open="
          (value) => {
            if (!deleting) confirming = value;
          }
        "
        ><DialogContent :busy="deleting"
          ><DialogTitle>{{ removalTitle }}</DialogTitle
          ><DialogDescription class="sr-only">{{
            t(
              removalMode === "detach"
                ? "removal.detachHint"
                : "removal.deleteHint",
            )
          }}</DialogDescription>
          <DeleteScope
            v-if="isAdmin"
            :scoped="!!(props.sourceId || replicaTarget)"
            :allow-whole="!!props.sourceId && !replicaTarget"
            v-model:mode="removalMode"
            v-model:whole="deleteWhole"
            :preserve-option="false"
            :disabled="deleting"
          />
          <p v-if="!isAdmin" class="subtle">{{ t("removal.deleteHint") }}</p>
          <p v-if="deletionNeedsRetry" class="subtle">
            {{ t("removal.retryHint") }}
          </p>
          <p v-if="deleteError" role="alert" class="error-box">
            {{ deleteError }}
          </p>
          <div class="flex justify-end gap-2">
            <Button
              variant="outline"
              :disabled="deleting"
              @click="confirming = false"
              >{{ t("ui.cancel") }}</Button
            ><Button
              variant="destructive"
              :loading="deleting"
              :disabled="deletionNeedsRetry"
              @click="remove"
              >{{
                deleting
                  ? t(
                      removalMode === "detach"
                        ? "removal.detaching"
                        : "ui.deletingNow",
                    )
                  : t(
                      removalMode === "detach"
                        ? "removal.confirmDetach"
                        : "ui.confirmDelete",
                    )
              }}</Button
            >
          </div></DialogContent
        ></Dialog
      >
    </SheetContent>
  </Sheet>
</template>
