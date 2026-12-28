<script setup lang="ts">
import { useDraftGuard } from "@/lib/draft-guard";
import DiscardChangesDialog from "@/components/DiscardChangesDialog.vue";
import {
  Sheet,
  SheetContent,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet";
import { t } from "@/lib/i18n";
import { computed, onUnmounted, ref, watch } from "vue";
import { useQuery } from "@tanstack/vue-query";
import { KeyRound, Plus, Copy } from "lucide-vue-next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  TOKEN_SCOPES,
  type TokenScope,
  type TokenView,
  type UploadProfileView,
  type UploadDefaults,
} from "../../../shared/api";
import { api, errorText, copy, queryClient } from "@/lib/api";
import { date } from "@/lib/utils";
const tokens = useQuery({
  queryKey: ["tokens"],
  queryFn: ({ signal }) => api<TokenView[]>("/api/tokens", { signal }),
});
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
const defaultProfile = ref(""),
  savingDefault = ref(false),
  defaultError = ref(""),
  defaultSaved = ref(false);
watch(
  defaults.data,
  (value) => {
    defaultProfile.value = value?.userDefaultProfileId ?? "";
  },
  { immediate: true },
);
watch(defaultProfile, () => {
  defaultSaved.value = false;
});
const missingDefault = computed(
  () =>
    defaultProfile.value &&
    profiles.data.value &&
    !profiles.data.value.some((p) => p.id === defaultProfile.value),
);
const defaultChanged = computed(
  () =>
    defaultProfile.value !== (defaults.data.value?.userDefaultProfileId ?? ""),
);
async function saveDefault() {
  if (!defaultChanged.value || savingDefault.value) return;
  savingDefault.value = true;
  defaultError.value = "";
  defaultSaved.value = false;
  try {
    const value = await api<UploadDefaults>("/api/auth/upload-default", {
      method: "PUT",
      body: JSON.stringify({ profileId: defaultProfile.value || null }),
    });
    queryClient.setQueryData(["upload-defaults"], value);
    await queryClient.invalidateQueries({ queryKey: ["upload-defaults"] });
    defaultSaved.value = true;
  } catch (e) {
    defaultError.value = errorText(e);
  } finally {
    savingDefault.value = false;
  }
}
const duration = ref("90"),
  customExpiry = ref(""),
  scopes = ref<TokenScope[]>(["files:upload"]),
  canUpload = computed(() => scopes.value.includes("files:upload")),
  profileScope = ref("all"),
  restrictProfiles = computed(
    () => canUpload.value && profileScope.value === "selected",
  ),
  profileIds = ref<string[]>([]);
const name = ref(""),
  secret = ref(""),
  error = ref(""),
  busy = ref(false),
  revokeId = ref("");
