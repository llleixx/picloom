<script setup lang="ts">
import { computed, ref, toRef, watch } from "vue";
import { onBeforeRouteUpdate, useRoute, useRouter } from "vue-router";
import { useQuery } from "@tanstack/vue-query";
import {
  ChevronLeft,
  ChevronRight,
  History,
  WandSparkles,
} from "lucide-vue-next";
import { t } from "@/lib/i18n";
import { callApi, errorText, isAdmin } from "@/lib/api";
import { date } from "@/lib/utils";
import {
  processingHistoryLimit as limit,
  useProcessingHistory,
} from "@/lib/processing";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "@/components/ui/sheet";
import ProcessingSheet from "./ProcessingSheet.vue";
import PostSaveHistory from "./PostSaveHistory.vue";
import ProcessingStatus from "./ProcessingStatus.vue";

const props = defineProps<{ fileId?: string; fileName?: string }>();
const route = useRoute();
const router = useRouter();
const origin = router.resolve({
  query: { ...route.query, history: undefined },
}).fullPath;
onBeforeRouteUpdate((to, from) => {
  if (to.fullPath === origin && to.query.file !== from.query.file)
    return { query: { ...to.query, file: from.query.file }, replace: true };
});
function closeHistory() {
  if (router.options.history.state.back === origin) router.back();
  else void router.replace({ query: { ...route.query, history: undefined } });
}

