<script setup lang="ts">
import { mimeLabels } from "../../../shared/upload-messages";
import { isSiteAdmin } from "../../../shared/roles";

import { t } from "@/lib/i18n";
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { useQuery } from "@tanstack/vue-query";
import { Button } from "@/components/ui/button";
import type { UploadProfileView, UploadDefaults } from "../../../shared/api";
import { session, api, errorMessage, errorText, notify } from "@/lib/api";
import { size } from "@/lib/utils";
import {
  getUploadQueue,
  uploadLinks,
  uploadActions,
  enqueue,
  enqueueUrls,
} from "@/lib/uploads";
import OrganizationPicker from "./OrganizationPicker.vue";
import CopySettings from "../../../themes/default/src/CopySettings.vue";
import UploadOptions from "../../../themes/default/src/UploadOptions.vue";
import UploadTarget from "../../../themes/default/src/UploadTarget.vue";
import UploadQueue from "../../../themes/default/src/UploadQueue.vue";
import {
  copyFormats,
  copyPreferences,
  type CopyFormat,
} from "@/lib/link-formats";
const props = withDefaults(
  defineProps<{ active?: boolean; collectionId?: string }>(),
  {
    active: true,
  },
);
const queueView = computed(() => getUploadQueue());
const target = ref<InstanceType<typeof UploadTarget>>();
const queue = ref<InstanceType<typeof UploadQueue>>();
const open = computed(() => props.active);
const tagPicker = ref<InstanceType<typeof OrganizationPicker>>(),
  collectionPicker = ref<InstanceType<typeof OrganizationPicker>>();
const tagIds = ref<string[]>([]),
  collectionIds = ref<string[]>([]);
watch(
  () => [props.collectionId, props.active],
  () => {
    if (props.active) {
      tagIds.value = [];
      collectionIds.value = props.collectionId ? [props.collectionId] : [];
    }
  },
  { immediate: true },
);
const profiles = useQuery({
  queryKey: computed(() => ["profiles", session.value?.user.id ?? "guest"]),
  queryFn: ({ signal }) =>
    api<UploadProfileView[]>("/api/upload-profiles", { signal }),
  enabled: open,
});
const defaults = useQuery({
  queryKey: computed(() => [
    "upload-defaults",
    session.value?.user.id ?? "guest",
  ]),
  queryFn: ({ signal }) =>
    api<UploadDefaults>("/api/upload-defaults", { signal }),
  enabled: open,
});
const preferenceKey = computed(
  () => "uploadProfile:" + (session.value?.user.id ?? "guest"),
);
const remembered = ref(""),
  selected = ref("");
