<script setup lang="ts">
import { t, locale } from "@/lib/i18n";
import { computed, ref } from "vue";
import { useQuery } from "@tanstack/vue-query";
import { Plus } from "lucide-vue-next";
import { Button } from "@/components/ui/button";
import ActionMenu from "@/components/ActionMenu.vue";
import ActionMenuItem from "@/components/ActionMenuItem.vue";
import { Input } from "@/components/ui/input";
import {
  Sheet,
  SheetContent,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  api,
  copy,
  ApiError,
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
  type GroupView,
  type PackageView,
  type ProfileEditor as ProfileView,
} from "../../../shared/config";
import {
  normalizePublicPrefix,
  validatePublicPrefix,
} from "../../../shared/web-routes";
import { publicPrefixMessage } from "@/lib/utils";
import type { UploadProfileView, UploadDefaults } from "../../../shared/api";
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
  queryFn: ({ signal }) =>
    api<UploadProfileView[]>("/api/upload-profiles", { signal }),
});
const defaults = useQuery({
  queryKey: ["upload-defaults"],
  queryFn: ({ signal }) =>
    api<UploadDefaults>("/api/upload-defaults", { signal }),
});
const savingDefault = ref(false);
async function setSiteDefault(profileId: string | null) {
  savingDefault.value = true;
  try {
    await api("/api/site-upload-default", {
      method: "PUT",
      body: JSON.stringify({ profileId }),
    });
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
  queryFn: ({ signal }) => api<GroupView[]>("/api/storage-groups", { signal }),
});
const plugins = useQuery({
  queryKey: ["plugins"],
  queryFn: ({ signal }) => api<PackageView[]>("/api/plugins", { signal }),
  select: computed(() => {
    const language = locale.value;
    return (items: PackageView[]) =>
      items
        .filter((item) => item.status === "loaded")
        .map((item) => localizePackage(item, language));
  }),
});
const conflict = ref(false),
  open = ref(false),
  busy = ref(false),
  error = ref(""),
  deleting = ref("");
