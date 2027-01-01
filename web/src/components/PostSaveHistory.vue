<script setup lang="ts">
import { computed } from "vue";
import { Workflow } from "lucide-vue-next";
import { Button } from "@/components/ui/button";
import { t } from "@/lib/i18n";
import { errorMessage, errorText } from "@/lib/api";
import { canOfferRetry, useFileOperations } from "@/lib/file-operations";
import ProcessingResults from "./ProcessingResults.vue";
import ProcessingStatus from "./ProcessingStatus.vue";

const props = defineProps<{ fileId: string }>();
const {
  detail,
  file,
  missing,
  operations,
  pipeline,
  operationError,
  retrying,
  retryTask,
} = useFileOperations(props.fileId);
const error = computed(() => detail.error.value ?? operations.error.value);
function reload() {
  if (detail.error.value) void detail.refetch();
  if (operations.error.value) void operations.refetch();
}
</script>
<template>
  <p v-if="missing" role="status" class="subtle border-b py-4">
    {{ t("images.historyUnavailable") }}
  </p>
  <div
    v-else-if="error"
    role="alert"
    class="error-box my-4 flex flex-wrap items-center justify-between gap-2"
  >
    <span>{{ errorText(error) }}</span>
    <Button size="sm" variant="outline" @click="reload">{{
      t("ui.retry")
    }}</Button>
  </div>
  <p
    v-else-if="detail.isPending.value || operations.isPending.value"
    class="subtle py-4"
    role="status"
  >
    {{ t("ui.loading") }}
  </p>
  <section
    v-if="!missing && (pipeline || file?.processingResults?.length)"
    aria-labelledby="post-save-heading"
    class="space-y-3 border-b py-5"
  >
    <div class="flex flex-wrap items-center gap-2">
      <h3
        id="post-save-heading"
        class="flex items-center gap-2 text-sm font-semibold"
      >
        <Workflow :size="16" aria-hidden="true" />{{ t("ui.postSaveAction") }}
      </h3>
      <ProcessingStatus v-if="pipeline" :status="pipeline.status" />
      <span v-if="pipeline" class="subtle sm:ml-auto">{{
        t("tasks.attempts", { count: pipeline.attempts })
      }}</span>
    </div>
    <div
      v-if="pipeline && (pipeline.status === 'failed' || pipeline.error)"
      class="space-y-2 rounded-md bg-muted/60 p-3 text-sm"
    >
      <p
        v-if="pipeline.failedStep"
        class="break-all font-medium"
        :title="pipeline.failedStep.id"
      >
        {{ t("tasks.failedStep", { name: pipeline.failedStep.name }) }}
      </p>
      <p
        v-if="pipeline.error && pipeline.error !== pipeline.retryError"
        class="text-destructive"
      >
        {{ errorMessage(pipeline.error) }}
      </p>
      <div
        v-if="canOfferRetry(pipeline)"
        class="flex flex-wrap items-center gap-2"
      >
        <Button
          variant="outline"
          size="sm"
          :loading="retrying === pipeline.id"
          :disabled="!!retrying || !!pipeline.retryError"
          :aria-describedby="pipeline.retryError ? 'retry-reason' : undefined"
          @click="retryTask(pipeline.id)"
          >{{ t("ui.retryTask") }}</Button
        >
        <span v-if="pipeline.retryError" id="retry-reason" class="subtle">{{
          errorMessage(pipeline.retryError)
        }}</span>
      </div>
    </div>
    <p v-if="operationError" role="alert" class="error-box">
      {{ operationError }}
    </p>
    <ProcessingResults
      v-if="file?.processingResults?.length"
      :results="file.processingResults"
    />
  </section>
</template>
