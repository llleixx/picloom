<script setup lang="ts">
import { TabsList, TabsTrigger } from "reka-ui";

defineProps<{ label: string; tabs: [value: string, title: string][] }>();
</script>
<template>
  <TabsList :aria-label="label" class="flex gap-5 sm:gap-7">
    <TabsTrigger
      v-for="[value, title] in tabs"
      :key="value"
      :value="value"
      class="min-h-11 border-b-2 border-transparent text-sm text-muted-foreground hover:text-foreground data-[state=active]:border-foreground data-[state=active]:font-semibold data-[state=active]:text-foreground"
    >
      {{ title }}
    </TabsTrigger>
  </TabsList>
</template>