const revokeName = computed(() => {
  const token = tokens.data.value?.find((item) => item.id === revokeId.value);
  return token ? token.name + " · ••••" + token.hint : revokeId.value;
});
onUnmounted(() => (secret.value = ""));
const open = ref(false);
const guard = useDraftGuard(
  open,
  busy,
  () => [
    name.value,
    duration.value,
    customExpiry.value,
    scopes.value,
    profileScope.value,
    profileIds.value,
  ],
  () => {
    error.value = "";
  },
);
function startCreate() {
  name.value = "";
  duration.value = "90";
  customExpiry.value = "";
  scopes.value = ["files:upload"];
  profileScope.value = "all";
  profileIds.value = [];
  error.value = "";
  guard.markClean();
  open.value = true;
}
async function create() {
  if (busy.value || !scopes.value.length) return;
  busy.value = true;
  error.value = "";
  try {
    const expiresAt =
      duration.value === "never"
        ? null
        : duration.value === "custom"
          ? new Date(customExpiry.value).getTime()
          : Date.now() + Number(duration.value) * 86400000;
    if (
      expiresAt !== null &&
      (!Number.isSafeInteger(expiresAt) || expiresAt <= Date.now())
    ) {
      error.value = t("tokens.futureExpiry");
      return;
    }
    if (restrictProfiles.value && !profileIds.value.length) {
      error.value = t("tokens.selectProfiles");
      return;
    }
    const value = await api<{ token: string }>("/api/tokens", {
      method: "POST",
      body: JSON.stringify({
        name: name.value,
        expiresAt,
        scopes: scopes.value,
        profileIds: restrictProfiles.value ? profileIds.value : null,
      }),
    });
    open.value = false;
    secret.value = value.token;
    await tokens.refetch();
  } catch (e) {
    error.value = errorText(e);
  } finally {
    busy.value = false;
  }
}
async function revoke() {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  try {
    await api("/api/tokens/" + revokeId.value, { method: "DELETE" });
    revokeId.value = "";
    await tokens.refetch();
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
      <h1 class="page-heading">{{ t("ui.apiTokens") }}</h1>
      <Button :aria-label="t('ui.createToken')" @click="startCreate"
        ><Plus />{{ t("ui.create") }}</Button
      >
    </header>
    <form class="mb-6 space-y-2 border-b pb-6" @submit.prevent="saveDefault">
      <div class="flex items-end gap-2">
        <label class="field min-w-0 flex-1"
          >{{ t("profiles.defaultLabel") }}
          <select
            v-model="defaultProfile"
            class="native-select"
            :disabled="
              defaults.isPending.value ||
              profiles.isPending.value ||
              !!defaults.error.value ||
              !!profiles.error.value ||
              savingDefault
            "
          >
            <option value="">{{ t("profiles.followSite") }}</option>
            <option v-if="missingDefault" :value="defaultProfile" disabled>
              {{ t("tokens.unavailableProfile") }}
            </option>
            <option
              v-for="p in profiles.data.value"
              :key="p.id"
              :value="p.id"
              :disabled="!p.enabled"
            >
              {{ p.name }}{{ p.enabled ? "" : " · " + t("users.disabled") }}
            </option>
          </select>
        </label>
        <Button
          type="submit"
          :loading="savingDefault"
          :disabled="
            !defaultChanged ||
            savingDefault ||
            defaults.isPending.value ||
            profiles.isPending.value ||
            !!defaults.error.value ||
            !!profiles.error.value
          "
          >{{ savingDefault ? t("ui.saving") : t("ui.save") }}</Button
        >
      </div>
      <p class="subtle">{{ t("profiles.defaultHint") }}</p>
      <p
        v-if="defaultError || defaults.error.value || profiles.error.value"
        role="alert"
        class="error-box"
      >
        {{
          defaultError ||
          errorText(defaults.error.value || profiles.error.value)
        }}
      </p>
      <p v-else-if="defaultSaved" role="status" class="subtle">
        {{ t("ui.saved") }}
      </p>
    </form>
    <Sheet :open="open" @update:open="!$event && guard.close()">
      <SheetContent
        :busy="busy"
        class="flex w-full flex-col overflow-hidden p-0 sm:max-w-2xl"
      >
        <div class="shrink-0 px-6 pt-6 pr-12">
          <SheetTitle>{{ t("ui.createToken") }}</SheetTitle>
          <SheetDescription class="sr-only">{{
            t("tokens.description")
          }}</SheetDescription>
        </div>
        <form class="flex min-h-0 flex-1 flex-col" @submit.prevent="create">
          <div class="editor-body">
            <fieldset class="min-w-0 space-y-5" :disabled="busy">
              <div class="grid gap-4 sm:grid-cols-2">
                <label class="field min-w-0"
                  >{{ t("ui.tokenName")
                  }}<Input
                    v-model="name"
                    required
                    maxlength="100"
                    :placeholder="t('ui.eGBlogUploader')"
                /></label>
                <label class="field"
                  >{{ t("tokens.validFor") }}
                  <select v-model="duration" class="native-select">
                    <option
                      v-for="days in [7, 30, 90, 365]"
                      :key="days"
                      :value="String(days)"
                    >
                      {{ t("tokens.days", { count: days }) }}
                    </option>
                    <option value="never">
                      {{ t("tokens.neverExpires") }}
                    </option>
                    <option value="custom">{{ t("tokens.custom") }}</option>
                  </select>
                </label>
                <label v-if="duration === 'custom'" class="field"
                  >{{ t("tokens.expiryDate")
                  }}<Input
                    v-model="customExpiry"
                    type="datetime-local"
                    required
                /></label>
              </div>
              <fieldset>
                <legend class="mb-2 text-sm font-medium">
                  {{ t("tokens.scopes") }}
                </legend>
                <div class="grid gap-3 sm:grid-cols-2">
                  <label
                    v-for="scope in TOKEN_SCOPES"
                    :key="scope"
                    class="flex cursor-pointer items-start gap-2 text-sm"
                  >
                    <input
                      v-model="scopes"
                      type="checkbox"
                      class="mt-1"
                      :value="scope"
                    />
                    <span>
                      <span class="font-medium">{{
                        t(`tokens.${scope}`)
                      }}</span>
                      <span class="block text-xs text-muted-foreground">{{
                        t(`tokens.${scope}.hint`)
                      }}</span>
                    </span>
                  </label>
                </div>
              </fieldset>
              <label v-if="canUpload" class="field"
                >{{ t("tokens.profileScope") }}
                <select v-model="profileScope" class="native-select">
                  <option value="all">{{ t("tokens.allProfiles") }}</option>
                  <option value="selected">
                    {{ t("tokens.selectedProfiles") }}
                  </option>
                </select>
              </label>
              <fieldset v-if="restrictProfiles" class="space-y-2">
                <legend class="mb-2 text-sm">
                  {{ t("tokens.allowedProfiles") }}
                </legend>
                <p v-if="profiles.isPending.value" role="status" class="subtle">
                  {{ t("ui.loading") }}
                </p>
                <div
                  v-else-if="profiles.error.value"
                  role="alert"
                  class="error-box flex flex-wrap items-center justify-between gap-3"
                >
                  <span>{{ errorText(profiles.error.value) }}</span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    @click="profiles.refetch()"
                    >{{ t("ui.retry") }}</Button
                  >
                </div>
                <p v-else-if="!profiles.data.value?.length" class="subtle">
                  {{ t("configuration.empty") }}
                </p>
                <label
                  v-for="profile in profiles.data.value"
                  :key="profile.id"
                  class="flex items-center gap-2 text-sm"
                >
                  <input
                    v-model="profileIds"
                    type="checkbox"
                    :value="profile.id"
                  />{{ profile.name }}
                </label>
              </fieldset>
            </fieldset>
            <p v-if="error" role="alert" class="error-box">{{ error }}</p>
          </div>
          <div class="editor-footer">
            <Button
              type="button"
              variant="outline"
              :disabled="busy"
              @click="guard.close"
              >{{ t("ui.cancel") }}</Button
            >
            <Button
              type="submit"
              :loading="busy"
              :disabled="busy || !scopes.length"
              >{{ busy ? t("ui.creating") : t("ui.createToken") }}</Button
            >
          </div>
        </form>
      </SheetContent>
    </Sheet>
    <DiscardChangesDialog :leave="guard.leave" />
    <p v-if="tokens.isPending.value" role="status" class="subtle">
      {{ t("ui.loading") }}
    </p>
    <div
      v-else-if="tokens.error.value"
      role="alert"
      class="error-box flex flex-wrap items-center justify-between gap-3"
    >
      <span>{{ errorText(tokens.error.value) }}</span>
      <Button variant="outline" size="sm" @click="tokens.refetch()">{{
        t("ui.retry")
      }}</Button>
    </div>
    <div v-else-if="!tokens.data.value?.length" class="py-16 text-center">
      <KeyRound class="mx-auto mb-4 text-muted-foreground" :size="28" />
      <p>{{ t("ui.noTokensYet") }}</p>
      <p class="mt-2 subtle">{{ t("tokens.emptyHint") }}</p>
    </div>
    <div v-else class="record-list">
      <div
        v-for="token in tokens.data.value"
        :key="token.id"
        class="flex flex-wrap items-center justify-between gap-2 py-3"
      >
        <div class="min-w-0 [overflow-wrap:anywhere]">
          <p class="break-words font-semibold">{{ token.name }}</p>
          <p class="mt-1 text-xs text-muted-foreground">
            ••••{{ token.hint }} ·
            {{
              token.expiresAt === null
                ? t("tokens.neverExpires")
                : t("tokens.expires", { date: date(token.expiresAt) })
            }}
          </p>
          <div class="mt-2 flex flex-wrap gap-1">
            <span
              v-for="scope in token.scopes"
              :key="scope"
              class="rounded bg-muted px-2 py-0.5 text-xs"
              >{{ t(`tokens.${scope}`) }}</span
            >
          </div>
          <p
            v-if="token.scopes.includes('files:upload')"
            class="mt-1 text-xs text-muted-foreground"
          >
            {{
              token.profileIds === null
                ? t("tokens.allProfiles")
                : token.profileIds
                    .map(
                      (id) =>
                        profiles.data.value?.find((p) => p.id === id)?.name ??
                        t("tokens.unavailableProfile"),
                    )
                    .join(", ")
            }}
          </p>
        </div>
        <span v-if="token.revokedAt" class="subtle">{{ t("ui.revoked") }}</span
        ><span
          v-else-if="token.expiresAt !== null && token.expiresAt <= Date.now()"
          class="subtle"
          >{{ t("ui.expired") }}</span
        ><Button
          v-else
          variant="outline"
          size="sm"
          @click="
            revokeId = token.id;
            error = '';
          "
          >{{ t("ui.revoke") }}</Button
        >
      </div>
    </div>
    <Dialog
      :open="!!secret"
      @update:open="
        (value) => {
          if (!value) secret = '';
        }
      "
      ><DialogContent
        ><DialogTitle>{{ t("ui.tokenCreated") }}</DialogTitle
        ><DialogDescription>{{
          t("ui.copyThisTokenNowItIsShown")
        }}</DialogDescription
        ><Input
          :model-value="secret"
          readonly
          :aria-label="t('ui.newToken')"
        /><Button @click="copy(secret)"
          ><Copy />{{ t("ui.copyToken") }}</Button
        ></DialogContent
      ></Dialog
    >
    <Dialog
      :open="!!revokeId"
      @update:open="
        (value) => {
          if (!value && !busy) {
            revokeId = '';
            error = '';
          }
        }
      "
      ><DialogContent :busy="busy"
        ><DialogTitle>{{
          t("ui.revokeToken", { name: revokeName })
        }}</DialogTitle
        ><DialogDescription>{{ t("tokens.revokeHint") }}</DialogDescription>
        <p v-if="error" role="alert" class="error-box">{{ error }}</p>
        <div class="flex justify-end gap-2">
          <Button
            variant="outline"
            :disabled="busy"
            @click="
              revokeId = '';
              error = '';
            "
            >{{ t("ui.cancel") }}</Button
          ><Button variant="destructive" :loading="busy" @click="revoke">{{
            busy ? t("ui.revoking") : t("ui.revokeToken2")
          }}</Button>
        </div></DialogContent
      ></Dialog
    >
  </section>
</template>
