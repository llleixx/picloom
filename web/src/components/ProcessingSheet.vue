<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { useQuery } from "@tanstack/vue-query";
import { ArrowLeft, Download, TriangleAlert } from "lucide-vue-next";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { t, locale } from "@/lib/i18n";
import {
  callApi,
  errorMessage,
  errorText,
  isAdmin,
  notify,
  session,
} from "@/lib/api";
import { useProcessingRuns } from "@/lib/processing";
import { localizePackage } from "../../../shared/config";
import type { FileView } from "../../../shared/api";
import type {
  ProcessingRun,
  ProcessingOption,
} from "../../../shared/processing";
import ProcessingParameters from "./ProcessingParameters.vue";
import ProcessingPreview from "./ProcessingPreview.vue";
import ProcessingPresetSheet from "./ProcessingPresetSheet.vue";

const route = useRoute(),
  router = useRouter();
const props = defineProps<{
  files?: FileView[];
  existing?: ProcessingRun;
  backLabel?: string;
}>();
const open = defineModel<boolean>({ required: true });
const emit = defineEmits<{ replaced: [id: string]; complete: [] }>();
const {
  first,
  items,
  failed,
  retryable,
  waiting,
  count,
  active,
  busy,
  error,
  pollingError,
  unconfirmed,
  completed,
  remaining,
  finished,
  start,
  confirm,
  cancel,
  retry,
  resume,
  refetch,
  resetPending,
} = useProcessingRuns(props.existing);

const options = useQuery({
  queryKey: ["processing-options", session.value?.user.id],
  queryFn: ({ signal }) => callApi("listProcessingOptions", { signal }),
  enabled: computed(() => !props.existing && !first.value),
  staleTime: 0,
});
const choices = computed(() => options.data.value ?? []);
const groups = computed(() =>
  (["plugin", "preset"] as const)
    .map((type) => ({
      type,
      entries: choices.value.filter((item) => item.source.type === type),
    }))
    .filter((group) => group.entries.length),
);
function keyOf(option: ProcessingOption) {
  return JSON.stringify(option.source);
}
function label(option: ProcessingOption) {
  return option.source.type === "plugin"
    ? localizePackage(option, locale.value).name + " · " + option.version
    : option.name;
}
const key = ref("");
const selected = computed(() =>
  choices.value.find((x) => keyOf(x) === key.value),
);
const values = ref<ProcessingOption["defaultParams"]>({});
const externalConfirmed = ref(false);
const saving = ref(false);
const ready = computed(
  () =>
    props.files?.filter((f) => f.status === "ready" && !f.backgroundPending) ??
    [],
);
const sample = ref(ready.value[0]?.id);
const skipped = computed(() => (props.files?.length ?? 0) - ready.value.length);
const onlyFailed = ref(false);
const displayed = computed(() =>
  onlyFailed.value ? failed.value : items.value,
);
const preview = ref<InstanceType<typeof ProcessingPreview>>();
const canUsePreview = computed(
  () => !busy.value && !active.value && preview.value?.ready,
);
const previewExpired = computed(
  () =>
    (unconfirmed.value ? items.value[0] : first.value)?.status === "expired",
);
const excluded = computed(() =>
  items.value.filter(
    (item) => item.status !== "preview" && item.status !== "waiting",
  ),
);
const eligible = computed(() => items.value.length - excluded.value.length);
const description = computed(() => {
  if (first.value?.preview)
    return t("manual.eligible", { count: eligible.value });
  if (first.value) return t("manual.count", { count: count.value });
  if (props.files?.length === 1) return props.files[0]?.logicalKey;
  return t("manual.count", { count: ready.value.length });
});
const approvalLabel = computed(() => {
  if (remaining.value) return t("manual.confirmAndSubmit");
  if (eligible.value > 1)
    return t("manual.confirmBatch", { count: eligible.value });
  return count.value > 1 ? t("manual.confirmOne") : t("manual.confirm");
});
const successCount = computed(
  () => items.value.filter((i) => i.status === "success").length,
);
const skippedCount = computed(
  () => items.value.filter((i) => i.status === "skipped").length,
);
const canSubmit = computed(
  () =>
    !busy.value &&
    selected.value &&
    ready.value.length &&
    (!selected.value.external || externalConfirmed.value),
);
const submittingAgain = computed(
  () => !!remaining.value && !!first.value && !unconfirmed.value,
);
const retrySelection = ref<string[]>([]);
const canRetry = computed(
  () =>
    retryable.value.length > 0 &&
    !active.value &&
    !submittingAgain.value &&
    !previewExpired.value,
);
watch(
  [canRetry, retryable],
  ([canRetry, items]) => {
    if (canRetry) retrySelection.value = items.map((item) => item.id);
  },
  { immediate: true },
);
const sampleName = computed(
  () => ready.value.find((f) => f.id === sample.value)?.logicalKey,
);
const errorTextValue = computed(
  () =>
    error.value ||
    pollingError.value ||
    (options.error.value && errorText(options.error.value)),
);