const runList = ref<HTMLElement>();
const page = ref(0);
const history = useProcessingHistory({
  page,
  fileId: toRef(props, "fileId"),
  watchPreviews: true,
});
const pages = computed(() =>
  Math.ceil((history.data.value?.total ?? 0) / limit),
);
const selected = ref("");
watch(
  () => !!props.fileId,
  () => {
    page.value = 0;
    selected.value = "";
  },
);
watch(page, () => {
  selected.value = "";
  runList.value?.scrollIntoView({ block: "start" });
});
const detail = useQuery({
  queryKey: computed(() => ["processing-run", selected.value] as const),
  enabled: computed(() => !!selected.value),
  queryFn: ({ signal, queryKey }) =>
    callApi("getProcessingRun", {
      params: { id: queryKey[1] },
      signal,
    }),
  gcTime: 0,
  refetchOnWindowFocus: false,
});
function closeRun() {
  selected.value = "";
  void history.refetch();
}
</script>
<template>
  <Sheet
    :open="!detail.data.value"
    :unmount-on-hide="false"
    @update:open="closeHistory"
  >
    <SheetContent
      class="flex h-dvh w-full flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl"
      @escape-key-down.prevent="closeHistory"
    >
      <header class="shrink-0 border-b px-4 py-4 pr-12 sm:pl-6">
        <div class="flex items-center gap-2">
          <SheetTitle>{{
            t(fileId ? "manual.history" : "manual.tasks")
          }}</SheetTitle>
          <span v-if="!fileId && history.data.value" class="section-count">{{
            history.data.value.total
          }}</span>
        </div>
        <SheetDescription
          :class="fileId ? 'mt-1 truncate' : 'sr-only'"
          :title="fileName ?? fileId"
        >
          {{ fileName ?? fileId ?? t("manual.tasksHint") }}
        </SheetDescription>
      </header>
      <div
        :key="fileId ? 'file' : 'tasks'"
        class="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 sm:px-6"
      >
        <PostSaveHistory
          v-if="fileId && isAdmin"
          :key="fileId"
          :file-id="fileId"
        />
        <section
          ref="runList"
          :aria-label="t(fileId ? 'manual.independent' : 'manual.tasks')"
        >
          <header v-if="fileId" class="space-y-1 pt-5 pb-2">
            <div
              class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1"
            >
              <h3 class="flex items-center gap-2 text-sm font-semibold">
                <WandSparkles :size="16" aria-hidden="true" />
                {{ t("manual.independent") }}
              </h3>
              <RouterLink
                replace
                :to="{ query: { ...$route.query, history: 'all' } }"
                class="inline-flex items-center gap-1 text-sm text-primary underline underline-offset-4"
                >{{ t("manual.all")
                }}<ChevronRight aria-hidden="true" :size="14"
              /></RouterLink>
            </div>
            <p v-if="history.data.value?.items.length" class="subtle">
              {{ t("manual.independentHint") }}
            </p>
          </header>
          <p
            v-if="history.isPending.value"
            class="subtle py-8 text-center"
            role="status"
          >
            {{ t("ui.loading") }}
          </p>
          <p
            v-else-if="history.error.value"
            class="error-box my-4"
            role="alert"
          >
            {{ errorText(history.error.value) }}
            <Button variant="outline" size="sm" @click="history.refetch()">{{
              t("ui.retry")
            }}</Button>
          </p>
          <p
            v-else-if="!history.data.value?.items.length"
            class="subtle"
            :class="
              fileId
                ? 'py-5'
                : 'flex flex-col items-center gap-3 py-16 text-center'
            "
          >
            <History v-if="!fileId" :size="28" aria-hidden="true" />
            {{ t(fileId ? "manual.empty" : "manual.emptyTasks") }}
          </p>
          <div v-else class="divide-y">
            <article
              v-for="run in history.data.value.items"
              :key="run.id"
              class="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 py-4"
            >
              <component
                :is="fileId ? 'h4' : 'h3'"
                class="break-words text-sm font-semibold max-sm:col-span-full"
              >
                {{ run.name }}
              </component>
              <p class="subtle max-sm:col-span-full">
                {{ date(run.createdAt) }}
                <template v-if="!fileId || run.itemCount > 1">
                  ·
                  {{
                    t(fileId ? "manual.batchSize" : "manual.count", {
                      count: run.itemCount,
                    })
                  }}
                </template>
              </p>
              <div class="flex flex-wrap gap-1.5">
                <ProcessingStatus
                  v-for="item in fileId ? run.matchedItems : [run]"
                  :key="item.id"
                  :status="item.status"
                  :aggregate="!fileId"
                />
              </div>
              <Button
                class="sm:col-start-2 sm:row-span-3 sm:row-start-1"
                size="sm"
                :variant="run.status === 'preview' ? 'default' : 'outline'"
                :loading="selected === run.id && detail.isFetching.value"
                @click="selected = run.id"
                >{{
                  run.itemCount > 1
                    ? t("manual.viewBatch")
                    : run.status === "preview"
                      ? t("manual.review")
                      : t("manual.view")
                }}</Button
              >
              <p
                v-if="selected === run.id && detail.error.value"
                class="error-box col-span-full"
                role="alert"
              >
                {{ errorText(detail.error.value) }}
                <Button variant="outline" size="sm" @click="detail.refetch()">{{
                  t("ui.retry")
                }}</Button>
              </p>
            </article>
          </div>
        </section>
      </div>
      <footer v-if="page || pages > 1" class="editor-footer gap-3">
        <Button
          size="icon"
          variant="outline"
          :aria-label="t('ui.previousPage')"
          :disabled="!page"
          @click="page--"
          ><ChevronLeft
        /></Button>
        <span class="text-sm tabular-nums" aria-live="polite">
          {{ page + 1 }}<template v-if="pages"> / {{ pages }}</template>
        </span>
        <Button
          size="icon"
          variant="outline"
          :aria-label="t('ui.nextPage')"
          :disabled="page + 1 >= pages"
          @click="page++"
          ><ChevronRight
        /></Button>
      </footer>
    </SheetContent>
  </Sheet>
  <ProcessingSheet
    v-if="detail.data.value"
    :key="detail.data.value.id"
    :model-value="true"
    :existing="detail.data.value"
    :back-label="t(fileId ? 'manual.back' : 'manual.backTasks')"
    @update:model-value="closeRun"
  />
</template>
