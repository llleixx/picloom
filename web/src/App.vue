<script setup lang="ts">
import { darkMode, setAppearance } from "./lib/appearance";
import { supportedLocales } from "../../shared/locales";
import { navigation, navigationGroups } from "./lib/navigation";
import { t, configureLanguages } from "@/lib/i18n";
import { ref, watch, watchEffect, computed, onUnmounted } from "vue";
import { useRoute, useRouter } from "vue-router";
import { CloudUpload, Moon, Sun, Menu, ChevronRight } from "lucide-vue-next";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet";
import { notice, session, isAdmin } from "./lib/api";
import AdminNavigation from "@/components/AdminNavigation.vue";
import SiteBrand from "@/components/SiteBrand.vue";
import LanguageSwitcher from "@/components/LanguageSwitcher.vue";
import UploadPanel from "@/components/UploadPanel.vue";
import { useUploadPanel } from "@/lib/upload-panel";
import { useSite } from "@/lib/site";
const { name: siteName, faviconUrl, settings, pending } = useSite();
watch(
  faviconUrl,
  (url) => {
    let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (!link) {
      link = document.createElement("link");
      link.rel = "icon";
      document.head.append(link);
    }
    link.onerror = () => link?.remove();
    if (url) link.href = url;
    else link.remove();
  },
  { immediate: true },
);
const route = useRoute();
const router = useRouter();
const failedPage = ref("");
// Failed imports can stay cached until the document is reloaded. Offer a
// fresh navigation without automatically discarding the current page.
onUnmounted(
  router.onError((error, to) => {
    console.error(error);
    if (navigation.some((page) => page.path === to.path))
      failedPage.value = to.fullPath;
  }),
);
onUnmounted(
  router.afterEach((_to, _from, failure) => {
    if (!failure) failedPage.value = "";
  }),
);
watchEffect(() => {
  configureLanguages(
    route.path === "/"
      ? (settings.value?.enabledLocales ?? supportedLocales)
      : supportedLocales,
    settings.value?.defaultLocale ?? "en-US",
  );
});
const menu = ref(false);
const { open: uploadOpen, collectionId, remaining } = useUploadPanel();
const dark = computed({
  get: () => darkMode.value,
  set: (value) => setAppearance(value ? "dark" : "light"),
});
watch(
  () => route.path,
  () => (menu.value = false),
);
const currentPage = computed(() =>
  navigation.find((page) => page.path === route.path),
);
const currentGroup = computed(() =>
  navigationGroups.find((group) => group.id === currentPage.value?.group),
);
watchEffect(() => {
  const title =
    route.path === "/login"
      ? t("ui.signIn")
      : currentPage.value
        ? t(currentPage.value.title)
        : "";
  document.title = title ? title + " · " + siteName.value : siteName.value;
});
const main = ref<HTMLElement>();
function skipNavigation() {
  main.value?.focus({ preventScroll: true });
  main.value?.scrollIntoView({ block: "start" });
}
</script>
<template>
  <div v-if="pending" class="min-h-screen" aria-busy="true"></div>
  <div v-else class="min-h-screen md:pl-56">
    <a
      class="skip-content"
      href="#main-content"
      @click.prevent="skipNavigation"
      >{{ t("ui.skipContent") }}</a
    >
    <aside
      class="fixed inset-y-0 left-0 hidden w-56 flex-col overflow-y-auto border-r bg-[var(--sidebar)] px-4 pb-4 md:flex"
    >
      <a
        href="/"
        class="flex min-h-16 shrink-0 items-center px-3 text-lg font-semibold tracking-tight"
        ><SiteBrand
      /></a>
      <AdminNavigation />
      <div class="mt-auto border-t pt-3">
        <RouterLink
          to="/app/account"
          class="flex items-center gap-3 rounded-md px-3 py-2 hover:bg-muted hover:text-primary"
        >
          <span
            aria-hidden="true"
            class="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary text-sm font-semibold"
            >{{ session?.user.username.slice(0, 1).toUpperCase() }}</span
          >
          <div class="min-w-0">
            <p class="truncate text-sm font-medium">
              {{ session?.user.username }}
            </p>
            <p class="text-xs text-muted-foreground">
              {{
                session?.user.role === "owner"
                  ? t("users.owner")
                  : isAdmin
                    ? t("ui.administrator")
                    : t("users.member")
              }}
            </p>
          </div>
          <span class="sr-only">{{ t("ui.account") }}</span>
        </RouterLink>
      </div>
    </aside>
    <header
      class="flex min-h-16 items-center justify-between gap-2 border-b px-4 sm:px-6 lg:px-9"
    >
      <div class="flex min-w-0 items-center gap-2 text-sm">
        <Button
          variant="ghost"
          size="icon"
          class="-ml-2 md:hidden"
          :aria-label="t('ui.openNavigation')"
          @click="menu = true"
          ><Menu
        /></Button>
        <template v-if="currentGroup">
          <span class="truncate text-muted-foreground">{{
            t(currentGroup.label)
          }}</span>
          <ChevronRight
            class="hidden text-muted-foreground sm:block"
            :size="14"
            aria-hidden="true"
          />
        </template>
        <span
          class="truncate font-medium"
          :class="currentGroup && 'hidden sm:inline'"
          >{{ currentPage ? t(currentPage.title) : "" }}</span
        >
      </div>
      <div class="flex shrink-0 items-center gap-1 sm:gap-3">
        <Button
          v-if="remaining"
          variant="ghost"
          class="gap-1.5 px-2 text-primary tabular-nums"
          aria-haspopup="dialog"
          :title="t('uploads.pending', { count: remaining })"
          @click="uploadOpen = true"
        >
          <CloudUpload aria-hidden="true" />
          <span class="max-sm:sr-only">{{
            t("uploads.pending", { count: remaining })
          }}</span>
          <span aria-hidden="true" class="sm:hidden">{{ remaining }}</span>
        </Button>
        <LanguageSwitcher />
        <Button
          variant="ghost"
          size="icon"
          :aria-label="dark ? t('ui.lightMode') : t('ui.darkMode')"
          @click="dark = !dark"
          ><Sun v-if="dark" :size="18" /><Moon v-else :size="18"
        /></Button>
      </div>
    </header>
    <main
      ref="main"
      id="main-content"
      tabindex="-1"
      class="mx-auto max-w-[1600px] p-4 sm:p-6 lg:p-9 lg:pt-8"
    >
      <div
        v-if="failedPage"
        role="alert"
        class="error-box mb-5 flex flex-wrap items-center justify-between gap-3"
      >
        {{ t("ui.pageLoadFailed") }}
        <a
          class="font-medium underline underline-offset-4"
          :href="failedPage"
          >{{ t("ui.retryLoading") }}</a
        >
      </div>
      <RouterView />
    </main>
    <UploadPanel v-model:open="uploadOpen" :collection-id="collectionId" />
    <Sheet v-model:open="menu"
      ><SheetContent
        side="left"
        class="w-64 overflow-y-auto bg-[var(--sidebar)] p-4"
        ><SheetTitle class="pr-8"
          ><a href="/" @click="menu = false"><SiteBrand /></a></SheetTitle
        ><SheetDescription class="sr-only">{{
          t("ui.navigation")
        }}</SheetDescription>
        <AdminNavigation @navigate="menu = false" />
        <RouterLink
          @click="menu = false"
          to="/app/account"
          class="block border-t px-3 py-3"
          >{{ t("ui.account") }}</RouterLink
        >
      </SheetContent></Sheet
    >
  </div>
  <!-- Keep the live region mounted outside the content hidden by modal dialogs. -->
  <Teleport to="body">
    <div
      role="status"
      aria-atomic="true"
      aria-live="polite"
      class="pointer-events-none fixed bottom-6 left-1/2 z-[100] max-w-[90vw] -translate-x-1/2"
      :class="notice && 'rounded-xl border bg-card px-5 py-3 text-sm shadow-lg'"
    >
      {{ notice }}
    </div>
  </Teleport>
</template>
