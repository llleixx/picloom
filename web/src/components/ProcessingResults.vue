<script setup lang="ts">
import type { ProcessingResult } from "../../../shared/api";
import { t } from "@/lib/i18n";
import { date } from "@/lib/utils";
defineProps<{ results: ProcessingResult[] }>();
const complex = (value: unknown) => value !== null && typeof value === "object";
</script>
<template>
  <details v-if="results.length" class="space-y-3">
    <summary role="button" class="cursor-pointer text-sm font-medium">
      {{ t("processingResults.title") }}
    </summary>
    <p class="text-xs text-muted-foreground">
      {{ t("processingResults.hint") }}
    </p>
    <div
      v-for="result in results"
      :key="result.stepId"
      class="space-y-2 border-l-2 pl-3 text-sm"
    >
      <div class="flex flex-wrap items-center justify-between gap-1">
        <p class="break-all font-medium">
          {{ result.pluginId }} · {{ result.pluginVersion }}
        </p>
        <span class="rounded bg-muted px-2 py-0.5 text-xs font-medium">{{
          t(`processingResults.${result.status}`)
        }}</span>
      </div>
      <p class="subtle">{{ date(result.completedAt) }}</p>
      <details v-if="result.organization" class="subtle">
        <summary class="cursor-pointer">{{ t("organization.title") }}</summary>
        <pre class="mt-2 whitespace-pre-wrap break-all text-xs">{{
          JSON.stringify(result.organization, null, 2)
        }}</pre>
      </details>
      <dl class="grid grid-cols-[minmax(0,6rem)_minmax(0,1fr)] gap-x-4 gap-y-2">
        <template v-for="(value, key) in result.details" :key="key">
          <dt class="break-all text-muted-foreground">{{ key }}</dt>
          <dd class="min-w-0 break-words">
            <details v-if="complex(value)">
              <summary class="cursor-pointer">
                {{ t("processingResults.details") }}
              </summary>
              <pre class="mt-2 whitespace-pre-wrap break-all text-xs">{{
                JSON.stringify(value, null, 2)
              }}</pre>
            </details>
            <span v-else>{{ value === null ? "—" : String(value) }}</span>
          </dd>
        </template>
      </dl>
    </div>
  </details>
</template>
