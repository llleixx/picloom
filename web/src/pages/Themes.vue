<script setup lang="ts">
import { ref, shallowRef, onMounted, computed } from "vue";
import { api, ApiError, copy, errorText, notify } from "../lib/api";
import PackageUploadStatus from "../components/PackageUploadStatus.vue";
import { usePackageUpload } from "../lib/package-upload";
import { comparePluginVersions } from "../lib/plugin-versions";
import { repoUrl, useMarketplace } from "../lib/marketplace";
import { size as formatSize } from "../lib/utils";
import { t, locale } from "../lib/i18n";
import {
  Copy,
  ExternalLink,
  Plus,
  RefreshCw,
  Search,
  Upload,
} from "lucide-vue-next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  Sheet,
  SheetContent,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet";
import ActionMenu from "@/components/ActionMenu.vue";
import ActionMenuItem from "@/components/ActionMenuItem.vue";
import { languages } from "../../../shared/locales";
import {
  localizePackage,
  schemaNodes,
  themeAssetUrl,
  type Config,
  type InstalledTheme,
  type LocalizedPackage,
  type PackageInspection,
  type RegistryThemePackage,
  type ThemeManifest,
} from "../../../shared/config";
import ThemeField from "../components/ThemeField.vue";

function themeMeta(manifest: ThemeManifest) {
  return localizePackage(manifest, locale.value);
}

type MarketTheme = LocalizedPackage<RegistryThemePackage>;

const tab = ref<"installed" | "market">("installed");
const search = ref("");
const publisherFilter = ref<"" | "official" | "community">("");

const {
  query: marketplace,
  refreshing: marketRefreshing,
  refreshCatalog,
} = useMarketplace();

const packageInput = ref<HTMLInputElement>();
const themes = shallowRef<InstalledTheme[]>([]),
  failedPreviews = ref<Record<string, boolean>>({}),
  failedMarketPreviews = ref<Record<string, boolean>>({}),
  selected = shallowRef<InstalledTheme | null>(null),
  open = ref(false),
  draftEnabled = ref(false),
  config = shallowRef<Config>({});
const inspected = shallowRef<PackageInspection<ThemeManifest> | null>(null),
  stagedMarket = shallowRef<RegistryThemePackage | null>(null),
  removeTarget = shallowRef<InstalledTheme | null>(null),
  stagingId = ref(""),
  confirmed = ref(false),
  loading = ref(true),
  loadError = ref(""),
  busy = ref(false),
  activeAction = ref<
    | ""
    | "upload"
    | "stage"
    | "install"
    | "cancel"
    | "uninstall"
    | "save"
    | "default"
    | "toggle"
  >(""),
  error = ref("");
const editSession = ref(0);
const editingLocale = ref(
  languages.some((l) => l.tag === locale.value) ? locale.value : "en-US",
);
const { state: packageUpload, upload } = usePackageUpload();

const marketThemes = computed<MarketTheme[]>(() => {
  const language = locale.value;
  return (marketplace.data.value?.packages ?? [])
    .filter((item): item is RegistryThemePackage => item.type === "theme")
    .map((item) => localizePackage(item, language));
});

const marketById = computed(() => {
  const map = new Map<string, MarketTheme>();
  for (const item of marketThemes.value) map.set(item.id, item);
  return map;
});

const filteredMarketThemes = computed(() => {
  const q = search.value.trim().toLowerCase();
  return marketThemes.value.filter((item) => {
    if (publisherFilter.value && item.publisher !== publisherFilter.value)
      return false;
    if (!q) return true;
    return [
      item.name,
      item.description,
      item.id,
      item.author ?? "",
      item.repo,
    ].some((text) => text.toLowerCase().includes(q));
  });
});

function marketState(
  item: RegistryThemePackage,
): "install" | "update" | "installed" {
  const installed = themes.value.filter((v) => v.manifest.id === item.id);
  if (!installed.length) return "install";
  return installed.some(
    (v) => comparePluginVersions(v.manifest.version, item.version) >= 0,
  )
    ? "installed"
    : "update";
}

