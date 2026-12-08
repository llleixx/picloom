<script setup lang="ts">
import { t, locale } from "@/lib/i18n";
import { computed, ref, shallowRef } from "vue";
import { useRouter } from "vue-router";
import { useQuery } from "@tanstack/vue-query";
import { comparePluginVersions } from "@/lib/plugin-versions";
import { repoUrl, useMarketplace } from "@/lib/marketplace";
import { size as formatSize } from "@/lib/utils";
import PluginUpgradeSheet from "@/components/PluginUpgradeSheet.vue";
import PackageUploadStatus from "@/components/PackageUploadStatus.vue";
import { usePackageUpload } from "@/lib/package-upload";
import { ExternalLink, Plus, RefreshCw, Search } from "lucide-vue-next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import ActionMenu from "@/components/ActionMenu.vue";
import ActionMenuItem from "@/components/ActionMenuItem.vue";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { api, errorText, notify, queryClient } from "@/lib/api";
import {
  localizePackage,
  type LocalizedPackage,
  type PackageInspection,
  type PackageView,
  type PluginKind,
  type RegistryPluginPackage,
} from "../../../shared/config";

const router = useRouter();
const tab = ref<"installed" | "market">("installed");
const search = ref("");
const kindFilter = ref<"" | PluginKind>("");
const publisherFilter = ref<"" | "official" | "community">("");

const packages = useQuery({
  queryKey: ["plugins"],
  staleTime: 0,
  queryFn: ({ signal }) => api<PackageView[]>("/api/plugins", { signal }),
  select: computed(() => {
    const language = locale.value;
    return (items: PackageView[]) =>
      items.map((item) => localizePackage(item, language));
  }),
});

const {
  query: marketplace,
  refreshing: marketRefreshing,
  refreshCatalog,
} = useMarketplace();

type DisplayPackage = LocalizedPackage<PackageView>;
type MarketPlugin = LocalizedPackage<RegistryPluginPackage>;

const packageInput = ref<HTMLInputElement>();
const { state: packageUpload, upload } = usePackageUpload();
const inspection = shallowRef<PackageInspection | null>(null),
  stagedMarket = shallowRef<RegistryPluginPackage | null>(null),
  stagingId = ref(""),
  trusted = ref(false),
  busy = ref(false),
  error = ref(""),
  remove = shallowRef<DisplayPackage | null>(null),
  detailsSelection = shallowRef<DisplayPackage | null>(null);
const upgradeOpen = ref(false);
const upgradePlugin = shallowRef<DisplayPackage>();
const inspectedMeta = computed(() =>
  inspection.value
    ? localizePackage(inspection.value.manifest, locale.value)
    : null,
);
const details = computed({
  get: () =>
    packages.data.value?.find(
      (p) =>
        p.id === detailsSelection.value?.id &&
        p.version === detailsSelection.value?.version,
    ) ?? null,
  set: (value: DisplayPackage | null) => {
    detailsSelection.value = value;
  },
});
const kinds = computed(() => ({
  path: t("ui.pathStrategy"),
  storage: t("ui.storage"),
  processor: t("ui.processorPlugin"),
}));

const marketPlugins = computed<MarketPlugin[]>(() => {
  const language = locale.value;
  return (marketplace.data.value?.packages ?? [])
    .filter((item): item is RegistryPluginPackage => item.type === "plugin")
    .map((item) => localizePackage(item, language));
});

const marketById = computed(() => {
  const map = new Map<string, MarketPlugin>();
  for (const item of marketPlugins.value) map.set(item.id, item);
  return map;
});

const filteredMarketPlugins = computed(() => {
  const q = search.value.trim().toLowerCase();
  return marketPlugins.value.filter((item) => {
    if (kindFilter.value && item.kind !== kindFilter.value) return false;
    if (publisherFilter.value && item.publisher !== publisherFilter.value)
      return false;
    if (!q) return true;
    return [item.name, item.description, item.id, item.author ?? "", item.repo]
      .some((text) => text.toLowerCase().includes(q));
  });
});

