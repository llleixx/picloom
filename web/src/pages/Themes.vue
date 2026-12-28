<script setup lang="ts">
import { ref, shallowRef, onMounted, computed } from "vue";
import { api, ApiError, errorText, notify } from "../lib/api";
import { useDraftGuard } from "@/lib/draft-guard";
import DiscardChangesDialog from "@/components/DiscardChangesDialog.vue";
import defaultPreview from "@/assets/theme-default.jpg";
import ThemeLink from "@/components/ThemeLink.vue";
import PackageTabs from "@/components/PackageTabs.vue";
import PackageUploadStatus from "../components/PackageUploadStatus.vue";
import { usePackageUpload } from "../lib/package-upload";
import { comparePluginVersions } from "../lib/plugin-versions";
import { repoUrl, useMarketplace } from "../lib/marketplace";
import { size as formatSize } from "../lib/utils";
import { t, locale } from "../lib/i18n";
import { ExternalLink, Plus, RefreshCw } from "lucide-vue-next";
import SearchField from "@/components/SearchField.vue";
import { Button } from "@/components/ui/button";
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

const guard = useDraftGuard(
  open,
  busy,
  () => [config.value, draftEnabled.value],
  () => {
    error.value = "";
  },
);
const { dirty } = guard;
function hasConfigFields(theme: InstalledTheme) {
  return Object.keys(theme.manifest.configSchema?.properties ?? {}).length > 0;
}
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

function themePreview(theme: InstalledTheme) {
  if (failedPreviews.value[themeKey(theme)]) return;
  if (theme.source === "builtin") return defaultPreview;
  if (theme.manifest.preview)
    return themeAssetUrl(theme.baseUrl, theme.manifest.preview);
}

const themePages = [
  { key: "home", path: "/", previewLabel: "themes.previewHome" },
  { key: "login", path: "/login", previewLabel: "themes.previewLogin" },
] as const;
type ThemePage = (typeof themePages)[number];

function supportedPages(theme: InstalledTheme) {
  return themePages.filter((page) => theme.manifest.pages[page.key]);
}
const selectedPages = computed(() =>
  selected.value ? supportedPages(selected.value) : [],
);

