<script setup lang="ts">
import { computed, ref } from "vue";
import { useQuery } from "@tanstack/vue-query";
import { useTimeout } from "@vueuse/core";
import { t } from "@/lib/i18n";
import { callApi, errorText } from "@/lib/api";
import { apiPath } from "@/lib/api-contract";
import { date, size } from "@/lib/utils";
import { mimeLabels } from "../../../shared/upload-messages";
import type { ProcessingRun } from "../../../shared/processing";
import { Button } from "@/components/ui/button";
import { useRouter, useRoute } from "vue-router";
import { Expand } from "lucide-vue-next";
import ImageComparison from "./viewer/ImageComparison.vue";
import ImagePreview from "./ImagePreview.vue";

const router = useRouter(),
  route = useRoute();
const props = defineProps<{
  run: ProcessingRun;
  count: number;
  sampleName?: string;
}>();
const id = computed(
  () =>
    props.run.items.find((item) => item.status === "preview")?.fileId ??
    props.run.items[0]!.fileId,
);
const original = useQuery({
  queryKey: computed(() => ["file", id.value]),
  queryFn: ({ signal }) =>
    callApi("getFile", { params: { id: id.value }, signal }),
});
const src = computed(() =>
  apiPath("previewProcessingRun", { id: props.run.id }),
);
const filename = computed(() => {
  const key = props.sampleName ?? original.data.value?.logicalKey ?? id.value;
  const basename = key.slice(key.lastIndexOf("/") + 1);
  const stem = basename.replace(/\.[^.]+$/, "") || id.value;
  const mime = props.run.preview?.mimeType;
  const extension = mime && mimeLabels[mime]?.toLowerCase();
  return stem + "-processed" + (extension ? "." + extension : "");
});
const loaded = ref(false),
  failed = ref(false),
  attempt = ref(0);
const expired = useTimeout(
  Math.max(0, (props.run.preview?.expiresAt ?? 0) - Date.now()),
);
const ready = computed(() => loaded.value && !expired.value);
defineExpose({ ready, src, filename });
</script>
<template>
  <div v-if="run.preview" class="space-y-4" data-testid="processing-preview">
    <div class="grid grid-cols-2 gap-3">
      <figure class="space-y-2">
        <div
          class="h-[clamp(9rem,28dvh,18rem)] overflow-hidden rounded-lg border"
        >
          <ImagePreview
            :src="apiPath('previewFile', { id })"
            :alt="t('manual.original')"
            contain
          />
        </div>
        <figcaption class="text-sm font-medium">
          {{ t("manual.original") }}
        </figcaption>
        <p v-if="original.data.value" class="subtle tabular-nums">
          {{ original.data.value.width }} × {{ original.data.value.height }} ·
          {{ size(original.data.value.byteSize) }} <br />{{
            original.data.value.mimeType
          }}
        </p>
        <p
          v-else-if="original.error.value"
          role="alert"
          class="error-box flex flex-wrap items-center gap-2"
        >
          {{ errorText(original.error.value) }}
          <Button variant="outline" size="sm" @click="original.refetch()">{{
            t("ui.retry")
          }}</Button>
        </p>
      </figure>
      <figure class="space-y-2">
        <div
          class="checker flex h-[clamp(9rem,28dvh,18rem)] items-center justify-center overflow-hidden rounded-lg border"
        >
          <img
            v-if="!failed"
            :key="attempt"
            :src="src"
            class="size-full object-contain"
            :alt="t('manual.after')"
            @error="failed = true"
            @load="loaded = true"
          />
          <Button
            v-else
            variant="outline"
            size="sm"
            @click="
              failed = false;
              attempt++;
            "
            >{{ t("ui.retryLoading") }}</Button
          >
        </div>
        <figcaption class="text-sm font-medium">
          {{ t("manual.after") }}
        </figcaption>
        <p class="subtle tabular-nums">
          {{ run.preview.width }} × {{ run.preview.height }} ·
          {{ size(run.preview.byteSize) }}<br />{{ run.preview.mimeType }}
        </p>
      </figure>
    </div>
    <Button
      type="button"
      class="w-full"
      variant="outline"
      :disabled="!ready || !original.data.value"
      @click="
        router.push({
          query: { ...route.query, compare: run.id },
          state: { viewer: true },
        })
      "
    >
      <Expand />{{ t("viewer.compare") }}
    </Button>
    <ImageComparison
      v-if="ready && route.query.compare === run.id && original.data.value"
      :original="original.data.value"
      :preview="run.preview"
      :src="src"
    />
    <p v-if="expired" class="text-sm text-warning">{{ t("manual.expired") }}</p>
    <p v-else class="subtle">
      {{ t("manual.expires", { time: date(run.preview.expiresAt) }) }}
    </p>
    <p class="text-sm text-warning">
      {{
        count > 1
          ? t("manual.batchWarning", { count })
          : t("manual.replaceWarning")
      }}
    </p>
  </div>
</template>
