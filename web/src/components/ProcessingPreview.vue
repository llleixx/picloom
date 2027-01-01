<script setup lang="ts">
import { computed, ref } from "vue";
import { useQuery } from "@tanstack/vue-query";
import { t } from "@/lib/i18n";
import { callApi, isAdmin } from "@/lib/api";
import { apiPath } from "@/lib/api-contract";
import { date, size } from "@/lib/utils";
import type { ProcessingRun } from "../../../shared/processing";
import { Button } from "@/components/ui/button";
import ImagePreview from "./ImagePreview.vue";

const props = defineProps<{ run: ProcessingRun; count: number }>();
const emit = defineEmits<{ loaded: [] }>();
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
const failed = ref(false),
  attempt = ref(0);
</script>
<template>
  <div v-if="run.preview" class="space-y-4" data-testid="processing-preview">
    <div class="grid grid-cols-2 gap-3">
      <figure class="space-y-2">
        <div
          class="h-[clamp(9rem,28dvh,18rem)] overflow-hidden rounded-lg border"
        >
          <ImagePreview
            :src="apiPath(isAdmin ? 'previewFile' : 'getThumbnail', { id })"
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
      </figure>
      <figure class="space-y-2">
        <div
          class="checker flex h-[clamp(9rem,28dvh,18rem)] items-center justify-center overflow-hidden rounded-lg border"
        >
          <img
            v-if="!failed"
            :key="attempt"
            :src="apiPath('previewProcessingRun', { id: run.id })"
            class="size-full object-contain"
            :alt="t('manual.after')"
            @error="failed = true"
            @load="emit('loaded')"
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
    <p class="subtle">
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
