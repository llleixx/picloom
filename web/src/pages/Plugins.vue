<script setup lang="ts">
import { t, locale } from "@/lib/i18n";
import { computed, ref, shallowRef } from "vue";
import { useRouter } from "vue-router";
import { useQuery } from "@tanstack/vue-query";
import { comparePluginVersions } from "@/lib/plugin-versions";
import PluginUpgradeSheet from "@/components/PluginUpgradeSheet.vue";
import PackageUploadStatus from "@/components/PackageUploadStatus.vue";
import { usePackageUpload } from "@/lib/package-upload";
import { Plus } from "lucide-vue-next";
import { Button } from "@/components/ui/button";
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
} from "../../../shared/config";

const router = useRouter();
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
type DisplayPackage = LocalizedPackage<PackageView>;
const packageInput = ref<HTMLInputElement>();
const { state: packageUpload, upload } = usePackageUpload();
const inspection = shallowRef<PackageInspection | null>(null),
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
async function inspect(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file || busy.value) return;
  busy.value = true;
  error.value = "";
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
async function cancel() {
  const current = inspection.value;
  if (!current) return;
  busy.value = true;
  error.value = "";
  try {
    await api("/api/plugins/staged/" + current.ticket, { method: "DELETE" });
    inspection.value = null;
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
          :loading="busy && !inspection && !remove"
          :disabled="busy || !!inspection"
          @click="packageInput?.click()"
        >
          <Plus v-if="!busy" />{{
            busy ? t("ui.processing") : t("ui.uploadPackage")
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
      <p class="text-sm text-muted-foreground">
        {{ t("ui.zipOnlyUpTo20Mb512") }}
      </p>
      <PackageUploadStatus v-if="packageUpload" :state="packageUpload" />
      <p
        v-if="error"
        role="alert"
        class="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive"
      >
        {{ error }}
      </p>
      <p v-if="packages.isPending.value" class="subtle">
        {{ t("ui.loading") }}
      </p>
      <div v-else-if="packages.isError.value" role="alert">
        <p>{{ errorText(packages.error.value) }}</p>
        <Button variant="outline" @click="packages.refetch()">{{
          t("ui.retry")
        }}</Button>
      </div>
      <p v-else-if="!packages.data.value?.length" class="subtle">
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
                      class="rounded-md bg-primary/5 px-2 py-1 text-xs text-primary"
                      >{{ t(`plugins.stage.${stage}`) }}</span
                    >
                  </div>
                </div>
                <Button
                  v-if="hasUpgrades(family.versions)"
                  size="sm"
                  variant="outline"
                  @click="upgrade(family.plugin)"
                  >{{ t("plugins.upgrade") }}</Button
                >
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
                  <span v-if="p.source === 'builtin'">{{
                    t("ui.builtIn")
                  }}</span>
                  <span v-if="p.status === 'failed'" class="text-destructive">{{
                    t("ui.loadFailed")
                  }}</span>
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
                      t('ui.moreActions', { name: p.name + ' · v' + p.version })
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
                      :separator="p.status === 'loaded' && p.kind === 'storage'"
                      :disabled="busy || !p.canUninstall"
                      :description="
                        !p.canUninstall
                          ? t('plugins.usageCount', {
                              count: p.instances.length,
                            })
                          : undefined
                      "
                      @select="remove = p"
                      >{{ t("ui.uninstall") }}</ActionMenuItem
                    >
                  </ActionMenu>
                </div>
              </div>
            </article>
          </div>
        </section>
      </div>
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
            <p class="rounded-lg bg-muted p-3">
              {{ t("ui.pluginsCanAccessServerFilesAndThe") }}
            </p>
            <label class="flex gap-2"
              ><input v-model="trusted" type="checkbox" :disabled="busy" />{{
                t("ui.iTrustThisPluginAndAllowIt")
              }}</label
            >
            <p v-if="error" role="alert" class="text-destructive">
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
            if (!value && !busy) remove = null;
          }
        "
        ><DialogContent :busy="busy"
          ><DialogTitle>{{ t("ui.uninstallPlugin") }}</DialogTitle
          ><DialogDescription>{{
            t("ui.removesThisVersionOnlySettingsAndImages")
          }}</DialogDescription>
          <p>{{ remove?.name }} · {{ remove?.version }}</p>
          <p v-if="error" role="alert" class="text-destructive">{{ error }}</p>
          <div class="flex justify-end gap-2">
            <Button variant="outline" :disabled="busy" @click="remove = null">{{
              t("ui.cancel")
            }}</Button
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