function availableThemeUpdate(theme: InstalledTheme): MarketTheme | null {
  if (theme.source === "builtin") return null;
  const candidate = marketById.value.get(theme.manifest.id);
  if (!candidate) return null;
  const siblings = themes.value.filter(
    (v) => v.manifest.id === theme.manifest.id,
  );
  const highestInstalled = siblings.reduce((best, cur) =>
    comparePluginVersions(cur.manifest.version, best.manifest.version) > 0
      ? cur
      : best,
  );
  if (highestInstalled.manifest.version !== theme.manifest.version) return null;
  return comparePluginVersions(candidate.version, theme.manifest.version) > 0
    ? candidate
    : null;
}

const hasConfigFields = computed(
  () =>
    Object.keys(selected.value?.manifest.configSchema?.properties ?? {})
      .length > 0,
);
const hasLocalizedFields = computed(() =>
  selected.value?.manifest.configSchema
    ? schemaNodes(selected.value.manifest.configSchema).some(
        (node) => node["x-localized"] === true,
      )
    : false,
);

function themeKey(theme: InstalledTheme) {
  return `${theme.manifest.id}@${theme.manifest.version}`;
}

function themePath(theme: InstalledTheme, page: "home" | "login" = "home") {
  const base = page === "home" ? "/" : "/login";
  const param =
    theme.source === "builtin"
      ? "default"
      : themeKey(theme).replaceAll("+", "%2B");
  return `${base}?theme=${param}`;
}

function copyThemeUrl(theme: InstalledTheme, page: "home" | "login" = "home") {
  return copy(new URL(themePath(theme, page), location.origin).href);
}

async function load() {
  failedPreviews.value = {};
  themes.value = await api<InstalledTheme[]>("/api/themes");
}

async function reloadThemes() {
  loading.value = true;
  loadError.value = "";
  try {
    await load();
  } catch (e) {
    loadError.value = errorText(e);
  } finally {
    loading.value = false;
  }
}

async function handleRefreshMarket() {
  error.value = "";
  failedMarketPreviews.value = {};
  try {
    await refreshCatalog();
  } catch (e) {
    error.value = errorText(e);
  }
}

async function run(
  action: Exclude<typeof activeAction.value, "">,
  fn: () => Promise<unknown>,
) {
  if (busy.value) return;
  busy.value = true;
  activeAction.value = action;
  error.value = "";
  try {
    await fn();
  } catch (e) {
    error.value =
      errorText(e) +
      (e instanceof ApiError && e.fields.length
        ? " · " + e.fields.map((field) => field.path).join(", ")
        : "");
  } finally {
    activeAction.value = "";
    busy.value = false;
  }
}

function applyDraft(theme: InstalledTheme) {
  editSession.value++;
  selected.value = theme;
  config.value = structuredClone(theme.config);
  draftEnabled.value = theme.enabled;
}

function syncSelected(manifest: Pick<ThemeManifest, "id" | "version">) {
  if (
    selected.value?.manifest.id === manifest.id &&
    selected.value?.manifest.version === manifest.version
  ) {
    const updated = themes.value.find(
      (v) =>
        v.manifest.id === manifest.id &&
        v.manifest.version === manifest.version,
    );
    if (updated) applyDraft(updated);
  }
}

function edit(theme: InstalledTheme) {
  error.value = "";
  applyDraft(theme);
  if (languages.some((l) => l.tag === locale.value)) {
    editingLocale.value = locale.value;
  }
  open.value = true;
}

const versionPath = (m: Pick<ThemeManifest, "id" | "version">) =>
  `/api/themes/${encodeURIComponent(m.id)}/versions/${encodeURIComponent(m.version)}`;

async function inspect(file?: File) {
  if (!file || busy.value) return;
  inspected.value = null;
  stagedMarket.value = null;
  confirmed.value = false;
  await run("upload", async () => {
    if (file.size > 20 * 1024 * 1024) {
      throw new Error(t("ui.packageExceeds20Mb"));
    }
    inspected.value = await upload<PackageInspection<ThemeManifest>>(
      "/api/themes/inspect",
      file,
    );
  });
}

async function inspectMarket(item: RegistryThemePackage) {
  if (busy.value) return;
  inspected.value = null;
  stagedMarket.value = null;
  confirmed.value = false;
  stagingId.value = `${item.id}@${item.version}`;
  try {
    await run("stage", async () => {
      inspected.value = await api<PackageInspection<ThemeManifest>>(
        "/api/themes/inspect-market",
        {
          method: "POST",
          body: JSON.stringify({ id: item.id, version: item.version }),
        },
      );
      stagedMarket.value = item;
    });
  } finally {
    stagingId.value = "";
  }
}

