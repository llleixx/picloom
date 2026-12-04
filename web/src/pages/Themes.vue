<script setup lang="ts">
import { ref, shallowRef, onMounted, computed } from "vue";
import { api, ApiError, errorText, notify } from "../lib/api";
import PackageUploadStatus from "../components/PackageUploadStatus.vue";
import { usePackageUpload } from "../lib/package-upload";
import { t, locale } from "../lib/i18n";
import { Plus, Upload } from "lucide-vue-next";
import { Button } from "@/components/ui/button";
import ActionMenu from "@/components/ActionMenu.vue";
import ActionMenuItem from "@/components/ActionMenuItem.vue";
import { languages } from "../../../shared/locales";
import {
  localizePackage,
  schemaNodes,
  themeAssetUrl,
  type Config,
  type InstalledTheme,
  type PackageInspection,
  type ThemeManifest,
} from "../../../shared/config";
import ThemeField from "../components/ThemeField.vue";

function themeMeta(manifest: ThemeManifest) {
  return localizePackage(manifest, locale.value);
}

const packageInput = ref<HTMLInputElement>();
const themes = shallowRef<InstalledTheme[]>([]),
  failedPreviews = ref<Record<string, boolean>>({}),
  selected = shallowRef<InstalledTheme | null>(null),
  config = shallowRef<Config>({});
const inspected = shallowRef<PackageInspection<ThemeManifest> | null>(null),
  confirmed = ref(false),
  busy = ref(false),
  error = ref("");
const editSession = ref(0);
const editingLocale = ref(
  languages.some((l) => l.tag === locale.value) ? locale.value : "en-US",
);
const { state: packageUpload, upload } = usePackageUpload();

const hasConfigFields = computed(
  () =>
    Object.keys(selected.value?.manifest.configSchema?.properties ?? {}).length >
    0,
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

async function load() {
  failedPreviews.value = {};
  themes.value = await api<InstalledTheme[]>("/api/themes");
}

async function run(fn: () => Promise<unknown>) {
  if (busy.value) return;
  busy.value = true;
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
    busy.value = false;
  }
}

function edit(theme: InstalledTheme) {
  editSession.value++;
  selected.value = theme;
  config.value = structuredClone(theme.config);
  if (languages.some((l) => l.tag === locale.value)) {
    editingLocale.value = locale.value;
  }
}

const versionPath = (m: Pick<ThemeManifest, "id" | "version">) =>
  `/api/themes/${encodeURIComponent(m.id)}/versions/${encodeURIComponent(m.version)}`;

async function inspect(file?: File) {
  if (!file || busy.value) return;
  inspected.value = null;
  confirmed.value = false;
  await run(async () => {
    if (file.size > 20 * 1024 * 1024) {
      throw new Error(t("ui.packageExceeds20Mb"));
    }
    inspected.value = await upload<PackageInspection<ThemeManifest>>(
      "/api/themes/inspect",
      file,
    );
  });
}

async function cancelInspect() {
  const current = inspected.value;
  if (!current) return;
  await run(async () => {
    await api(`/api/themes/staged/${current.ticket}`, { method: "DELETE" });
    inspected.value = null;
    confirmed.value = false;
  });
}

async function save() {
  if (!selected.value) return;
  await api(versionPath(selected.value.manifest) + "/config", {
    method: "PUT",
    body: JSON.stringify({ config: config.value }),
  });
  await load();
  notify({ key: "themes.saved" });
}

function preview(page: string) {
  const m = selected.value!.manifest;
  window.open(
    `${page === "home" ? "/" : "/login"}?previewId=${encodeURIComponent(m.id)}&previewVersion=${encodeURIComponent(m.version)}`,
    "_blank",
    "noopener,noreferrer",
  );
}