function upgrade(p: DisplayPackage) {
  upgradePlugin.value = p;
  upgradeOpen.value = true;
}
const pluginFamilies = computed(() => {
  const map = new Map<
    string,
    { plugin: DisplayPackage; versions: DisplayPackage[] }
  >();
  for (const p of packages.data.value ?? []) {
    const family = map.get(p.id);
    if (family) family.versions.push(p);
    else map.set(p.id, { plugin: p, versions: [p] });
  }
  return [...map.values()];
});
function hasUpgrades(versions: PackageView[]) {
  return versions.some(
    (p) =>
      p.source === "external" &&
      p.instances.length &&
      versions.some(
        (target) =>
          comparePluginVersions(target.version, p.version) > 0 &&
          target.status === "loaded",
      ),
  );
}
function availableMarketUpdate(
  plugin: DisplayPackage,
  versions: PackageView[],
): MarketPlugin | null {
  if (plugin.source === "builtin") return null;
  const candidate = marketById.value.get(plugin.id);
  if (!candidate) return null;
  return versions.every(
    (installed) =>
      comparePluginVersions(candidate.version, installed.version) > 0,
  )
    ? candidate
    : null;
}
function marketState(
  item: RegistryPluginPackage,
): "install" | "update" | "installed" {
  const installed = (packages.data.value ?? []).filter((p) => p.id === item.id);
  if (!installed.length) return "install";
  return installed.some(
    (p) => comparePluginVersions(p.version, item.version) >= 0,
  )
    ? "installed"
    : "update";
}

const groups = computed(() =>
  (["storage", "path", "processor"] as const)
    .map((kind) => ({
      kind,
      label: t(`plugins.group.${kind}`),
      items: pluginFamilies.value.filter(({ plugin }) => plugin.kind === kind),
    }))
    .filter((group) => group.items.length),
);
const endpoint = (p: PackageView) =>
  `/api/plugins/${encodeURIComponent(p.id)}/versions/${encodeURIComponent(p.version)}`;