async function cancelInspect() {
  const current = inspected.value;
  if (!current) return;
  await run("cancel", async () => {
    await api(`/api/themes/staged/${current.ticket}`, { method: "DELETE" });
    inspected.value = null;
    stagedMarket.value = null;
    confirmed.value = false;
  });
}

async function install() {
  if (!inspected.value || !confirmed.value) return;
  await run("install", async () => {
    await api("/api/themes/install", {
      method: "POST",
      body: JSON.stringify({
        ticket: inspected.value!.ticket,
        confirmTrusted: true,
      }),
    });
    inspected.value = null;
    stagedMarket.value = null;
    confirmed.value = false;
    await load();
    notify({ key: "themes.installed" });
  });
}

async function uninstall() {
  const target = removeTarget.value;
  if (!target) return;
  await run("uninstall", async () => {
    await api(versionPath(target.manifest), { method: "DELETE" });
    removeTarget.value = null;
    if (
      selected.value?.manifest.id === target.manifest.id &&
      selected.value?.manifest.version === target.manifest.version
    ) {
      open.value = false;
      selected.value = null;
    }
    await load();
    notify({ key: "themes.uninstalled" });
  });
}

async function save() {
  const current = selected.value;
  if (!current) return;
  if (hasConfigFields.value) {
    await api(versionPath(current.manifest) + "/config", {
      method: "PUT",
      body: JSON.stringify({ config: config.value }),
    });
  }
  if (draftEnabled.value !== current.enabled) {
    await api(versionPath(current.manifest) + "/enabled", {
      method: "PUT",
      body: JSON.stringify({ enabled: draftEnabled.value }),
    });
  }
  await load();
  syncSelected(current.manifest);
  notify({ key: "themes.saved" });
}

function toggleEnabled(theme: InstalledTheme, enabled: boolean) {
  return run("toggle", async () => {
    await api(versionPath(theme.manifest) + "/enabled", {
      method: "PUT",
      body: JSON.stringify({ enabled }),
    });
    await load();
    syncSelected(theme.manifest);
  });
}

function makeDefault(theme: InstalledTheme, fromDrawer = false) {
  return run("default", async () => {
    if (fromDrawer && hasConfigFields.value) {
      await api(versionPath(theme.manifest) + "/config", {
        method: "PUT",
        body: JSON.stringify({ config: config.value }),
      });
    }
    await api("/api/theme", {
      method: "PUT",
      body: JSON.stringify({
        id: theme.manifest.id,
        version: theme.manifest.version,
      }),
    });
    await load();
    syncSelected(theme.manifest);
    notify({ key: "themes.applied" });
  });
}

function preview(page: string) {
  const m = selected.value!.manifest;
  window.open(
    `${page === "home" ? "/" : "/login"}?previewId=${encodeURIComponent(m.id)}&previewVersion=${encodeURIComponent(m.version)}`,
    "_blank",
    "noopener,noreferrer",
  );
}

