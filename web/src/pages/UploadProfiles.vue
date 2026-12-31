<script setup lang="ts">
import { t, locale } from "@/lib/i18n";
import { computed, ref } from "vue";
import { useQuery } from "@tanstack/vue-query";
import { Plus } from "lucide-vue-next";
import { Button } from "@/components/ui/button";
import ActionMenu from "@/components/ActionMenu.vue";
import ActionMenuItem from "@/components/ActionMenuItem.vue";
import { Input } from "@/components/ui/input";
import ConfigurationSheet from "@/components/ConfigurationSheet.vue";
import { useConfigurationEditor } from "@/lib/configuration-editor";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  callApi,
  copy,
  errorText,
  errorValue,
  notify,
  queryClient,
} from "@/lib/api";
import { createPluginDraft } from "@/lib/plugin-draft";
import PluginConfigurationEditor from "@/components/PluginConfigurationEditor.vue";
import PipelinePicker from "@/components/PipelinePicker.vue";
import {
  localizePackage,
  type PackageView,
  type ProfileEditor as ProfileView,
} from "../../../shared/config";
import {
  normalizePublicPrefix,
  validatePublicPrefix,
} from "../../../shared/web-routes";
import { publicPrefixMessage } from "@/lib/utils";
import { listUploadProfiles } from "@/lib/library-api";
const formats = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/svg+xml",
  "image/gif",
  "image/avif",
  "image/tiff",
];
const profiles = useQuery({
  queryKey: ["profiles"],
  queryFn: ({ signal }) => listUploadProfiles(signal),
});
const defaults = useQuery({
  queryKey: ["upload-defaults"],
  queryFn: ({ signal }) => callApi("getUploadDefaults", { signal }),
});
const savingDefault = ref(false);
async function setSiteDefault(profileId: string | null) {
  savingDefault.value = true;
  try {
    await callApi("setSiteUploadDefault", { body: { profileId } });
    await queryClient.invalidateQueries({ queryKey: ["upload-defaults"] });
    await refresh();
  } catch (e) {
    notify(errorValue(e));
  } finally {
    savingDefault.value = false;
  }
}
const groups = useQuery({
  queryKey: ["groups"],
  queryFn: ({ signal }) => callApi("listStorageGroups", { signal }),
});
const plugins = useQuery({
  queryKey: ["plugins"],
  queryFn: ({ signal }) => callApi("listPlugins", { signal }),
  select: computed(() => {
    const language = locale.value;
    return (items: PackageView[]) =>
      items
        .filter((item) => item.status === "loaded")
        .map((item) => localizePackage(item, language));
  }),
});
const busy = ref(false),
  error = ref(""),
  deleting = ref("");

async function refresh() {
  await Promise.all(
    [
      "sources",
      "groups",
      "profiles",
      "pipelines",
      "plugins",
      "upload-defaults",
    ].map((key) => queryClient.invalidateQueries({ queryKey: [key] })),
  );
}
const rows = computed(() => profiles.data.value);
const loading = computed(() => profiles.isPending.value);
const loadError = computed(
  () => profiles.error.value ?? groups.error.value ?? plugins.error.value,
);

const prefixTouched = ref(false);
const prefixError = computed(() => {
  if (!prefixTouched.value || !profile.value) return "";
  return publicPrefixMessage(
    validatePublicPrefix(normalizePublicPrefix(profile.value.publicPrefix)),
  );
});
function blurPrefix() {
  if (!profile.value) return;
  profile.value.publicPrefix = normalizePublicPrefix(
    profile.value.publicPrefix,
  );
  prefixTouched.value = Boolean(profile.value.publicPrefix);
}
const uploadLimitMiB = computed({
  get: () =>
    profile.value?.maxUploadBytes == null
      ? ""
      : profile.value.maxUploadBytes / 1024 ** 2,
  set: (value: string | number) => {
    if (profile.value)
      profile.value.maxUploadBytes =
        value === "" ? null : Math.round(Number(value) * 1024 ** 2);
  },
});

async function defaultPathPlugin(signal: AbortSignal) {
  const id = (defaults.data.value ?? (await defaults.refetch()).data)
    ?.siteDefaultProfileId;
  if (!id) return;
  // A missing or unreadable default should still allow manual selection.
  const site = await callApi("getUploadProfile", {
    params: { id },
    signal,
  }).catch(() => undefined);
  if (!site?.enabled || !site.path.ready) return;
  const available = plugins.data.value ?? (await plugins.refetch()).data;
  return available?.find(
    (p) =>
      p.kind === "path" &&
      p.id === site.path.pluginId &&
      p.version === site.path.version,
  );
}

