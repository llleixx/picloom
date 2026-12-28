<script setup lang="ts">
import { useDraftGuard } from "@/lib/draft-guard";
import DiscardChangesDialog from "@/components/DiscardChangesDialog.vue";
import { canManageUser } from "../../../shared/roles";
import { ref, reactive, computed } from "vue";
import { useQuery } from "@tanstack/vue-query";
import { Plus } from "lucide-vue-next";
import { api, errorText, queryClient, session, notify } from "@/lib/api";
import { t } from "@/lib/i18n";
import type { UserView, UploadProfileView } from "../../../shared/api";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import SearchField from "@/components/SearchField.vue";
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
const isOwner = computed(() => session.value?.user.role === "owner");
const canEdit = (user: UserView) =>
  canManageUser(session.value?.user.role, user.role);
const page = ref(1),
  search = ref(""),
  status = ref("");
const query = computed(() =>
  new URLSearchParams({
    limit: "30",
    offset: String((page.value - 1) * 30),
    q: search.value,
    status: status.value,
  }).toString(),
);
const users = useQuery({
  queryKey: computed(() => ["users", query.value]),
  queryFn: () =>
    api<{ items: UserView[]; total: number }>("/api/users?" + query.value),
});
const profiles = useQuery({
  queryKey: ["profiles"],
  queryFn: () => api<UploadProfileView[]>("/api/upload-profiles"),
});
const deleting = ref<UserView | null>(null);
const open = ref(false),
  busy = ref(false),
  resetting = ref(false),
  error = ref("");
