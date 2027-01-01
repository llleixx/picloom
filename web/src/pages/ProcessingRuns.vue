<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useRoute } from "vue-router";
import { useQuery } from "@tanstack/vue-query";
import { ChevronLeft, ChevronRight } from "lucide-vue-next";
import { t } from "@/lib/i18n";
import { callApi, errorText } from "@/lib/api";
import { date } from "@/lib/utils";
import { isProcessing } from "@/lib/processing";
import { Button } from "@/components/ui/button";
import ProcessingSheet from "@/components/ProcessingSheet.vue";

const route = useRoute();
const fileId = computed(() =>
  typeof route.query.fileId === "string" ? route.query.fileId : undefined,
);
const page = ref(0);
const limit = 20;
const selected = ref("");
watch(fileId, () => {
  page.value = 0;
});
watch([fileId, page], () => {
  selected.value = "";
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
const history = useQuery({
  queryKey: computed(() => ["processing-runs", fileId.value, page.value]),
  queryFn: ({ signal }) =>
    callApi("listProcessingRuns", {
      signal,
      query: { fileId: fileId.value, limit, offset: page.value * limit },
    }),
  refetchInterval: (query) =>
    query.state.data?.items.some(
      (run) => isProcessing(run) || run.status === "preview",
    )
      ? 3000
      : false,
  staleTime: 0,
});
function close() {
  selected.value = "";
  void history.refetch();
}
</script>
<template>
  <section>
    <header class="page-header flex-wrap">
      <h1 class="page-heading">{{ t("manual.history") }}</h1>
      <RouterLink
        v-if="fileId"
        class="text-sm text-primary underline"
        to="/app/processing-runs"
        >{{ t("manual.all") }}</RouterLink
      >
    </header>
    <p v-if="fileId" class="subtle mb-4 break-all">
      {{ t("ui.fileId") }} · {{ fileId }}
    </p>
    <p v-if="history.isPending.value" class="subtle" role="status">
      {{ t("ui.loading") }}
    </p>
    <p v-else-if="history.error.value" class="error-box" role="alert">
      {{ errorText(history.error.value) }}
      <Button variant="outline" size="sm" @click="history.refetch()">{{
        t("ui.retry")
      }}</Button>
    </p>
    <p
      v-else-if="!history.data.value?.items.length"
      class="subtle py-16 text-center"
    >
      {{ t("manual.empty") }}
    </p>
    <div v-else class="record-list">
      <article
        v-for="run in history.data.value.items"
        :key="run.id"
        class="flex items-center gap-3 py-4"
      >
        <div class="min-w-0 flex-1 space-y-1">
          <h2 class="break-words text-sm font-semibold">{{ run.name }}</h2>
          <p class="subtle">
            {{ date(run.createdAt) }} ·
            {{ t("manual.count", { count: run.itemCount }) }}
          </p>
          <p
            class="text-sm"
            :class="{
              'text-destructive':
                run.status === 'failed' || run.status === 'partial',
            }"
          >
            {{
              run.status === "skipped"
                ? t("manual.allSkipped")
                : t(`manual.status.${run.status}`)
            }}
          </p>
        </div>
        <Button size="sm" variant="outline" @click="selected = run.id">{{
          selected === run.id && detail.isFetching.value
            ? t("ui.loading")
            : run.status === "preview"
              ? t("manual.review")
              : t("manual.view")
        }}</Button>
      </article>
    </div>
    <footer
      v-if="page || (history.data.value?.total ?? 0) > limit"
      class="mt-4 flex items-center justify-end gap-3"
    >
      <Button
        size="icon-sm"
        variant="outline"
        :aria-label="t('ui.previousPage')"
        :disabled="!page"
        @click="page--"
        ><ChevronLeft
      /></Button>
      <span class="text-sm tabular-nums">{{ page + 1 }}</span>
      <Button
        size="icon-sm"
        variant="outline"
        :aria-label="t('ui.nextPage')"
        :disabled="(page + 1) * limit >= (history.data.value?.total ?? 0)"
        @click="page++"
        ><ChevronRight
      /></Button>
    </footer>
    <p v-if="detail.error.value" class="error-box" role="alert">
      {{ errorText(detail.error.value) }}
      <Button variant="outline" size="sm" @click="detail.refetch()">{{
        t("ui.retry")
      }}</Button>
    </p>
    <ProcessingSheet
      v-if="detail.data.value"
      :key="detail.data.value.id"
      :model-value="true"
      :existing="detail.data.value"
      @update:model-value="
        (value) => {
          if (!value) close();
        }
      "
    />
  </section>
</template>