watch(
  preferenceKey,
  (key) => {
    try {
      remembered.value = localStorage.getItem(key) ?? "";
    } catch {
      remembered.value = "";
    }
    selected.value = "";
  },
  { immediate: true },
);
watch(
  [profiles.data, defaults.data, remembered],
  ([values, preferred]) => {
    if (
      values &&
      !profiles.isError.value &&
      remembered.value &&
      !values.some((p) => p.id === remembered.value && p.available)
    ) {
      try {
        localStorage.removeItem(preferenceKey.value);
      } catch {}
      remembered.value = "";
    }
    selected.value = remembered.value || preferred?.defaultProfileId || "";
  },
  { immediate: true },
);
function rememberSelection() {
  remembered.value = selected.value;
  try {
    localStorage.setItem(preferenceKey.value, selected.value);
  } catch {}
}
const profile = computed(() =>
  profiles.data.value?.find((p) => p.id === selected.value && p.available),
);
function add(files: File[]) {
  if (!profile.value) {
    notify({ key: "ui.selectAnAvailableUploadProfile" });
    return;
  }
  enqueue(
    files,
    profile.value,
    undefined,
    session.value
      ? { tagIds: tagIds.value, collectionIds: collectionIds.value }
      : undefined,
  );
}
const hint = computed(() => {
  const p = profile.value;
  if (!p) return;
  return (
    t("uploads.limit", { size: size(p.maxUploadBytes) }) +
    " · " +
    p.allowedMimeTypes
      .map((type) => mimeLabels[type] ?? type.replace("image/", ""))
      .join(" · ")
  );
});
const available = computed(() => profiles.data.value?.some((p) => p.available));
function setCopyPreferences(format: string, auto: boolean) {
  copyPreferences.format = format as CopyFormat;
  copyPreferences.auto = auto;
}
function paste(event: ClipboardEvent) {
  if (!open.value || !event.clipboardData) return;
  if (event.clipboardData.files.length) {
    event.preventDefault();
    add(Array.from(event.clipboardData.files));
    return;
  }
  if (
    (event.target as HTMLElement)?.closest("input, textarea, [contenteditable]")
  )
    return;
  const text = event.clipboardData.getData("text/plain").trim();
  if (!text) return;
  const urls = text.split(/\s+/);
  if (
    !urls.every((value) => {
      try {
        return ["http:", "https:"].includes(new URL(value).protocol);
      } catch {
        return false;
      }
    })
  )
    return;
  event.preventDefault();
  if (!profile.value) {
    notify({ key: "ui.selectAnAvailableUploadProfile" });
    return;
  }
  enqueueUrls(
    urls,
    profile.value,
    session.value
      ? { tagIds: tagIds.value, collectionIds: collectionIds.value }
      : undefined,
  );
}
onMounted(() => window.addEventListener("paste", paste));
onUnmounted(() => window.removeEventListener("paste", paste));
</script>
<template>
  <div class="space-y-4">
    <p v-if="profiles.isPending.value" role="status" class="subtle">
      {{ t("ui.loading") }}
    </p>
    <div
      v-else-if="profiles.error.value"
      role="alert"
      class="error-box flex flex-wrap items-center justify-between gap-3"
    >
      <span>{{ errorText(profiles.error.value) }}</span>
      <Button variant="outline" size="sm" @click="profiles.refetch()">{{
        t("ui.retry")
      }}</Button>
    </div>
    <div
      v-else-if="defaults.error.value"
      class="error-box flex flex-wrap items-center justify-between gap-2"
      role="alert"
    >
      <span>{{
        available ? t("uploads.defaultsError") : errorText(defaults.error.value)
      }}</span>
      <Button variant="outline" size="sm" @click="defaults.refetch()">{{
        t("ui.retry")
      }}</Button>
    </div>
    <template v-if="available">
      <UploadTarget
        ref="target"
        :items="queueView"
        :disabled="!profile"
        :t="t"
        :hint="hint"
        @add="add"
        @show="queue?.show()"
      >
        <CopySettings
          :format="copyPreferences.format"
          :formats="copyFormats"
          :auto="copyPreferences.auto"
          :t="t"
          @change="setCopyPreferences"
        />
      </UploadTarget>
      <UploadOptions
        :tags="tagPicker?.selectedItems ?? []"
        :collections="collectionPicker?.selectedItems ?? []"
        :signed-in="!!session"
        :t="t"
        @remove="
          (kind, id) => {
            if (kind === 'tags')
              tagIds = tagIds.filter((value) => value !== id);
            else collectionIds = collectionIds.filter((value) => value !== id);
          }
        "
      >
        <template #profile>
          <label class="upload-profile">
            <select
              v-model="selected"
              @change="rememberSelection"
              :aria-label="t('ui.uploadProfile')"
            >
              <option value="" disabled>{{ t("ui.selectAProfile") }}</option>
              <option
                v-for="p in profiles.data.value"
                :key="p.id"
                :value="p.id"
                :disabled="!p.available"
              >
                {{ p.name
                }}{{ p.available ? "" : ` · ${errorMessage(p.reasonCode)}` }}
              </option>
            </select>
          </label>
        </template>
        <template #tags
          ><OrganizationPicker
            ref="tagPicker"
            v-model="tagIds"
            kind="tags"
            compact
        /></template>
        <template #collections
          ><OrganizationPicker
            ref="collectionPicker"
            v-model="collectionIds"
            kind="collections"
            compact
        /></template>
      </UploadOptions>
    </template>
    <p
      v-if="
        !profiles.isPending.value &&
        !defaults.isPending.value &&
        !profiles.error.value &&
        !defaults.error.value &&
        !profile
      "
      class="error-box"
    >
      {{
        profiles.data.value?.some((p) => p.available)
          ? t("profiles.required")
          : !session
            ? t("users.guestUnavailable")
            : isSiteAdmin(session.user.role)
              ? t("ui.noAvailableProfilesCheckProfileAndPlugin")
              : t("users.noProfiles")
      }}
    </p>
    <UploadQueue
      @empty="target?.focus()"
      ref="queue"
      :items="queueView"
      :actions="uploadActions"
      :links="uploadLinks"
      :size="size"
      :t="t"
    />
  </div>
</template>
