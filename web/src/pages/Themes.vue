<script setup lang="ts">
import { ref, shallowRef, onMounted, computed } from "vue";
import { api, ApiError, copy, errorText, notify } from "../lib/api";
import PackageUploadStatus from "../components/PackageUploadStatus.vue";
import { usePackageUpload } from "../lib/package-upload";
import { t, locale } from "../lib/i18n";
import { Copy, ExternalLink, Plus, Upload } from "lucide-vue-next";
import { Button } from "@/components/ui/button";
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
  open = ref(false),
  draftEnabled = ref(false),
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
      (v) => v.manifest.id === manifest.id && v.manifest.version === manifest.version,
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
  return run(async () => {
    await api(versionPath(theme.manifest) + "/enabled", {
      method: "PUT",
      body: JSON.stringify({ enabled }),
    });
    await load();
    syncSelected(theme.manifest);
  });
}

function makeDefault(theme: InstalledTheme, fromDrawer = false) {
  return run(async () => {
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
      <p v-if="error && !open" role="alert" class="error-box">{{ error }}</p>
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
                >{{ t("themes.default") }}</span
              >
              <span
                v-else-if="theme.enabled"
                class="text-xs font-normal text-primary/80"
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
          <div class="mt-auto flex items-center gap-2 pt-1">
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
                :separator="theme.enabled || (!theme.active && theme.compatible)"
                :disabled="busy || !theme.canUninstall"
                @select="
                  run(async () => {
                    await api(versionPath(theme.manifest), {
                      method: 'DELETE',
                    });
                    if (
                      selected?.manifest.id === theme.manifest.id &&
                      selected?.manifest.version === theme.manifest.version
                    ) {
                      open = false;
                      selected = null;
                    }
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
    </div>
    <Sheet
      :open="open"
      @update:open="
        (value) => {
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
              ? `${themeMeta(selected.manifest).name} · ${selected.manifest.version}`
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
              :disabled="busy"
              @click="run(save)"
            >
              {{ t("themes.saveConfig") }}</Button
            ><Button
              type="button"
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