function loadDiagnostic(value: string | null) {
  return value === "PLUGIN_LOAD_FAILED" ? "" : (value ?? "");
}
async function refresh() {
  await packages.refetch();
  await queryClient.invalidateQueries({ queryKey: ["plugins"] });
  await queryClient.invalidateQueries({ queryKey: ["sources"] });
}
async function handleRefreshMarket() {
  error.value = "";
  try {
    await refreshCatalog();
  } catch (e) {
    error.value = errorText(e);
  }
}
async function inspect(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file || busy.value) return;
  busy.value = true;
  error.value = "";
  stagedMarket.value = null;
  try {
    if (file.size > 200 * 1024 * 1024)
      throw new Error(t("ui.pluginPackageExceeds200Mb"));
    inspection.value = await upload<PackageInspection>(
      "/api/plugins/inspect",
      file,
    );
    trusted.value = false;
  } catch (e) {
    error.value = errorText(e);
  } finally {
    input.value = "";
    busy.value = false;
  }
}
async function inspectMarket(item: RegistryPluginPackage) {
  if (busy.value) return;
  busy.value = true;
  stagingId.value = `${item.id}@${item.version}`;
  error.value = "";
  try {
    inspection.value = await api<PackageInspection>(
      "/api/plugins/inspect-market",
      {
        method: "POST",
        body: JSON.stringify({ id: item.id, version: item.version }),
      },
    );
    stagedMarket.value = item;
    trusted.value = false;
  } catch (e) {
    error.value = errorText(e);
  } finally {
    stagingId.value = "";
    busy.value = false;
  }
}
async function cancel() {
  const current = inspection.value;
  if (!current) return;
  busy.value = true;
  error.value = "";
  try {
    await api("/api/plugins/staged/" + current.ticket, { method: "DELETE" });
    inspection.value = null;
    stagedMarket.value = null;
  } catch (e) {
    error.value = errorText(e);
  } finally {
    busy.value = false;
  }
}
async function install() {
  if (!inspection.value || !trusted.value) return;
  busy.value = true;
  error.value = "";
  try {
    const result = await api<PackageView>("/api/plugins/install", {
      method: "POST",
      body: JSON.stringify({
        ticket: inspection.value.ticket,
        confirmTrusted: true,
      }),
    });
    inspection.value = null;
    stagedMarket.value = null;
    await refresh();
    if (result.status === "failed")
      error.value = [
        t("ui.installedButFailedToLoadRetryOr"),
        loadDiagnostic(result.error),
      ]
        .filter(Boolean)
        .join(" ");
    else notify({ key: "ui.pluginInstalled" });
  } catch (e) {
    error.value = errorText(e);
  } finally {
    busy.value = false;
  }
}
async function reload(p: PackageView) {
  busy.value = true;
  error.value = "";
  try {
    const result = await api<PackageView>(endpoint(p) + "/reload", {
      method: "POST",
    });
    await refresh();
    if (result.error)
      error.value = [t("plugins.loadError"), loadDiagnostic(result.error)]
        .filter(Boolean)
        .join(" ");
    else notify({ key: "ui.pluginLoaded" });
  } catch (e) {
    error.value = errorText(e);
  } finally {
    busy.value = false;
  }
}
async function uninstall() {
  if (!remove.value) return;
  busy.value = true;
  error.value = "";
  try {
    await api(endpoint(remove.value), { method: "DELETE" });
    remove.value = null;
    await refresh();
    notify({ key: "ui.pluginUninstalled" });
  } catch (e) {
    error.value = errorText(e);
    await refresh();
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <div>
    <header class="page-header">
      <div class="min-w-0">
        <h1 class="page-heading">
          {{ t("ui.plugins") }}
        </h1>
        <p class="mt-2 subtle">
          {{ t("ui.installPluginsForStoragePathsProcessingAnd") }}
        </p>
      </div>
      <div>
        <Button
          :loading="busy && !inspection && !remove && !stagingId"
          :disabled="busy || !!inspection"
          @click="packageInput?.click()"
        >
          <Plus v-if="!(busy && !inspection && !remove && !stagingId)" />{{
            busy && !inspection && !remove && !stagingId
              ? t("ui.processing")
              : t("ui.uploadPackage")
          }}
        </Button>
        <input
          ref="packageInput"
          :aria-label="t('ui.uploadPackage')"
          type="file"
          accept=".zip,application/zip"
          class="hidden"
          :disabled="busy || !!inspection"
          @change="inspect"
        />
      </div>
    </header>
    <div class="space-y-6">
      <div class="border-b pb-3">
        <div
          role="tablist"
          :aria-label="t('ui.plugins')"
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
        v-if="error && !inspection && !remove"
        role="alert"
        class="error-box"
      >
        {{ error }}
      </p>

      <template v-if="tab === 'installed'">
        <p class="text-sm text-muted-foreground">
          {{ t("ui.zipOnlyUpTo20Mb512") }}
        </p>
        <p v-if="packages.isPending.value" role="status" class="subtle">
          {{ t("ui.loading") }}
        </p>
        <div
          v-else-if="packages.isError.value"
          role="alert"
          class="error-box flex flex-wrap items-center justify-between gap-3"
        >
          <span>{{ errorText(packages.error.value) }}</span>
          <Button variant="outline" size="sm" @click="packages.refetch()">{{
            t("ui.retry")
          }}</Button>
        </div>
        <p
          v-else-if="!packages.data.value?.length"
          class="py-16 text-center subtle"
        >
          {{ t("ui.noPluginsInstalled") }}
        </p>
        <div v-else class="space-y-7">
          <section
            v-for="group in groups"
            :key="group.kind"
            :aria-labelledby="'plugins-' + group.kind"
          >
            <h2
              :id="'plugins-' + group.kind"
              class="section-heading mb-3 flex items-center gap-3"
            >
              {{ group.label
              }}<span class="text-sm font-normal text-muted-foreground">{{
                group.items.length
              }}</span>
            </h2>
            <div class="divide-y border-y">
              <article
                v-for="family in group.items"
                :key="family.plugin.id"
                class="space-y-2 py-3"
              >
                <div class="flex flex-wrap items-start justify-between gap-4">
                  <div class="min-w-0 flex-1 space-y-1">
                    <h3 class="font-medium">{{ family.plugin.name }}</h3>
                    <p
                      v-if="family.plugin.description"
                      class="text-sm text-muted-foreground"
                    >
                      {{ family.plugin.description }}
                    </p>
                    <div
                      v-if="family.plugin.kind === 'processor'"
                      class="flex flex-wrap gap-2"
                    >
                      <span
                        v-for="stage in [
                          ...new Set(
                            family.versions.flatMap(
                              (p) => p.supportedStages ?? [],
                            ),
                          ),
                        ]"
                        :key="stage"
                        class="rounded-md bg-primary/5 px-2 py-0.5 text-xs text-primary"
                        >{{ t(`plugins.stage.${stage}`) }}</span
                      >
                    </div>
                  </div>
                  <div class="flex flex-wrap items-center gap-2">
                    <Button
                      v-if="
                        availableMarketUpdate(family.plugin, family.versions)
                      "
                      size="sm"
                      :loading="
                        stagingId ===
                        family.plugin.id +
                          '@' +
                          availableMarketUpdate(
                            family.plugin,
                            family.versions,
                          )!.version
                      "
                      :disabled="busy || !!inspection"
                      @click="
                        inspectMarket(
                          availableMarketUpdate(
                            family.plugin,
                            family.versions,
                          )!,
                        )
                      "
                    >
                      {{
                        stagingId ===
                        family.plugin.id +
                          "@" +
                          availableMarketUpdate(
                            family.plugin,
                            family.versions,
                          )!.version
                          ? t("marketplace.downloading")
                          : t("marketplace.updateAvailable", {
                              version: availableMarketUpdate(
                                family.plugin,
                                family.versions,
                              )!.version,
                            })
                      }}
                    </Button>
                    <Button
                      v-if="hasUpgrades(family.versions)"
                      size="sm"
                      variant="outline"
                      @click="upgrade(family.plugin)"
                      >{{ t("plugins.upgrade") }}</Button
                    >
                  </div>
                </div>
                <div
                  v-for="p in family.versions"
                  :key="p.version"
                  class="flex flex-wrap items-center justify-between gap-3"
                >
                  <div
                    class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground"
                  >
                    <span class="break-all">{{ p.id }}</span>
                    <span class="font-medium text-foreground"
                      >v{{ p.version }}</span
                    >
                    <span
                      v-if="p.source === 'builtin'"
                      class="rounded-md border px-2 py-0.5 text-xs text-muted-foreground"
                      >{{ t("ui.builtIn") }}</span
                    >
                    <span
                      v-if="p.status === 'failed'"
                      class="rounded-md bg-destructive/10 px-2 py-0.5 text-xs font-medium text-destructive"
                      >{{ t("ui.loadFailed") }}</span
                    >
                    <span>{{
                      t("plugins.usageCount", { count: p.instances.length })
                    }}</span>
                    <span v-if="family.versions.length > 1 && p.canUninstall">{{
                      t("plugins.unusedVersion")
                    }}</span>
                  </div>
                  <div class="flex flex-wrap items-center gap-2">
                    <Button size="sm" variant="outline" @click="details = p">{{
                      t("ui.details")
                    }}</Button>
                    <Button
                      v-if="p.status === 'failed'"
                      size="sm"
                      variant="outline"
                      :disabled="busy"
                      @click="reload(p)"
                      >{{ t("ui.retryLoading") }}</Button
                    >
                    <ActionMenu
                      v-if="
                        p.source === 'external' ||
                        (p.status === 'loaded' && p.kind === 'storage')
                      "
                      :label="
                        t('ui.moreActions', {
                          name: p.name + ' · v' + p.version,
                        })
                      "
                    >
                      <ActionMenuItem
                        v-if="p.status === 'loaded' && p.kind === 'storage'"
                        @select="
                          router.push({
                            path: '/app/config/sources',
                            query: { plugin: p.id + '@' + p.version },
                          })
                        "
                        >{{ t("ui.createSource") }}</ActionMenuItem
                      >
                      <ActionMenuItem
                        v-if="p.source === 'external'"
                        destructive
                        :separator="
                          p.status === 'loaded' && p.kind === 'storage'
                        "
                        :disabled="busy || !p.canUninstall"
                        :description="
                          !p.canUninstall
                            ? t('plugins.usageCount', {
                                count: p.instances.length,
                              })
                            : undefined
                        "
                        @select="
                          remove = p;
                          error = '';
                        "
                        >{{ t("ui.uninstall") }}</ActionMenuItem
                      >
                    </ActionMenu>
                  </div>
                </div>
              </article>
            </div>
          </section>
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
              :aria-label="t('marketplace.searchPlugins')"
              :placeholder="t('marketplace.searchPlugins')"
              class="pl-9"
            />
          </div>
          <select
            v-model="kindFilter"
            :aria-label="t('marketplace.allKinds')"
            class="native-select"
          >
            <option value="">{{ t("marketplace.allKinds") }}</option>
            <option value="storage">{{ t("plugins.group.storage") }}</option>
            <option value="path">{{ t("plugins.group.path") }}</option>
            <option value="processor">
              {{ t("plugins.group.processor") }}
            </option>
          </select>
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
          v-else-if="!filteredMarketPlugins.length"
          class="py-16 text-center subtle"
        >
          {{ t("marketplace.empty") }}
        </p>
        <div v-else class="divide-y border-y">
          <article
            v-for="item in filteredMarketPlugins"
            :key="item.id + '@' + item.version"
            class="flex flex-wrap items-start justify-between gap-4 py-3.5"
          >
            <div class="min-w-0 flex-1 space-y-1.5">
              <div class="flex flex-wrap items-center gap-2">
                <h3 class="font-medium">{{ item.name }}</h3>
                <span class="text-xs font-medium text-muted-foreground"
                  >v{{ item.version }}</span
                >
                <span
                  v-if="item.publisher === 'official'"
                  class="rounded-md bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary"
                  >{{ t("marketplace.official") }}</span
                >
                <span
                  v-else
                  class="rounded-md border px-2 py-0.5 text-xs text-muted-foreground"
                  >{{ t("marketplace.community") }}</span
                >
                <span
                  class="rounded-md bg-muted px-2 py-0.5 text-xs text-muted-foreground"
                  >{{ kinds[item.kind] }}</span
                >
                <template v-if="item.kind === 'processor'">
                  <span
                    v-for="stage in item.supportedStages ?? []"
                    :key="stage"
                    class="rounded-md bg-primary/5 px-2 py-0.5 text-xs text-primary"
                    >{{ t(`plugins.stage.${stage}`) }}</span
                  >
                </template>
              </div>
              <p
                v-if="item.description"
                class="text-sm text-muted-foreground"
              >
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
            <div class="shrink-0">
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
                :disabled="busy || !!inspection"
                @click="inspectMarket(item)"
              >
                {{
                  stagingId === item.id + "@" + item.version
                    ? t("marketplace.downloading")
                    : marketState(item) === "update"
                      ? t("marketplace.getUpdate", { version: item.version })
                      : t("ui.install")
                }}
              </Button>
            </div>
          </article>
        </div>
      </template>

      <PluginUpgradeSheet
        v-if="upgradePlugin"
        v-model="upgradeOpen"
        :plugin-id="upgradePlugin.id"
        :name="upgradePlugin.name"
        :packages="packages.data.value ?? []"
      />
      <Dialog
        :open="!!inspection"
        @update:open="
          (value) => {
            if (!value && !busy) void cancel();
          }
        "
        ><DialogContent :busy="busy"
          ><DialogTitle>{{ t("ui.installPlugin") }}</DialogTitle
          ><DialogDescription>{{
            t("ui.packageStructureCheckedInstallingWillRunIts")
          }}</DialogDescription>
          <div v-if="inspection && inspectedMeta" class="space-y-3 text-sm">
            <div>
              <p class="font-medium">{{ inspectedMeta.name }}</p>
              <p class="text-xs text-muted-foreground">
                {{ inspection.manifest.id }}@{{ inspection.manifest.version }}
              </p>
            </div>
            <p v-if="inspectedMeta.description" class="text-muted-foreground">
              {{ inspectedMeta.description }}
            </p>
            <p>
              <span v-if="inspection.manifest.author"
                >{{ inspection.manifest.author }} ·
              </span>
              {{ kinds[inspection.manifest.kind] }} ·
              {{
                t("plugins.archiveSize", {
                  count: inspection.fileCount,
                  size: (inspection.expandedBytes / 1024).toFixed(1),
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
              {{ t("ui.pluginsCanAccessServerFilesAndThe") }}
            </p>
            <label class="flex items-center gap-2"
              ><input v-model="trusted" type="checkbox" :disabled="busy" />{{
                t("ui.iTrustThisPluginAndAllowIt")
              }}</label
            >
            <p v-if="error" role="alert" class="error-box">
              {{ error }}
            </p>
            <div class="flex justify-end gap-2">
              <Button variant="outline" :disabled="busy" @click="cancel">{{
                t("ui.cancel")
              }}</Button
              ><Button :loading="busy" :disabled="!trusted" @click="install">{{
                busy ? t("ui.installing") : t("ui.install")
              }}</Button>
            </div>
          </div></DialogContent
        ></Dialog
      >
      <Dialog
        :open="!!remove"
        @update:open="
          (value) => {
            if (!value && !busy) {
              remove = null;
              error = '';
            }
          }
        "
        ><DialogContent :busy="busy"
          ><DialogTitle>{{ t("ui.uninstallPlugin") }}</DialogTitle
          ><DialogDescription>{{
            t("ui.removesThisVersionOnlySettingsAndImages")
          }}</DialogDescription>
          <p>{{ remove?.name }} · v{{ remove?.version }}</p>
          <p v-if="error" role="alert" class="error-box">{{ error }}</p>
          <div class="flex justify-end gap-2">
            <Button
              variant="outline"
              :disabled="busy"
              @click="
                remove = null;
                error = '';
              "
              >{{ t("ui.cancel") }}</Button
            ><Button variant="destructive" :loading="busy" @click="uninstall">{{
              busy ? t("ui.uninstalling") : t("ui.uninstallPlugin2")
            }}</Button>
          </div></DialogContent
        ></Dialog
      >
      <Dialog
        :open="!!details"
        @update:open="
          (value) => {
            if (!value) details = null;
          }
        "
        ><DialogContent
          ><DialogTitle>{{ t("ui.pluginDetails") }}</DialogTitle
          ><DialogDescription>{{ t("ui.statusAndUsage") }}</DialogDescription>
          <div v-if="details" class="space-y-3 text-sm">
            <p>{{ details.name }} · {{ details.id }}@{{ details.version }}</p>
            <p>
              <span v-if="details.source === 'builtin' || details.author">
                {{
                  details.source === "builtin"
                    ? t("ui.builtIn")
                    : details.author
                }}
                ·
              </span>
              {{
                details.status === "loaded"
                  ? t("ui.loaded")
                  : t("ui.loadFailed")
              }}
            </p>
            <p v-if="details.error" class="text-destructive">
              {{ t("plugins.loadError") }}
              <span
                v-if="loadDiagnostic(details.error)"
                class="block text-xs"
                >{{ loadDiagnostic(details.error) }}</span
              >
            </p>
            <p v-if="!details.instances.length">{{ t("ui.notInUse") }}</p>
            <ul v-else class="space-y-2">
              <li v-for="i in details.instances" :key="i.id">
                <RouterLink
                  v-if="details.kind === 'storage'"
                  :to="{
                    path: '/app/config/sources',
                    query: { instance: i.id },
                  }"
                  class="text-primary"
                  >{{ i.name }}</RouterLink
                >
                <span v-else>{{ i.name }}</span>
              </li>
            </ul>
          </div></DialogContent
        ></Dialog
      >
    </div>
  </div>
</template>
