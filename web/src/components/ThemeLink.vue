<script setup lang="ts">
import { Copy, ExternalLink } from "lucide-vue-next";
import { Button } from "@/components/ui/button";
import { copy } from "@/lib/api";
import { t } from "@/lib/i18n";

const props = defineProps<{ path: string; login?: boolean }>();
function copyLink() {
  return copy(new URL(props.path, location.origin).href);
}
</script>
<template>
  <div
    class="flex min-w-0 items-center gap-1 rounded-md bg-muted/50 pr-1 pl-2.5 text-xs text-muted-foreground"
  >
    <a
      :href="path"
      target="_blank"
      rel="noopener noreferrer"
      class="flex min-h-9 min-w-0 flex-1 items-center gap-1.5 font-mono hover:text-foreground hover:underline"
      :title="t('themes.openLink')"
      ><span class="truncate">{{ path }}</span
      ><ExternalLink aria-hidden="true" class="size-3.5 shrink-0"
    /></a>
    <Button
      type="button"
      size="icon-sm"
      variant="ghost"
      :aria-label="t(login ? 'themes.copyLoginLink' : 'themes.copyLink')"
      :title="t(login ? 'themes.copyLoginLink' : 'themes.copyLink')"
      @click="copyLink"
      ><Copy
    /></Button>
  </div>
</template>