watch(key, () => {
  values.value = { ...selected.value?.defaultParams };
  externalConfirmed.value = false;
});
watch(
  [key, values, sample],
  () => {
    resetPending();
    error.value = "";
  },
  { deep: true },
);
watch(
  () => preview.value?.ready,
  (ready, wasReady) => {
    if (
      wasReady &&
      !ready &&
      route.query.compare === first.value?.id &&
      history.state?.viewer
    )
      router.back();
  },
);
watch(failed, (value) => {
  if (!value.length) onlyFailed.value = false;
});
watch(finished, (done) => {
  if (!done || props.existing || previewExpired.value) return;
  const item = items.value[0];
  if (
    props.files?.length === 1 &&
    item?.status === "success" &&
    item.resultFileId &&
    item.resultFileId !== item.fileId
  ) {
    notify({ key: "manual.replaced" });
    emit("replaced", item.resultFileId);
    return;
  }
  emit("complete");
});
async function submit() {
  const option = selected.value;
  if (!option || !canSubmit.value) return;
  const fileIds = ready.value.map((f) => f.id);
  if (option.kind === "transform" && sample.value) {
    const index = fileIds.indexOf(sample.value);
    if (index > 0) fileIds.unshift(...fileIds.splice(index, 1));
  }
  await start({
    fileIds,
    source: option.source,
    params: { ...values.value },
    confirmedExternal: externalConfirmed.value,
  });
  if (first.value) externalConfirmed.value = false;
}
function close() {
  if (!busy.value) open.value = false;
}
</script>
<template>
  <Sheet
    :open="open"
    @update:open="
      (v) => {
        if (!v) close();
      }
    "
  >
    <SheetContent
      :busy="busy"
      class="flex w-full flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl"
      data-testid="manual-processing"
    >
      <header class="flex items-start gap-2 border-b px-5 py-4 pr-12">
        <Button
          v-if="existing"
          class="-ml-2"
          variant="ghost"
          size="icon-sm"
          :disabled="busy"
          :aria-label="backLabel"
          @click="close"
          ><ArrowLeft aria-hidden="true"
        /></Button>
        <div class="min-w-0">
          <SheetTitle class="break-words">{{
            first?.name ?? t("manual.title")
          }}</SheetTitle>
          <SheetDescription class="mt-1 break-words">{{
            description
          }}</SheetDescription>
        </div>
      </header>
      <form
        v-if="!first"
        class="flex min-h-0 flex-1 flex-col"
        @submit.prevent="submit"
      >
        <fieldset class="editor-body min-w-0" :disabled="busy">
          <p v-if="skipped" class="text-sm text-warning">
            {{ t("manual.unavailable", { count: skipped }) }}
          </p>
          <p v-if="options.isPending.value" role="status" class="subtle">
            {{ t("ui.loading") }}
          </p>
          <div
            v-else-if="!choices.length && !options.error.value"
            class="space-y-3"
          >
            <p class="subtle">
              {{ isAdmin ? t("manual.noPlugins") : t("manual.noAccess") }}
            </p>
            <RouterLink
              v-if="isAdmin"
              class="text-sm text-primary underline"
              to="/app/config/processing-presets"
              >{{ t("manual.createPreset") }}</RouterLink
            >
          </div>
          <template v-else-if="choices.length">
            <label class="field"
              >{{ t("manual.choose") }}
              <select
                v-model="key"
                class="native-select w-full"
                required
                :aria-label="t('manual.choose')"
              >
                <option value="" disabled>{{ t("manual.placeholder") }}</option>
                <optgroup
                  v-for="group in groups"
                  :key="group.type"
                  :label="
                    group.type === 'plugin'
                      ? t('ui.plugins')
                      : t('manual.presets')
                  "
                >
                  <option
                    v-for="entry in group.entries"
                    :key="keyOf(entry)"
                    :value="keyOf(entry)"
                  >
                    {{ label(entry) }}
                  </option>
                </optgroup>
              </select>
            </label>
            <template v-if="selected">
              <label
                v-if="selected.kind === 'transform' && ready.length > 1"
                class="field"
                >{{ t("manual.sample") }}
                <select
                  v-model="sample"
                  class="native-select w-full"
                  :aria-label="t('manual.sample')"
                >
                  <option v-for="file in ready" :key="file.id" :value="file.id">
                    {{ file.logicalKey }}
                  </option>
                </select>
              </label>
              <ProcessingParameters
                :key="key"
                v-model="values"
                :schema="selected.paramsSchema"
                :localization="selected"
              />
              <p class="subtle">
                {{
                  selected.kind === "transform"
                    ? t("manual.previewHint")
                    : t("manual.organizeHint")
                }}
              </p>
              <label
                v-if="selected.external"
                class="flex items-start gap-2 text-sm text-warning"
              >
                <input
                  type="checkbox"
                  class="mt-1"
                  required
                  v-model="externalConfirmed"
                />
                {{ t("manual.acknowledge", { count: ready.length }) }}
              </label>
            </template>
          </template>
          <p v-if="errorTextValue" role="alert" class="error-box">
            {{ errorTextValue }}
            <Button
              v-if="options.error.value"
              type="button"
              variant="outline"
              size="sm"
              @click="options.refetch()"
              >{{ t("ui.retry") }}</Button
            >
          </p>
        </fieldset>
        <div class="editor-footer">
          <Button
            v-if="isAdmin && selected?.source.type === 'plugin'"
            type="button"
            size="sm"
            variant="link"
            class="mr-auto px-0 max-sm:w-full"
            :disabled="busy"
            @click="saving = true"
            >{{ t("manual.saveAs") }}</Button
          >
          <Button
            type="button"
            variant="outline"
            :disabled="busy"
            @click="close"
            >{{ t("ui.cancel") }}</Button
          >
          <Button type="submit" :disabled="!canSubmit" :loading="busy">{{
            selected?.kind === "organize"
              ? t("manual.start")
              : t("manual.preview")
          }}</Button>
        </div>
      </form>
      <template v-else>
        <div class="editor-body min-w-0">
          <template v-if="first.preview">
            <p v-if="skipped" class="text-sm text-warning">
              {{ t("manual.unavailable", { count: skipped }) }}
            </p>
            <div v-if="excluded.length" class="space-y-1 text-sm text-warning">
              <p>{{ t("manual.excluded", { count: excluded.length }) }}</p>
              <ul class="max-h-36 space-y-1 overflow-y-auto">
                <li v-for="item in excluded" :key="item.id" class="break-all">
                  {{
                    files?.find((f) => f.id === item.fileId)?.logicalKey ??
                    item.fileId
                  }}
                  ·
                  {{
                    item.error
                      ? errorMessage(item.error)
                      : t(`manual.status.${item.status}`)
                  }}
                </li>
              </ul>
            </div>
            <p v-if="remaining" class="text-sm text-warning">
              {{ t("manual.additional", { count: remaining }) }}
            </p>
            <p v-if="sampleName && count > 1" class="subtle break-all">
              {{ sampleName }}
            </p>
            <ProcessingPreview
              :key="first.preview.expiresAt"
              :run="first"
              :count="eligible"
              ref="preview"
              :sample-name="sampleName"
            />
          </template>
          <template v-else>
            <div class="space-y-2" role="status">
              <div class="flex items-center justify-between gap-2 text-sm">
                <span class="font-medium">{{
                  active && unconfirmed
                    ? t("manual.rendering")
                    : active
                      ? t("manual.running")
                      : t("manual.results")
                }}</span>
                <span class="tabular-nums">{{ completed }} / {{ count }}</span>
              </div>
              <progress
                class="h-2 w-full accent-primary"
                :value="completed"
                :max="Math.max(count, 1)"
                :aria-label="t('manual.progress')"
              />
              <p class="subtle">
                {{
                  t("manual.summary", {
                    success: successCount,
                    failed: failed.length,
                    skipped: skippedCount,
                  })
                }}
              </p>
            </div>
            <p v-if="unconfirmed && remaining" class="text-sm text-warning">
              {{ t("manual.additional", { count: remaining }) }}
            </p>
            <p v-else-if="active" class="subtle">
              {{ t("manual.background") }}
            </p>
            <p v-if="previewExpired" class="text-sm text-warning">
              {{ t("manual.expired") }}
            </p>
            <p v-if="submittingAgain" class="text-sm text-warning">
              {{ t("manual.notSent", { count: remaining }) }}
            </p>
            <label
              v-if="failed.length && items.length > 1"
              class="flex items-center gap-2 text-sm"
            >
              <input v-model="onlyFailed" type="checkbox" />{{
                t("manual.failedOnly")
              }}
            </label>
            <ul class="divide-y border-y text-sm">
              <li
                v-for="item in displayed"
                :key="item.id"
                class="space-y-1 py-3"
              >
                <div class="flex items-start justify-between gap-2">
                  <input
                    v-if="
                      canRetry &&
                      retryable.length > 1 &&
                      retryable.some((x) => x.id === item.id)
                    "
                    v-model="retrySelection"
                    :value="item.id"
                    type="checkbox"
                    class="mt-1"
                    :disabled="busy"
                    :aria-label="
                      t('manual.retryItem', {
                        name:
                          files?.find((f) => f.id === item.fileId)
                            ?.logicalKey ?? item.fileId,
                      })
                    "
                    @change="externalConfirmed = false"
                  />
                  <RouterLink
                    v-if="item.status === 'success' && item.currentFileId"
                    class="min-w-0 break-all text-primary underline"
                    :to="{
                      path: '/app/images',
                      query: {
                        ...$route.query,
                        file: item.currentFileId,
                        history: undefined,
                      },
                    }"
                  >
                    {{
                      files?.find((f) => f.id === item.fileId)?.logicalKey ??
                      item.currentFileId
                    }}
                  </RouterLink>
                  <span v-else class="min-w-0 flex-1 break-all">{{
                    files?.find((f) => f.id === item.fileId)?.logicalKey ??
                    item.fileId
                  }}</span>
                  <span
                    class="shrink-0 text-xs font-medium"
                    :class="{ 'text-destructive': item.status === 'failed' }"
                    >{{ t(`manual.status.${item.status}`) }}</span
                  >
                </div>
                <p v-if="item.error" class="text-destructive">
                  {{ errorMessage(item.error) }}
                </p>
                <p v-if="item.organization" class="subtle flex flex-wrap gap-3">
                  <span v-if="item.organization.tagIds"
                    >{{ t("organization.tags") }} ·
                    {{ item.organization.tagIds.length }}</span
                  >
                  <span v-if="item.organization.collectionIds"
                    >{{ t("organization.collections") }} ·
                    {{ item.organization.collectionIds.length }}</span
                  >
                </p>
                <details
                  v-if="item.details && Object.keys(item.details).length"
                >
                  <summary class="cursor-pointer text-xs text-muted-foreground">
                    {{ t("processingResults.details") }}
                  </summary>
                  <pre
                    class="max-h-52 overflow-auto whitespace-pre-wrap break-all rounded bg-muted p-2 text-xs"
                    >{{ JSON.stringify(item.details, null, 2) }}</pre>
                </details>
              </li>
            </ul>
            <label
              v-if="canRetry && first.external"
              class="flex items-start gap-2 text-sm text-warning"
            >
              <input
                type="checkbox"
                class="mt-1"
                :disabled="!retrySelection.length || busy"
                v-model="externalConfirmed"
              />{{ t("manual.confirmRetry", { count: retrySelection.length }) }}
            </label>
          </template>
          <p v-if="errorTextValue" role="alert" class="error-box break-words">
            <TriangleAlert :size="16" class="mr-1 inline" />{{ errorTextValue }}
            <Button
              v-if="pollingError"
              size="sm"
              type="button"
              variant="outline"
              @click="refetch"
              >{{ t("ui.retry") }}</Button
            >
          </p>
        </div>
        <div
          class="editor-footer"
          :class="
            first.preview &&
            'max-sm:grid max-sm:grid-cols-2 max-sm:px-4 max-sm:py-3'
          "
        >
          <template v-if="first.preview">
            <Button
              variant="outline"
              class="max-sm:px-1 max-sm:text-xs"
              :disabled="busy || active"
              @click="cancel(!existing)"
              >{{ existing ? t("manual.discard") : t("manual.adjust") }}</Button
            >
            <Button
              v-if="first.kind === 'transform'"
              as="a"
              variant="outline"
              class="aria-disabled:opacity-50 max-sm:gap-1 max-sm:px-1 max-sm:text-xs"
              :aria-disabled="!canUsePreview"
              :href="canUsePreview ? preview?.src : undefined"
              :download="preview?.filename"
              ><Download class="max-sm:hidden" aria-hidden="true" />{{
                count > 1
                  ? t("manual.downloadSample")
                  : t("manual.downloadResult")
              }}</Button
            >
            <Button
              class="max-sm:col-span-full max-sm:h-auto max-sm:whitespace-normal"
              :disabled="!canUsePreview"
              :loading="busy"
              @click="confirm"
              >{{ approvalLabel }}</Button
            >
          </template>
          <template v-else>
            <Button
              v-if="active || submittingAgain || waiting"
              variant="outline"
              :disabled="busy"
              @click="cancel()"
              >{{ t("manual.cancelPending") }}</Button
            >
            <Button v-if="submittingAgain" :disabled="busy" @click="resume">{{
              t("manual.resume")
            }}</Button>
            <Button
              v-if="!active && !existing && unconfirmed"
              :disabled="busy"
              variant="outline"
              @click="cancel(true)"
              >{{ t("manual.adjust") }}</Button
            >
            <Button
              v-if="canRetry"
              variant="outline"
              :disabled="
                busy ||
                !retrySelection.length ||
                (first.external && !externalConfirmed)
              "
              @click="
                retry(retrySelection, externalConfirmed);
                externalConfirmed = false;
              "
              >{{
                retryable.length > 1
                  ? t("manual.retrySelected", { count: retrySelection.length })
                  : t("manual.retry")
              }}</Button
            >
            <Button :disabled="busy" @click="close">{{ t("ui.close") }}</Button>
          </template>
        </div>
      </template>
      <ProcessingPresetSheet
        v-if="saving && selected"
        v-model="saving"
        :seed="{ option: selected, params: values }"
      />
    </SheetContent>
  </Sheet>
</template>