const {
  draft: profile,
  editor,
  edit,
} = useConfigurationEditor<ProfileView>({
  async load(id, signal) {
    prefixTouched.value = false;
    if (id) return callApi("getUploadProfile", { params: { id }, signal });
    const pathPlugin = await defaultPathPlugin(signal);
    return {
      id: "",
      name: "",
      publicPrefix: "/i/",
      path: pathPlugin
        ? createPluginDraft(pathPlugin)
        : { pluginId: "", version: "", config: {} },
      storageGroupId: "",
      enabled: true,
      allowGuestUpload: false,
      configVersion: 0,
      maxUploadBytes: null,
      allowedMimeTypes: [...formats],
      uploadPipelineId: null,
      postSavePipelineId: null,
    };
  },
  validate(p) {
    p.publicPrefix = normalizePublicPrefix(p.publicPrefix);
    prefixTouched.value = true;
    return !validatePublicPrefix(p.publicPrefix);
  },
  async save(p) {
    const saved = p.id
      ? await callApi("updateUploadProfile", {
          params: { id: p.id },
          body: { ...p, expectedVersion: p.configVersion },
        })
      : await callApi("createUploadProfile", { body: p });
    if (!saved.path.ready)
      return {
        draft: saved,
        warning: t("ui.savedButSomePluginsFailedToInitialize"),
      };
  },
  refresh,
});
async function remove() {
  busy.value = true;
  error.value = "";
  try {
    await callApi("deleteUploadProfile", { params: { id: deleting.value } });
    deleting.value = "";
    await refresh();
    notify({ key: "ui.deleted" });
  } catch (e) {
    error.value = errorText(e);
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <section>
    <header class="page-header">
      <h1 class="page-heading">{{ t("ui.uploadProfiles") }}</h1>
      <Button @click="edit()"><Plus />{{ t("ui.create") }}</Button>
    </header>
    <div v-if="loading" role="status" class="subtle">{{ t("ui.loading") }}</div>
    <div
      v-else-if="loadError"
      role="alert"
      class="error-box flex flex-wrap items-center justify-between gap-3"
    >
      <span>{{ errorText(loadError) }}</span>
      <Button variant="outline" size="sm" @click="refresh">{{
        t("ui.retry")
      }}</Button>
    </div>
    <div v-else-if="!rows?.length" class="py-16 text-center subtle">
      {{ t("configuration.empty") }}
    </div>
    <div v-else class="record-list">
      <article
        v-for="item in rows"
        :key="item.id"
        class="flex flex-col gap-2 py-3 sm:flex-row sm:items-start sm:justify-between sm:gap-8"
      >
        <div class="min-w-0 flex-1">
          <h2
            class="flex flex-wrap items-center gap-2 break-words font-semibold"
          >
            <span>{{ item.name }}</span>
            <span
              v-if="defaults.data.value?.siteDefaultProfileId === item.id"
              class="rounded-md bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary"
              >{{ t("profiles.siteDefault") }}</span
            >
          </h2>

          <p class="mt-1 break-words text-sm text-muted-foreground">
            {{ item.publicPrefix }}
            <span v-if="!item.enabled">· {{ t("ui.disabled") }}</span>
          </p>
        </div>
        <div class="flex shrink-0 items-center gap-2 sm:justify-end">
          <Button size="sm" variant="outline" @click="edit(item.id)">{{
            t("ui.edit")
          }}</Button>
          <ActionMenu :label="t('ui.moreActions', { name: item.name })">
            <ActionMenuItem
              :disabled="
                savingDefault ||
                (!item.available &&
                  defaults.data.value?.siteDefaultProfileId !== item.id)
              "
              :description="
                !item.available &&
                defaults.data.value?.siteDefaultProfileId !== item.id
                  ? t('ui.unavailable')
                  : undefined
              "
              @select="
                setSiteDefault(
                  defaults.data.value?.siteDefaultProfileId === item.id
                    ? null
                    : item.id,
                )
              "
              >{{
                defaults.data.value?.siteDefaultProfileId === item.id
                  ? t("profiles.clearSite")
                  : t("profiles.makeSite")
              }}</ActionMenuItem
            >
            <ActionMenuItem @select="copy(item.id)">{{
              t("ui.copyId")
            }}</ActionMenuItem>
            <ActionMenuItem
              destructive
              separator
              @select="
                deleting = item.id;
                error = '';
              "
              >{{ t("ui.delete") }}</ActionMenuItem
            >
          </ActionMenu>
        </div>
      </article>
    </div>
    <p
      v-if="error && !editor.open && !deleting"
      role="alert"
      class="error-box mt-4"
    >
      {{ error }}
    </p>

    <ConfigurationSheet
      :editor="editor"
      kind="profiles"
      :name="rows?.find((item) => item.id === editor.target)?.name"
      :ready="!!profile"
    >
      <template v-if="profile"
        ><label class="field"
          >{{ t("ui.profileName")
          }}<Input v-model="profile.name" required maxlength="100" /></label
        ><label class="field"
          >{{ t("ui.publicPrefix")
          }}<Input
            v-model="profile.publicPrefix"
            :aria-invalid="!!prefixError"
            aria-describedby="profile-public-prefix-hint"
            required
            @blur="blurPrefix"
          /><span id="profile-public-prefix-hint" class="subtle">{{
            t("ui.publicPrefixHint")
          }}</span
          ><span v-if="prefixError" class="text-sm text-destructive">{{
            prefixError
          }}</span></label
        >
        <div class="space-y-3">
          <h3 class="text-sm font-medium">{{ t("ui.pathStrategy") }}</h3>
          <PluginConfigurationEditor
            :errors="editor.fieldErrors"
            v-model="profile.path"
            :plugins="plugins.data.value ?? []"
            kind="path"
            :label="t('ui.pathPlugin')"
          />
        </div>
        <label class="field"
          >{{ t("ui.storageGroup")
          }}<select
            :aria-label="t('ui.storageGroup')"
            v-model="profile.storageGroupId"
            class="native-select"
            required
          >
            <option value="" disabled>
              {{ t("ui.selectAStorageGroup") }}
            </option>
            <option v-for="g in groups.data.value" :key="g.id" :value="g.id">
              {{ g.name }}
            </option>
          </select></label
        ><label class="field"
          >{{ t("ui.uploadLimitMiB")
          }}<Input
            v-model="uploadLimitMiB"
            type="number"
            :min="1 / 1024 ** 2"
            step="any"
            :placeholder="t('ui.inheritGlobalLimit')"
          /><span class="subtle">{{ t("ui.uploadLimitHint") }}</span></label
        >
        <fieldset class="space-y-2">
          <legend class="mb-2 text-sm">
            {{ t("ui.allowedFormats") }}
          </legend>
          <label
            v-for="mime in formats"
            :key="mime"
            class="mr-4 inline-flex gap-2 text-sm"
            ><input
              v-model="profile.allowedMimeTypes"
              type="checkbox"
              :value="mime"
            />{{ mime.replace("image/", "") }}</label
          >
        </fieldset>
        <label class="flex items-center gap-2 text-sm"
          ><input v-model="profile.allowGuestUpload" type="checkbox" />{{
            t("users.allowGuestUpload")
          }}</label
        >
        <label class="flex items-center gap-2 text-sm"
          ><input v-model="profile.enabled" type="checkbox" />{{
            t("ui.enableProfile")
          }}</label
        >
        <PipelinePicker v-model="profile.uploadPipelineId" kind="upload" />
        <PipelinePicker v-model="profile.postSavePipelineId" kind="post_save" />
      </template>
    </ConfigurationSheet>
    <Dialog
      :open="!!deleting"
      @update:open="
        (value) => {
          if (!value && !busy) {
            deleting = '';
            error = '';
          }
        }
      "
      ><DialogContent :busy="busy"
        ><DialogTitle>{{
          t("ui.deleteConfiguration", {
            name: rows?.find((item) => item.id === deleting)?.name ?? deleting,
          })
        }}</DialogTitle
        ><DialogDescription>{{
          t("ui.existingImagesAreKeptPendingActionsMay")
        }}</DialogDescription>
        <p v-if="error" role="alert" class="error-box">{{ error }}</p>
        <div class="flex justify-end gap-2">
          <Button
            variant="outline"
            :disabled="busy"
            @click="
              deleting = '';
              error = '';
            "
            >{{ t("ui.cancel") }}</Button
          ><Button variant="destructive" :loading="busy" @click="remove">{{
            busy ? t("ui.deletingNow") : t("ui.confirmDelete")
          }}</Button>
        </div></DialogContent
      ></Dialog
    >
  </section>
</template>