onMounted(() => run(load));
</script>
<template>
  <div>
    <header class="page-header">
      <div class="min-w-0">
        <h1 class="page-heading">{{ t("themes.title") }}</h1>
        <p class="mt-2 subtle">{{ t("themes.trust") }}</p>
      </div>
      <Button
        class="shrink-0"
        :disabled="busy || !!inspected"
        @click="packageInput?.click()"
      >
        <Plus />{{ t("themes.uploadPackage") }}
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
    </header>
    <div class="space-y-6">
      <p v-if="error" role="alert" class="error-box">{{ error }}</p>
      <p class="subtle">{{ t("themes.packageHint") }}</p>
      <PackageUploadStatus v-if="packageUpload" :state="packageUpload" />
      <div v-if="inspected" class="panel space-y-4 p-4">
        <div class="space-y-1 text-sm">
          <p class="font-medium">
            {{ themeMeta(inspected.manifest).name }} ·
            {{ inspected.manifest.version }}
          </p>
          <p
            v-if="themeMeta(inspected.manifest).description"
            class="text-muted-foreground"
          >
            {{ themeMeta(inspected.manifest).description }}
          </p>
          <p class="text-xs text-muted-foreground">
            {{ inspected.manifest.id }}
            <span v-if="inspected.manifest.author">
              · {{ inspected.manifest.author }}</span
            >
            ·
            {{
              t("plugins.archiveSize", {
                count: inspected.fileCount,
                size: (inspected.expandedBytes / 1024).toFixed(1),
              })
            }}
          </p>
        </div>
        <label class="flex items-center gap-2 text-sm"
          ><input type="checkbox" v-model="confirmed" :disabled="busy" />{{
            t("themes.confirmTrust")
          }}</label
        >
        <div class="flex gap-2">
          <Button variant="outline" :disabled="busy" @click="cancelInspect">{{
            t("ui.cancel")
          }}</Button>
          <Button
            :disabled="busy || !confirmed"
            @click="
              run(async () => {
                await api('/api/themes/install', {
                  method: 'POST',
                  body: JSON.stringify({
                    ticket: inspected!.ticket,
                    confirmTrusted: true,
                  }),
                });
                inspected = null;
                await load();
              })
            "
          >
            {{ t("themes.install") }}
          </Button>
        </div>
      </div>
      <div class="grid gap-4 md:grid-cols-2">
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
                >{{ themeMeta(theme.manifest).name }} ·
                {{ theme.manifest.version }}</span
              >
              <span
                v-if="theme.source === 'builtin'"
                class="text-xs font-normal text-muted-foreground"
                >{{ t("ui.builtIn") }}</span
              >
              <span
                v-if="theme.active"
                class="text-xs font-normal text-primary"
                >{{ t("themes.active") }}</span
              >
            </h2>
            <p
              v-if="themeMeta(theme.manifest).description"
              class="text-sm text-muted-foreground"
            >
              {{ themeMeta(theme.manifest).description }}
            </p>
            <p class="subtle">
              {{ theme.manifest.id }}
              <span v-if="theme.manifest.author">
                · {{ theme.manifest.author }}</span
              >
            </p>
          </div>
          <p v-if="!theme.compatible" class="error-box">
            {{ t("themes.incompatible") }}
          </p>
          <div class="mt-auto flex items-center gap-2 pt-1">
            <Button
              size="sm"
              variant="outline"
              :disabled="busy || !theme.compatible"
              @click="edit(theme)"
            >
              {{ t("themes.configure") }}
            </Button>
            <ActionMenu
              v-if="theme.source === 'external'"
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
                destructive
                :disabled="busy || !theme.canUninstall"
                :description="theme.active ? t('themes.active') : undefined"
                @select="
                  run(async () => {
                    await api(versionPath(theme.manifest), {
                      method: 'DELETE',
                    });
                    if (
                      selected?.manifest.id === theme.manifest.id &&
                      selected?.manifest.version === theme.manifest.version
                    )
                      selected = null;
                    await load();
                  })
                "
              >
                {{ t("themes.uninstall") }}
              </ActionMenuItem>
            </ActionMenu>
          </div>
        </div>
      </div>
      <fieldset
        v-if="selected"
        :disabled="busy"
        class="panel max-w-2xl space-y-5 p-6"
      >
        <div class="space-y-2">
          <h2 class="section-heading">
            {{ themeMeta(selected.manifest).name }} ·
            {{ selected.manifest.version }}
          </h2>
          <p v-if="hasConfigFields" class="subtle">
            {{ t("themes.draftHelp") }}
          </p>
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
        <div class="form-actions">
          <Button
            v-if="hasConfigFields"
            variant="outline"
            :disabled="busy"
            @click="run(save)"
          >
            {{ t("themes.saveDraft") }}</Button
          ><Button variant="outline" :disabled="busy" @click="preview('home')">
            {{ t("themes.previewHome") }}</Button
          ><Button variant="outline" :disabled="busy" @click="preview('login')">
            {{ t("themes.previewLogin") }}</Button
          ><Button
            :disabled="busy"
            @click="
              run(async () => {
                if (hasConfigFields) await save();
                await api('/api/theme', {
                  method: 'PUT',
                  body: JSON.stringify({
                    id: selected!.manifest.id,
                    version: selected!.manifest.version,
                  }),
                });
                await load();
                const updated = themes.find(
                  (v) =>
                    v.manifest.id === selected!.manifest.id &&
                    v.manifest.version === selected!.manifest.version,
                );
                if (updated) edit(updated);
                notify({ key: 'themes.applied' });
              })
            "
          >
            {{ t("themes.apply") }}
          </Button>
        </div>
      </fieldset>
    </div>
  </div>
</template>
