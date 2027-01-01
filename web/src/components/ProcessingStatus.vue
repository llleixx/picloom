<script setup lang="ts">
import type { ProcessingItem, ProcessingRun } from "../../../shared/processing";
import { t } from "@/lib/i18n";

defineProps<{
  status: ProcessingItem["status"] | ProcessingRun["status"];
  aggregate?: boolean;
}>();
</script>
<template>
  <span
    class="rounded-md px-2 py-0.5 text-xs font-medium"
    :class="
      status === 'failed' || status === 'partial'
        ? 'bg-destructive/10 text-destructive'
        : status === 'success'
          ? 'bg-primary/10 text-primary'
          : 'bg-muted text-muted-foreground'
    "
  >
    {{
      aggregate && status === "skipped"
        ? t("manual.allSkipped")
        : t(`manual.status.${status}`)
    }}
  </span>
</template>