const fieldErrors = ref<Array<{ path: string; message: string }>>([]);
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
const profile = ref<ProfileView>();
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
async function edit(id?: string) {
  conflict.value = false;
  prefixTouched.value = false;
  error.value = "";
  fieldErrors.value = [];
  open.value = true;
  busy.value = true;
  try {
    if (id) {
      profile.value = await api<ProfileView>("/api/upload-profiles/" + id);
    } else {
      const available =
        plugins.data.value ?? (await plugins.refetch()).data ?? [];
      const randomPkg = available.find((p) => p.id === "builtin.random-path");
      profile.value = {
        id: "",
        name: "",
        publicPrefix: "/i/",
        path: randomPkg
          ? createPluginDraft(randomPkg)
          : {
              pluginId: "builtin.random-path",
              version: "1.0.0",
              config: { directoryDepth: 2 },
            },
        storageGroupId: "",
        enabled: true,
        allowGuestUpload: false,
        configVersion: 0,
        maxUploadBytes: null,
        allowedMimeTypes: [...formats],
        uploadPipelineId: null,
        postSavePipelineId: null,
      };
    }
  } catch (e) {
    error.value = errorText(e);
  } finally {
    busy.value = false;
  }
}
async function save() {
  if (busy.value || !profile.value) return;
  const p = profile.value;
  p.publicPrefix = normalizePublicPrefix(p.publicPrefix);
  prefixTouched.value = true;
  if (validatePublicPrefix(p.publicPrefix)) return;
  error.value = "";
  fieldErrors.value = [];
  busy.value = true;
  try {
    const saved = await api<ProfileView>(
      "/api/upload-profiles" + (p.id ? "/" + p.id : ""),
      {
        method: p.id ? "PUT" : "POST",
        body: JSON.stringify({ ...p, expectedVersion: p.configVersion }),
      },
    );
    profile.value = saved;
    if ([saved.path].some((s) => !s.ready)) {
      await refresh();
      error.value = t("ui.savedButSomePluginsFailedToInitialize");
      return;
    }
    await refresh();
    open.value = false;
    notify({ key: "ui.saved" });
  } catch (e) {
    error.value = errorText(e);
    if (e instanceof ApiError) {
      fieldErrors.value = e.fields;
      if (e.code === "CONFLICT") {
        conflict.value = true;
        error.value += t("ui.yourDraftIsPreservedReloadBeforeSaving");
      }
    }
  } finally {
    busy.value = false;
  }
}
async function remove() {
  busy.value = true;
  error.value = "";
  try {
    await api("/api/upload-profiles/" + deleting.value, { method: "DELETE" });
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
      <div class="min-w-0">
        <h1 class="page-heading">{{ t("ui.uploadProfiles") }}</h1>
        <p class="mt-2 subtle">
          {{ t("ui.setPathsStorageProcessingAndActions") }}
        </p>
      </div>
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
    <div v-else class="divide-y border-y">
      <article
        v-for="item in rows"
        :key="item.id"
        class="flex flex-col gap-2 py-3 sm:flex-row sm:items-start sm:justify-between sm:gap-8"
      >
        <div class="min-w-0 flex-1">
          <h2 class="flex flex-wrap items-center gap-2 break-words font-medium">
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
    <p v-if="error && !open && !deleting" role="alert" class="error-box mt-4">
      {{ error }}
    </p>

    <Sheet
      :open="open"
      @update:open="
        (value) => {
          if (!value && !busy) {
            open = false;
            error = '';
          }
        }
      "
      ><SheetContent
        :busy="busy"
        class="flex w-full flex-col overflow-hidden p-0 sm:max-w-2xl"
        ><div class="shrink-0 px-6 pt-6 pr-12">
          <SheetTitle>{{
            t(`configuration.${profile?.id ? "edit" : "create"}.profiles`)
          }}</SheetTitle
          ><SheetDescription>{{
            t("ui.changesApplyToFutureRequests")
          }}</SheetDescription>
        </div>
        <form class="flex min-h-0 flex-1 flex-col" @submit.prevent="save">
          <div class="editor-body">
            <template v-if="profile"
              ><label class="field"
                >{{ t("ui.profileName")
                }}<Input
                  v-model="profile.name"
                  required
                  maxlength="100" /></label
              ><label class="field"
                >{{ t("ui.publicPrefix")
                }}<Input
                  v-model="profile.publicPrefix"
                  :aria-invalid="!!prefixError"
                  aria-describedby="profile-public-prefix-hint"
                  required
                  @blur="blurPrefix" /><span
                  id="profile-public-prefix-hint"
                  class="subtle"
                  >{{ t("ui.publicPrefixHint") }}</span
                ><span v-if="prefixError" class="text-sm text-destructive">{{
                  prefixError
                }}</span></label
              >
              <div class="space-y-3">
                <h3 class="text-sm font-medium">{{ t("ui.pathStrategy") }}</h3>
                <PluginConfigurationEditor
                  :errors="fieldErrors"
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
                  <option
                    v-for="g in groups.data.value"
                    :key="g.id"
                    :value="g.id"
                  >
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
                /><span class="subtle">{{
                  t("ui.uploadLimitHint")
                }}</span></label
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
              <PipelinePicker
                v-model="profile.uploadPipelineId"
                kind="upload"
              />
              <PipelinePicker
                v-model="profile.postSavePipelineId"
                kind="post_save"
              />
            </template>
            <div v-if="error" role="alert" class="error-box">
              {{ error }}
              <Button
                v-if="conflict"
                type="button"
                variant="outline"
                size="sm"
                class="mt-3 block"
                :disabled="busy"
                @click="edit(profile?.id)"
                >{{ t("ui.reload") }}</Button
              >
            </div>
          </div>
          <div class="editor-footer">
            <Button
              type="button"
              variant="outline"
              :disabled="busy"
              @click="
                open = false;
                error = '';
              "
              >{{ t("ui.cancel") }}</Button
            >
            <Button type="submit" :loading="busy" :disabled="busy">{{
              busy ? t("ui.saving") : t("ui.save")
            }}</Button>
          </div>
        </form>
      </SheetContent></Sheet
    >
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
        ><DialogTitle>{{ t("ui.deleteConfiguration") }}</DialogTitle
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
