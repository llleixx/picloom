<script setup lang="ts">
import { computed } from "vue";
import { navigation, navigationGroups } from "@/lib/navigation";
import { t } from "@/lib/i18n";
import { isAdmin, session } from "@/lib/api";

const emit = defineEmits<{ navigate: [] }>();
const groups = computed(() =>
  navigationGroups
    .map((group) => ({
      ...group,
      links: navigation.filter(
        (page) =>
          page.group === group.id &&
          (!page.adminOnly || isAdmin.value) &&
          (!page.ownerOnly || session.value?.user.role === "owner"),
      ),
    }))
    .filter((group) => group.links.length),
);
</script>
<template>
  <nav :aria-label="t('ui.mainNavigation')" class="space-y-5 py-5">
    <section
      v-for="group in groups"
      :key="group.id"
      :aria-label="t(group.label)"
    >
      <h2 class="mb-1.5 px-3 text-xs font-medium text-muted-foreground">
        {{ t(group.label) }}
      </h2>
      <RouterLink
        v-for="link in group.links"
        :key="link.path"
        :to="link.path"
        class="flex min-h-11 items-center gap-3 rounded-md px-3 py-2 text-sm text-muted-foreground motion-safe:transition-colors hover:bg-muted hover:text-foreground md:min-h-10"
        active-class="!bg-primary/10 !text-primary font-semibold"
        @click="emit('navigate')"
      >
        <component
          :is="link.icon"
          :size="18"
          :stroke-width="1.75"
          aria-hidden="true"
        />{{ t(link.title) }}
      </RouterLink>
    </section>
  </nav>
</template>