function themePath(theme: InstalledTheme, page: ThemePage) {
  const param =
    theme.source === "builtin"
      ? "default"
      : themeKey(theme).replaceAll("+", "%2B");
  return `${page.path}?theme=${param}`;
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
  guard.markClean();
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
  await api(versionPath(current.manifest) + "/config", {
    method: "PUT",
    body: JSON.stringify({ config: config.value }),
  });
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
    if (fromDrawer && dirty.value) {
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

function preview(theme: InstalledTheme, page: ThemePage) {
  const m = theme.manifest;
  window.open(
    `${page.path}?previewId=${encodeURIComponent(m.id)}&previewVersion=${encodeURIComponent(m.version)}`,
    "_blank",
    "noopener,noreferrer",
  );
}

onMounted(() => void reloadThemes());
</script>
<template>
  <div>
    <header class="page-header">
      <h1 class="page-heading">{{ t("themes.title") }}</h1>
      <div>
        <Button
          class="max-sm:px-2.5"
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
    <PackageTabs
      :label="t('themes.title')"
      :hint="[t('themes.packageHint'), t('themes.trust')].join(' ')"
    >
      <PackageUploadStatus v-if="packageUpload" :state="packageUpload" />
      <p
        v-if="error && !open && !inspected && !removeTarget"
        role="alert"
        class="error-box"
      >
        {{ error }}
      </p>

      <template #installed>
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
          <article
            v-for="theme in themes"
            :key="themeKey(theme)"
            class="panel grid min-w-0 grid-cols-1 content-start gap-y-0 p-4 [overflow-wrap:anywhere] md:row-span-3 md:grid-rows-subgrid"
          >
            <div class="min-w-0">
              <img
                v-if="themePreview(theme)"
                :src="themePreview(theme)"
                loading="lazy"
                alt=""
                class="mb-3 h-36 w-full rounded-lg border border-border/50 object-cover"
                @error="failedPreviews[themeKey(theme)] = true"
              />
              <div class="space-y-1">
                <h2 class="flex flex-wrap items-center gap-2">
                  <span class="text-[0.9375rem] font-semibold">{{
                    themeMeta(theme.manifest).name
                  }}</span>
                  <span class="text-xs text-muted-foreground"
                    >v{{ theme.manifest.version }}</span
                  >
                  <span
                    v-if="theme.source === 'builtin'"
                    class="rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground"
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
              <p v-if="!theme.compatible" class="error-box mt-3">
                {{ t("themes.incompatible") }}
              </p>
            </div>
            <div v-if="theme.enabled" class="min-w-0 space-y-1 pt-3">
              <ThemeLink
                v-for="page in supportedPages(theme)"
                :key="page.key"
                :path="themePath(theme, page)"
                :login="page.key === 'login'"
              />
            </div>
            <footer
              class="flex flex-wrap-reverse items-center gap-2 self-end pt-3 md:row-start-3"
            >
              <div class="flex items-center gap-2">
                <Button
                  v-if="hasConfigFields(theme)"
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
                  <template v-if="theme.compatible && !hasConfigFields(theme)">
                    <ActionMenuItem
                      v-for="page in supportedPages(theme)"
                      :key="page.key"
                      :disabled="busy"
                      @select="preview(theme, page)"
                      >{{ t(page.previewLabel) }}</ActionMenuItem
                    >
                  </template>
                  <ActionMenuItem
                    v-if="!theme.active && theme.compatible"
                    :disabled="busy"
                    @select="makeDefault(theme)"
                  >
                    {{ t("themes.setDefault") }}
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
                      theme.enabled ||
                      (theme.compatible &&
                        (!theme.active || !hasConfigFields(theme)))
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
              <Button
                v-if="availableThemeUpdate(theme)"
                size="sm"
                class="h-auto min-h-8 max-w-full whitespace-normal"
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
            </footer>
          </article>
        </div>
      </template>

      <template #market>
        <div class="flex flex-wrap items-center gap-2">
          <SearchField
            v-model="search"
            :label="t('marketplace.searchThemes')"
          />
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
            <RefreshCw
              :class="{ 'motion-safe:animate-spin': marketRefreshing }"
            />{{ t("ui.refresh") }}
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
            class="panel flex min-w-0 flex-col gap-3 p-4 [overflow-wrap:anywhere]"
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
    </PackageTabs>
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
                size: formatSize(inspected.expandedBytes),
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
    <Sheet :open="open" @update:open="!$event && guard.close()">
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
                <ThemeLink
                  v-if="selected.enabled && selectedPages[0]"
                  :path="themePath(selected, selectedPages[0])"
                  :login="selectedPages[0].key === 'login'"
                />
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
              <section class="space-y-4">
                <ThemeField
                  :key="editSession"
                  :field="selected.manifest.configSchema"
                  :localization="selected.manifest"
                  :value="config"
                  :editing-locale="editingLocale"
                  @change="config = ($event as Config) ?? {}"
                />
              </section>
              <p v-if="dirty" role="status" class="subtle">
                {{ t("themes.previewSaved") }}
              </p>
            </fieldset>
            <p v-if="error" role="alert" class="error-box">{{ error }}</p>
          </div>
          <div class="editor-footer">
            <Button
              v-for="page in selectedPages"
              :key="page.key"
              type="button"
              variant="outline"
              :disabled="busy"
              @click="preview(selected, page)"
              >{{ t(page.previewLabel) }}</Button
            >
            <Button
              type="button"
              variant="outline"
              :loading="activeAction === 'save'"
              :disabled="busy || !dirty"
              @click="run('save', save)"
            >
              {{
                activeAction === "save"
                  ? t("ui.saving")
                  : t("themes.saveConfig")
              }}</Button
            ><Button
              type="button"
              v-if="!selected.active"
              :loading="activeAction === 'default'"
              :disabled="busy"
              @click="makeDefault(selected, true)"
            >
              {{ t(dirty ? "themes.saveAndApply" : "themes.setDefault") }}
            </Button>
          </div>
        </div>
      </SheetContent>
    </Sheet>
    <DiscardChangesDialog :leave="guard.leave" />
  </div>
</template>
