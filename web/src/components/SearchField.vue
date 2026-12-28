<script setup lang="ts">
import { ref } from "vue";
import { Search, X } from "lucide-vue-next";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { t } from "@/lib/i18n";
defineProps<{ label: string }>();
const query = defineModel<string>({ required: true });
const field = ref<HTMLDivElement>();
function clear() {
  query.value = "";
  field.value?.querySelector("input")?.focus();
}
</script>
<template>
  <div ref="field" class="relative min-w-44 flex-1">
    <Search
      :size="16"
      class="pointer-events-none absolute left-3 top-2.5 text-muted-foreground"
    />
    <Input
      v-model="query"
      :aria-label="label"
      :placeholder="label"
      class="pl-9"
      :class="query && 'pr-9'"
    />
    <Button
      v-if="query"
      type="button"
      size="icon-sm"
      variant="ghost"
      class="absolute right-0.5 top-0.5 text-muted-foreground"
      :aria-label="t('images.clearSearch')"
      @click="clear"
      ><X
    /></Button>
  </div>
</template>
