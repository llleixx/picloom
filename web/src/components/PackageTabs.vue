<script setup lang="ts">
import {
  TabsRoot,
  TabsContent,
  PopoverRoot,
  PopoverTrigger,
  PopoverContent,
  PopoverPortal,
} from "reka-ui";
import AdminTabList from "@/components/AdminTabList.vue";
import { Info } from "lucide-vue-next";
import { t } from "@/lib/i18n";

defineProps<{ label: string; hint: string }>();
</script>
<template>
  <TabsRoot default-value="installed" class="space-y-5">
    <div class="flex items-center justify-between gap-2 border-b">
      <AdminTabList
        :label="label"
        :tabs="[
          ['installed', t('marketplace.tab.installed')],
          ['market', t('marketplace.tab.market')],
        ]"
      />
      <PopoverRoot>
        <PopoverTrigger
          class="flex min-h-11 items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
        >
          <Info :size="15" />{{ t("marketplace.uploadHelp") }}
        </PopoverTrigger>
        <PopoverPortal>
          <PopoverContent
            align="end"
            :side-offset="4"
            :collision-padding="12"
            class="z-50 max-w-[min(21rem,calc(100vw-2rem))] rounded-lg border bg-background p-4 text-sm leading-relaxed shadow-md"
          >
            {{ hint }}
          </PopoverContent>
        </PopoverPortal>
      </PopoverRoot>
    </div>
    <slot />
    <TabsContent value="installed" class="space-y-5"
      ><slot name="installed"
    /></TabsContent>
    <TabsContent value="market" class="space-y-5"
      ><slot name="market"
    /></TabsContent>
  </TabsRoot>
</template>