const draft = reactive({
  maxSizeMiB: "" as string | number,
  dailyLimit: "" as string | number,
  id: "",
  username: "",
  password: "",
  role: "member" as "admin" | "member",
  status: "active" as "active" | "disabled",
  profileIds: [] as string[],
});
function snapshot() {
  return {
    ...draft,
    password: !!draft.password,
    profileIds: [...draft.profileIds].sort(),
  };
}
const guard = useDraftGuard(open, busy, snapshot, () => {
  error.value = "";
  draft.password = "";
});
function edit(user?: UserView) {
  Object.assign(draft, {
    maxSizeMiB:
      user?.maxUploadBytes == null ? "" : user.maxUploadBytes / 1048576,
    dailyLimit: user?.dailyUploadLimit ?? "",
    id: user?.id ?? "",
    username: user?.username ?? "",
    password: "",
    role: user?.role ?? "member",
    status: user?.status ?? "active",
    profileIds: [...(user?.profileIds ?? [])],
  });
  error.value = "";
  guard.markClean();
  open.value = true;
}
async function refresh() {
  await queryClient.invalidateQueries({ queryKey: ["users"] });
  await queryClient.invalidateQueries({ queryKey: ["profiles"] });
}
async function save() {
  busy.value = true;
  error.value = "";
  try {
    await api("/api/users" + (draft.id ? "/" + draft.id : ""), {
      method: draft.id ? "PUT" : "POST",
      body: JSON.stringify({
        maxUploadBytes:
          draft.maxSizeMiB === ""
            ? null
            : Math.round(Number(draft.maxSizeMiB) * 1048576),
        dailyUploadLimit:
          draft.dailyLimit === "" ? null : Number(draft.dailyLimit),
        username: draft.username,
        ...(!draft.id ? { password: draft.password } : {}),
        role: draft.role,
        status: draft.status,
        profileIds: draft.profileIds,
      }),
    });
    // Password reset and account details are separate operations.
    if (draft.id && draft.password) {
      guard.markClean({ ...snapshot(), password: false });
      notify({ key: "ui.saved" });
    } else {
      draft.password = "";
      open.value = false;
    }
    await refresh();
  } catch (e) {
    error.value = errorText(e);
  } finally {
    busy.value = false;
  }
}
async function remove() {
  if (!deleting.value) return;
  busy.value = true;
  error.value = "";
  try {
    await api(`/api/users/${deleting.value.id}`, { method: "DELETE" });
    deleting.value = null;
    if (page.value > 1 && users.data.value?.items.length === 1) page.value--;
    await Promise.all(
      ["users", "files", "file", "organization", "profiles"].map((key) =>
        queryClient.invalidateQueries({ queryKey: [key] }),
      ),
    );
    notify({ key: "ui.deleted" });
  } catch (e) {
    error.value = errorText(e);
  } finally {
    busy.value = false;
  }
}
async function resetPassword() {
  if (busy.value) return;
  busy.value = true;
  resetting.value = true;
  error.value = "";
  try {
    await api(`/api/users/${draft.id}/password`, {
      method: "POST",
      body: JSON.stringify({ password: draft.password }),
    });
    draft.password = "";
    if (guard.dirty.value) notify({ key: "ui.saved" });
    else open.value = false;
  } catch (e) {
    error.value = errorText(e);
  } finally {
    resetting.value = false;
    busy.value = false;
  }
}
</script>
<template>
  <section>
    <header class="page-header">
      <h1 class="page-heading">{{ t("users.title") }}</h1>
      <Button @click="edit()"><Plus />{{ t("ui.create") }}</Button>
    </header>
    <div class="mb-5 flex flex-wrap items-center gap-2">
      <SearchField
        v-model="search"
        :label="t('users.search')"
        @update:model-value="page = 1"
      />
      <select
        v-model="status"
        :aria-label="t('users.status')"
        class="native-select"
        @change="page = 1"
      >
        <option value="">{{ t("users.allStatuses") }}</option>
        <option value="active">{{ t("users.active") }}</option>
        <option value="disabled">{{ t("users.disabled") }}</option>
      </select>
    </div>
    <p v-if="users.isPending.value" role="status" class="subtle">
      {{ t("ui.loading") }}
    </p>
    <div
      v-else-if="users.error.value"
      role="alert"
      class="error-box flex flex-wrap items-center justify-between gap-3"
    >
      <span>{{ errorText(users.error.value) }}</span>
      <Button variant="outline" size="sm" @click="users.refetch()">{{
        t("ui.retry")
      }}</Button>
    </div>
    <div
      v-else-if="!users.data.value?.items.length"
      class="space-y-4 py-16 text-center"
    >
      <p class="subtle" role="status">{{ t("users.empty") }}</p>
      <Button
        v-if="status"
        variant="outline"
        @click="
          search = '';
          status = '';
          page = 1;
        "
        >{{ t("users.clearFilters") }}</Button
      >
    </div>
    <div v-else class="record-list">
      <article
        v-for="user in users.data.value.items"
        :key="user.id"
        class="flex items-start justify-between gap-4 py-3"
      >
        <div class="min-w-0">
          <h2 class="break-words font-semibold">{{ user.username }}</h2>
          <p class="mt-1 subtle">
            {{
              user.role === "owner"
                ? t("users.owner")
                : user.role === "admin"
                  ? t("ui.administrator")
                  : t("users.member")
            }}
            ·
            {{
              user.status === "active" ? t("users.active") : t("users.disabled")
            }}
          </p>
        </div>
        <div
          v-if="canEdit(user)"
          class="flex shrink-0 items-center gap-2 sm:justify-end"
        >
          <Button size="sm" variant="outline" @click="edit(user)">{{
            t("ui.edit")
          }}</Button>
          <ActionMenu :label="t('ui.moreActions', { name: user.username })">
            <ActionMenuItem
              destructive
              @select="
                deleting = user;
                error = '';
              "
              >{{ t("ui.delete") }}</ActionMenuItem
            >
          </ActionMenu>
        </div>
      </article>
    </div>
    <div
      v-if="(users.data.value?.total ?? 0) > 30"
      class="mt-5 flex items-center justify-end gap-3"
    >
      <Button
        variant="outline"
        size="sm"
        :disabled="page === 1"
        @click="page--"
        >{{ t("users.previous") }}</Button
      ><span class="text-xs text-muted-foreground tabular-nums"
        >{{ page }} /
        {{ Math.max(1, Math.ceil((users.data.value?.total ?? 0) / 30)) }}</span
      ><Button
        variant="outline"
        size="sm"
        :disabled="page * 30 >= (users.data.value?.total ?? 0)"
        @click="page++"
        >{{ t("users.next") }}</Button
      >
    </div>
    <Sheet
      :open="open"
      @update:open="
        (value) => {
          if (!value) guard.close();
        }
      "
      ><SheetContent
        :busy="busy"
        class="flex w-full flex-col overflow-hidden p-0 sm:max-w-sm"
        ><div class="shrink-0 px-6 pt-6 pr-12">
          <SheetTitle>{{
            draft.id ? t("users.edit") : t("users.create")
          }}</SheetTitle
          ><SheetDescription>{{ t("users.description") }}</SheetDescription>
        </div>
        <form class="flex min-h-0 flex-1 flex-col" @submit.prevent="save">
          <div class="editor-body">
            <p v-if="error" role="alert" class="error-box">{{ error }}</p>
            <fieldset :disabled="busy" class="space-y-5">
              <label class="field"
                >{{ t("ui.username")
                }}<Input
                  v-model="draft.username"
                  required
                  maxlength="64"
                  :disabled="!!draft.id"
                  autocomplete="off"
              /></label>
              <label v-if="!draft.id" class="field"
                >{{ t("ui.password")
                }}<Input
                  v-model="draft.password"
                  type="password"
                  required
                  minlength="6"
                  autocomplete="new-password"
              /></label>
              <label class="field"
                >{{ t("users.role")
                }}<select
                  v-model="draft.role"
                  class="native-select"
                  :disabled="!isOwner"
                >
                  <option value="member">{{ t("users.member") }}</option>
                  <option v-if="isOwner" value="admin">
                    {{ t("ui.administrator") }}
                  </option>
                </select></label
              >
              <label class="field"
                >{{ t("users.status")
                }}<select v-model="draft.status" class="native-select">
                  <option value="active">{{ t("users.active") }}</option>
                  <option value="disabled">{{ t("users.disabled") }}</option>
                </select></label
              >
              <label class="field"
                >{{ t("limits.maxSize")
                }}<Input
                  v-model="draft.maxSizeMiB"
                  type="number"
                  min="0.001"
                  step="any"
                  :placeholder="t('limits.unlimited')"
              /></label>
              <label class="field"
                >{{ t("limits.daily")
                }}<Input
                  v-model="draft.dailyLimit"
                  type="number"
                  min="0"
                  step="1"
                  :placeholder="t('limits.unlimited')"
              /></label>
              <p class="subtle">{{ t("limits.hint") }}</p>
              <fieldset v-if="draft.role === 'member'" class="space-y-3">
                <legend class="mb-2 text-sm font-medium">
                  {{ t("ui.uploadProfiles") }}
                </legend>
                <p class="subtle">{{ t("users.profileHint") }}</p>
                <label
                  v-for="profile in profiles.data.value"
                  :key="profile.id"
                  class="flex items-center gap-2 text-sm"
                  ><input
                    v-model="draft.profileIds"
                    type="checkbox"
                    :value="profile.id"
                  />{{ profile.name }}</label
                >
              </fieldset>
              <div v-if="draft.id" class="space-y-3 border-t pt-5">
                <label class="field"
                  >{{ t("users.newPassword")
                  }}<Input
                    v-model="draft.password"
                    type="password"
                    minlength="6"
                    autocomplete="new-password"
                /></label>
                <p class="subtle">{{ t("users.resetHint") }}</p>
                <Button
                  type="button"
                  variant="outline"
                  :loading="resetting"
                  :disabled="busy || draft.password.length < 6"
                  @click="resetPassword"
                  >{{ t("users.resetPassword") }}</Button
                >
              </div>
            </fieldset>
          </div>
          <div class="editor-footer">
            <Button
              type="button"
              variant="outline"
              :disabled="busy"
              @click="guard.close"
              >{{ t("ui.cancel") }}</Button
            ><Button
              :loading="busy && !resetting"
              :disabled="busy"
              type="submit"
              >{{ busy && !resetting ? t("ui.saving") : t("ui.save") }}</Button
            >
          </div>
        </form>
      </SheetContent></Sheet
    >
    <DiscardChangesDialog :leave="guard.leave" />
    <Dialog
      :open="!!deleting"
      @update:open="
        (value) => {
          if (!value && !busy) {
            deleting = null;
            error = '';
          }
        }
      "
    >
      <DialogContent :busy="busy">
        <DialogTitle>{{
          t("users.deleteTitle", { username: deleting?.username ?? "" })
        }}</DialogTitle>
        <DialogDescription>{{ t("users.deleteHint") }}</DialogDescription>
        <p v-if="error" role="alert" class="error-box">{{ error }}</p>
        <div class="flex justify-end gap-2">
          <Button
            variant="outline"
            :disabled="busy"
            @click="
              deleting = null;
              error = '';
            "
            >{{ t("ui.cancel") }}</Button
          >
          <Button variant="destructive" :loading="busy" @click="remove">{{
            busy ? t("ui.deletingNow") : t("ui.confirmDelete")
          }}</Button>
        </div>
      </DialogContent>
    </Dialog>
  </section>
</template>