onMounted(() => void reloadThemes());
</script>
<template>
  <div>
    <header class="page-header">
      <div class="min-w-0">
        <h1 class="page-heading">{{ t("themes.title") }}</h1>
        <p class="mt-2 subtle">{{ t("themes.trust") }}</p>
      </div>
      <div>
        <Button
          :loading="activeAction === 'upload'"
          :disabled="busy || !!inspected"
          @click="packageInput?.click()"
        >
          <Plus v-if="activeAction !== 'upload'" />{{
            activeAction === "upload"
              ? t("ui.processing")
              : t("themes.uploadPackage")
          }}
        </Button>
        <input
          ref="packageInput"
          type="file"
          accept=".zip,application/zip"
          class="hidden"
          :aria-label="t('themes.upload')"
          :disabled="busy || !!inspected"
          @change="
            inspect(($event.target as HTMLInputElement).files?.[0]);
            ($event.target as HTMLInputElement).value = '';
          "
        />
      </div>
    </header>
    <div class="space-y-6">
      <div class="border-b pb-3">
        <div
          role="tablist"
          :aria-label="t('themes.title')"
          class="inline-flex rounded-lg bg-muted p-1 text-sm"
        >
          <button
            type="button"
            role="tab"
            :aria-selected="tab === 'installed'"
            class="rounded-md px-3 py-1.5 font-medium"
            :class="
              tab === 'installed'
                ? 'bg-background text-foreground shadow-sm'
                : 'bg-transparent text-muted-foreground hover:text-foreground'
            "
            @click="tab = 'installed'"
          >
            {{ t("marketplace.tab.installed") }}
          </button>
          <button
            type="button"
            role="tab"
            :aria-selected="tab === 'market'"
            class="rounded-md px-3 py-1.5 font-medium"
            :class="
              tab === 'market'
                ? 'bg-background text-foreground shadow-sm'
                : 'bg-transparent text-muted-foreground hover:text-foreground'
            "
            @click="tab = 'market'"
          >
            {{ t("marketplace.tab.market") }}
          </button>
        </div>
      </div>

      <PackageUploadStatus v-if="packageUpload" :state="packageUpload" />
      <p
        v-if="error && !open && !inspected && !removeTarget"
        role="alert"
        class="error-box"
      >
        {{ error }}
      </p>

      <template v-if="tab === 'installed'">
        <p class="subtle">{{ t("themes.packageHint") }}</p>
        <p v-if="loading" role="status" class="subtle">{{ t("ui.loading") }}</p>
        <div
          v-else-if="loadError"
          role="alert"
          class="error-box flex flex-wrap items-center justify-between gap-3"
        >
          <span>{{ loadError }}</span>
          <Button variant="outline" size="sm" @click="reloadThemes">{{
            t("ui.retry")
          }}</Button>
        </div>
        <p v-else-if="!themes.length" class="py-16 text-center subtle">
          {{ t("themes.empty") }}
        </p>
        <div v-else class="grid gap-4 md:grid-cols-2">
          <div
            v-for="theme in themes"
            :key="themeKey(theme)"
            class="panel flex flex-col gap-3 p-4"
          >
            <img
              v-if="
                theme.manifest.preview &&
                theme.source === 'external' &&
                !failedPreviews[themeKey(theme)]
              "
              :src="themeAssetUrl(theme.baseUrl, theme.manifest.preview)"
              alt=""
              class="h-36 w-full shrink-0 rounded-lg border border-border/50 object-cover"
              @error="failedPreviews[themeKey(theme)] = true"
            />
            <div
              v-else
              aria-hidden="true"
              class="flex h-36 w-full shrink-0 flex-col justify-between overflow-hidden rounded-lg border border-border/60 bg-muted/35 px-4 py-3 select-none"
            >
              <div class="flex items-center justify-between">
                <span class="flex items-center gap-1.5">
                  <span class="size-2 rounded-full bg-primary/70" />
                  <span class="h-1.5 w-12 rounded-full bg-foreground/15" />
                </span>
                <span class="flex items-center gap-1.5">
                  <span class="h-1.5 w-7 rounded-full bg-foreground/10" />
                  <span class="h-1.5 w-9 rounded-full bg-foreground/15" />
                </span>
              </div>
              <div
                class="mx-auto flex w-full max-w-52 flex-col items-center gap-1.5 rounded-lg border border-dashed border-border bg-background/60 px-4 py-3"
              >
                <Upload class="size-4 text-primary/70" />
                <span class="h-1.5 w-20 rounded-full bg-foreground/15" />
                <span class="h-1 w-14 rounded-full bg-muted-foreground/25" />
              </div>
              <span class="h-1" />
            </div>
            <div class="space-y-1">
              <h2 class="flex flex-wrap items-center gap-2 font-medium">
                <span
                  >{{ themeMeta(theme.manifest).name }} · v{{
                    theme.manifest.version
                  }}</span
                >
                <span
                  v-if="theme.source === 'builtin'"
                  class="rounded-md border px-2 py-0.5 text-xs font-normal text-muted-foreground"
                  >{{ t("ui.builtIn") }}</span
                >
                <span
                  v-if="theme.active"
                  class="rounded-md bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary"
                  >{{ t("themes.default") }}</span
                >
                <span
                  v-else-if="theme.enabled"
                  class="rounded-md bg-primary/5 px-2 py-0.5 text-xs font-normal text-primary"
                  >{{ t("themes.active") }}</span
                >
              </h2>
              <p
                v-if="themeMeta(theme.manifest).description"
                class="text-sm text-muted-foreground"
              >
                {{ themeMeta(theme.manifest).description }}
              </p>
              <p class="text-xs text-muted-foreground">
                {{ theme.manifest.id }}
                <span v-if="theme.manifest.author">
                  · {{ theme.manifest.author }}</span
                >
              </p>
            </div>
            <div
              v-if="theme.enabled"
              class="flex items-center gap-1 rounded-md bg-muted/50 px-2.5 py-1 text-xs text-muted-foreground"
            >
              <a
                :href="themePath(theme)"
                target="_blank"
                rel="noopener noreferrer"
                class="min-w-0 flex-1 truncate font-mono hover:text-foreground hover:underline"
                >{{ themePath(theme) }}</a
              >
              <button
                type="button"
                class="shrink-0 rounded p-1 hover:bg-background hover:text-foreground"
                :aria-label="t('themes.copyLink')"
                :title="t('themes.copyLink')"
                @click="copyThemeUrl(theme)"
              >
                <Copy class="size-3.5" />
              </button>
              <a
                :href="themePath(theme)"
                target="_blank"
                rel="noopener noreferrer"
                class="shrink-0 rounded p-1 hover:bg-background hover:text-foreground"
                :aria-label="t('themes.openLink')"
                :title="t('themes.openLink')"
              >
                <ExternalLink class="size-3.5" />
              </a>
            </div>
            <p v-if="!theme.compatible" class="error-box">
              {{ t("themes.incompatible") }}
            </p>
            <div class="mt-auto flex flex-wrap items-center gap-2 pt-1">
              <Button
                size="sm"
                variant="outline"
                :disabled="busy || !theme.compatible"
                @click="edit(theme)"
              >
                {{ t("themes.configure") }}
              </Button>
              <Button
                v-if="!theme.enabled && theme.compatible"
                size="sm"
                variant="outline"
                :disabled="busy"
                @click="toggleEnabled(theme, true)"
              >
                {{ t("themes.enable") }}
              </Button>
              <Button
                v-if="availableThemeUpdate(theme)"
                size="sm"
                :loading="
                  stagingId ===
                  theme.manifest.id + '@' + availableThemeUpdate(theme)!.version
                "
                :disabled="busy || !!inspected"
                @click="inspectMarket(availableThemeUpdate(theme)!)"
              >
                {{
                  stagingId ===
                  theme.manifest.id + "@" + availableThemeUpdate(theme)!.version
                    ? t("marketplace.downloading")
                    : t("marketplace.updateAvailable", {
                        version: availableThemeUpdate(theme)!.version,
                      })
                }}
              </Button>
              <ActionMenu
                :label="
                  t('ui.moreActions', {
                    name:
                      themeMeta(theme.manifest).name +
                      ' · v' +
                      theme.manifest.version,
                  })
                "
              >
                <ActionMenuItem
                  v-if="!theme.active && theme.compatible"
                  :disabled="busy"
                  @select="makeDefault(theme)"
                >
                  {{ t("themes.setDefault") }}
                </ActionMenuItem>
                <ActionMenuItem
                  v-if="theme.enabled"
                  @select="copyThemeUrl(theme, 'login')"
                >
                  {{ t("themes.copyLoginLink") }}
                </ActionMenuItem>
                <ActionMenuItem
                  v-if="theme.source === 'external' && theme.enabled"
                  :disabled="busy || theme.active"
                  @select="toggleEnabled(theme, false)"
                >
                  {{ t("themes.disable") }}
                </ActionMenuItem>
                <ActionMenuItem
                  v-if="theme.source === 'external'"
                  destructive
                  :separator="
                    theme.enabled || (!theme.active && theme.compatible)
                  "
                  :disabled="busy || !theme.canUninstall"
                  :description="
                    !theme.canUninstall
                      ? t('themes.disableBeforeUninstall')
                      : undefined
                  "
                  @select="
                    removeTarget = theme;
                    error = '';
                  "
                >
                  {{ t("themes.uninstall") }}
                </ActionMenuItem>
              </ActionMenu>
            </div>
          </div>
        </div>
      </template>

      <template v-else>
        <div class="flex flex-wrap items-center gap-2">
          <div class="relative min-w-48 flex-1">
            <Search
              :size="16"
              class="pointer-events-none absolute left-3 top-2.5 text-muted-foreground"
            />
            <Input
              v-model="search"
              :aria-label="t('marketplace.searchThemes')"
              :placeholder="t('marketplace.searchThemes')"
              class="pl-9"
            />
          </div>
          <select
            v-model="publisherFilter"
            :aria-label="t('marketplace.allPublishers')"
            class="native-select"
          >
            <option value="">{{ t("marketplace.allPublishers") }}</option>
            <option value="official">{{ t("marketplace.official") }}</option>
            <option value="community">{{ t("marketplace.community") }}</option>
          </select>
          <Button
            variant="outline"
            :disabled="marketRefreshing || marketplace.isPending.value"
            @click="handleRefreshMarket"
          >
            <RefreshCw :class="{ 'animate-spin': marketRefreshing }" />{{
              t("ui.refresh")
            }}
          </Button>
        </div>

        <p v-if="marketplace.isPending.value" role="status" class="subtle">
          {{ t("ui.loading") }}
        </p>
        <div
          v-else-if="marketplace.isError.value"
          role="alert"
          class="error-box flex flex-wrap items-center justify-between gap-3"
        >
          <span>{{ errorText(marketplace.error.value) }}</span>
          <Button variant="outline" size="sm" @click="marketplace.refetch()">{{
            t("ui.retry")
          }}</Button>
        </div>
        <p
          v-else-if="!filteredMarketThemes.length"
          class="py-16 text-center subtle"
        >
          {{ t("marketplace.empty") }}
        </p>
        <div v-else class="grid gap-4 md:grid-cols-2">
          <div
            v-for="item in filteredMarketThemes"
            :key="item.id + '@' + item.version"
            class="panel flex flex-col gap-3 p-4"
          >
            <img
              v-if="
                item.previewUrl &&
                !failedMarketPreviews[item.id + '@' + item.version]
              "
              :src="item.previewUrl"
              alt=""
              loading="lazy"
              referrerpolicy="no-referrer"
              class="h-36 w-full shrink-0 rounded-lg border border-border/50 object-cover"
              @error="failedMarketPreviews[item.id + '@' + item.version] = true"
            />
            <div
              v-else
              aria-hidden="true"
              class="flex h-36 w-full shrink-0 flex-col justify-between overflow-hidden rounded-lg border border-border/60 bg-muted/35 px-4 py-3 select-none"
            >
              <div class="flex items-center justify-between">
                <span class="flex items-center gap-1.5">
                  <span class="size-2 rounded-full bg-primary/70" />
                  <span class="h-1.5 w-12 rounded-full bg-foreground/15" />
                </span>
                <span class="flex items-center gap-1.5">
                  <span class="h-1.5 w-7 rounded-full bg-foreground/10" />
                  <span class="h-1.5 w-9 rounded-full bg-foreground/15" />
                </span>
              </div>
              <div
                class="mx-auto flex w-full max-w-52 flex-col items-center gap-1.5 rounded-lg border border-dashed border-border bg-background/60 px-4 py-3"
              >
                <Upload class="size-4 text-primary/70" />
                <span class="h-1.5 w-20 rounded-full bg-foreground/15" />
                <span class="h-1 w-14 rounded-full bg-muted-foreground/25" />
              </div>
              <span class="h-1" />
            </div>

            <div class="space-y-1.5">
              <h2 class="flex flex-wrap items-center gap-2 font-medium">
                <span>{{ item.name }} · v{{ item.version }}</span>
                <span
                  v-if="item.publisher === 'official'"
                  class="rounded-md bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary"
                  >{{ t("marketplace.official") }}</span
                >
                <span
                  v-else
                  class="rounded-md border px-2 py-0.5 text-xs font-normal text-muted-foreground"
                  >{{ t("marketplace.community") }}</span
                >
              </h2>
              <div class="flex flex-wrap gap-1.5">
                <span
                  v-for="pageName in item.pages"
                  :key="pageName"
                  class="rounded-md bg-muted px-2 py-0.5 text-xs text-muted-foreground"
                  >{{ t(`marketplace.themePages.${pageName}`) }}</span
                >
              </div>
              <p v-if="item.description" class="text-sm text-muted-foreground">
                {{ item.description }}
              </p>
              <div
                class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground"
              >
                <span class="break-all">{{ item.id }}</span>
                <span v-if="item.author">{{ item.author }}</span>
                <span>{{ formatSize(item.size) }}</span>
                <a
                  :href="repoUrl(item.repo)"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="inline-flex items-center gap-1 hover:text-foreground hover:underline"
                  >{{ item.repo }}<ExternalLink class="size-3"
                /></a>
              </div>
            </div>

            <div class="mt-auto flex items-center gap-2 pt-1">
              <Button
                v-if="marketState(item) === 'installed'"
                size="sm"
                variant="outline"
                disabled
              >
                {{ t("marketplace.installed") }}
              </Button>
              <Button
                v-else
                size="sm"
                :loading="stagingId === item.id + '@' + item.version"
                :disabled="busy || !!inspected"
                @click="inspectMarket(item)"
              >
                {{
                  stagingId === item.id + "@" + item.version
                    ? t("marketplace.downloading")
                    : marketState(item) === "update"
                      ? t("marketplace.getUpdate", { version: item.version })
                      : t("themes.install")
                }}
              </Button>
            </div>
          </div>
        </div>
      </template>
    </div>
    <Dialog
      :open="!!inspected"
      @update:open="
        (value) => {
          if (!value && !busy) void cancelInspect();
        }
      "
    >
      <DialogContent :busy="busy">
        <DialogTitle>{{ t("themes.installTitle") }}</DialogTitle>
        <DialogDescription>{{
          t("themes.installDescription")
        }}</DialogDescription>
        <div v-if="inspected" class="space-y-3 text-sm">
          <div>
            <p class="font-medium">{{ themeMeta(inspected.manifest).name }}</p>
            <p class="text-xs text-muted-foreground">
              {{ inspected.manifest.id }}@{{ inspected.manifest.version }}
            </p>
          </div>
          <p
            v-if="themeMeta(inspected.manifest).description"
            class="text-muted-foreground"
          >
            {{ themeMeta(inspected.manifest).description }}
          </p>
          <p>
            <span v-if="inspected.manifest.author"
              >{{ inspected.manifest.author }} ·
            </span>
            {{
              t("plugins.archiveSize", {
                count: inspected.fileCount,
                size: (inspected.expandedBytes / 1024).toFixed(1),
              })
            }}
          </p>
          <div
            v-if="stagedMarket?.publisher === 'community'"
            class="rounded-lg border p-3 text-xs text-muted-foreground"
          >
            <p>
              {{
                t("marketplace.communityNotice", {
                  repo: stagedMarket.repo,
                })
              }}
            </p>
            <a
              :href="repoUrl(stagedMarket.repo)"
              target="_blank"
              rel="noopener noreferrer"
              class="mt-1 inline-flex items-center gap-1 text-primary hover:underline"
              >{{ stagedMarket.repo }}<ExternalLink class="size-3"
            /></a>
          </div>
          <p class="rounded-lg bg-muted p-3">
            {{ t("themes.trust") }}
          </p>
          <label class="flex items-center gap-2"
            ><input v-model="confirmed" type="checkbox" :disabled="busy" />{{
              t("themes.confirmTrust")
            }}</label
          >
          <p v-if="error" role="alert" class="error-box">{{ error }}</p>
          <div class="flex justify-end gap-2">
            <Button variant="outline" :disabled="busy" @click="cancelInspect">{{
              t("ui.cancel")
            }}</Button>
            <Button
              :loading="activeAction === 'install'"
              :disabled="busy || !confirmed"
              @click="install"
            >
              {{
                activeAction === "install"
                  ? t("ui.installing")
                  : t("themes.install")
              }}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
    <Dialog
      :open="!!removeTarget"
      @update:open="
        (value) => {
          if (!value && !busy) {
            removeTarget = null;
            error = '';
          }
        }
      "
    >
      <DialogContent :busy="busy">
        <DialogTitle>{{ t("themes.uninstallTitle") }}</DialogTitle>
        <DialogDescription>{{ t("themes.uninstallHint") }}</DialogDescription>
        <p v-if="removeTarget" class="text-sm">
          {{ themeMeta(removeTarget.manifest).name }} · v{{
            removeTarget.manifest.version
          }}
        </p>
        <p v-if="error" role="alert" class="error-box">{{ error }}</p>
        <div class="flex justify-end gap-2">
          <Button
            variant="outline"
            :disabled="busy"
            @click="
              removeTarget = null;
              error = '';
            "
            >{{ t("ui.cancel") }}</Button
          >
          <Button
            variant="destructive"
            :loading="activeAction === 'uninstall'"
            :disabled="busy"
            @click="uninstall"
            >{{
              activeAction === "uninstall"
                ? t("ui.uninstalling")
                : t("themes.uninstallConfirm")
            }}</Button
          >
        </div>
      </DialogContent>
    </Dialog>
    <Sheet
      :open="open"
      @update:open="
        (value) => {
          if (!value && busy) return;
          open = value;
          if (!value) error = '';
        }
      "
    >
      <SheetContent
        :busy="busy"
        class="flex w-full flex-col overflow-hidden p-0 sm:max-w-2xl"
      >
        <div class="shrink-0 px-6 pt-6 pr-12">
          <SheetTitle>{{
            selected
              ? `${themeMeta(selected.manifest).name} · v${selected.manifest.version}`
              : t("themes.title")
          }}</SheetTitle>
          <SheetDescription class="sr-only">{{
            t("themes.configure")
          }}</SheetDescription>
        </div>
        <div v-if="selected" class="flex min-h-0 flex-1 flex-col">
          <div class="editor-body">
            <fieldset :disabled="busy" class="min-w-0 space-y-5">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <label class="inline-flex items-center gap-2 text-sm">
                  <input
                    v-model="draftEnabled"
                    type="checkbox"
                    :disabled="
                      busy || selected.source === 'builtin' || selected.active
                    "
                  />
                  {{ t("themes.enableAccess") }}
                </label>
                <div
                  v-if="selected.enabled"
                  class="flex min-w-0 items-center gap-1 rounded-md bg-muted/50 px-2.5 py-1 text-xs text-muted-foreground"
                >
                  <a
                    :href="themePath(selected)"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="truncate font-mono hover:text-foreground hover:underline"
                    >{{ themePath(selected) }}</a
                  >
                  <button
                    type="button"
                    class="shrink-0 rounded p-1 hover:bg-background hover:text-foreground"
                    :aria-label="t('themes.copyLink')"
                    :title="t('themes.copyLink')"
                    @click="copyThemeUrl(selected)"
                  >
                    <Copy class="size-3.5" />
                  </button>
                  <a
                    :href="themePath(selected)"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="shrink-0 rounded p-1 hover:bg-background hover:text-foreground"
                    :aria-label="t('themes.openLink')"
                    :title="t('themes.openLink')"
                  >
                    <ExternalLink class="size-3.5" />
                  </a>
                </div>
              </div>
              <label v-if="hasLocalizedFields" class="field">
                {{ t("themes.language") }}
                <select v-model="editingLocale" class="native-select">
                  <option
                    v-for="lang in languages"
                    :key="lang.tag"
                    :value="lang.tag"
                  >
                    {{ lang.name }}
                  </option>
                </select>
              </label>
              <section v-if="hasConfigFields" class="space-y-4">
                <ThemeField
                  :key="editSession"
                  :field="selected.manifest.configSchema"
                  :localization="selected.manifest"
                  :value="config"
                  :editing-locale="editingLocale"
                  @change="config = ($event as Config) ?? {}"
                />
              </section>
              <p v-else class="subtle">
                {{ t("themes.noConfig") }}
              </p>
            </fieldset>
            <p v-if="error" role="alert" class="error-box">{{ error }}</p>
          </div>
          <div class="editor-footer">
            <Button
              type="button"
              variant="outline"
              :disabled="busy"
              @click="preview('home')"
            >
              {{ t("themes.previewHome") }}</Button
            ><Button
              type="button"
              variant="outline"
              :disabled="busy"
              @click="preview('login')"
            >
              {{ t("themes.previewLogin") }}</Button
            ><Button
              v-if="hasConfigFields || selected.source === 'external'"
              type="button"
              variant="outline"
              :loading="activeAction === 'save'"
              :disabled="busy"
              @click="run('save', save)"
            >
              {{
                activeAction === "save"
                  ? t("ui.saving")
                  : t("themes.saveConfig")
              }}</Button
            ><Button
              type="button"
              :loading="activeAction === 'default'"
              :disabled="busy || selected.active"
              @click="makeDefault(selected, true)"
            >
              {{ t("themes.setDefault") }}
            </Button>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  </div>
</template>
