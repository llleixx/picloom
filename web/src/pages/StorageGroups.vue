<script setup lang="ts">
import { t } from "@/lib/i18n";
import { computed, ref, watch } from "vue";
import { useRoute } from "vue-router";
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
import { api, errorText, notify, queryClient } from "@/lib/api";
import type { InstanceView, GroupView } from "../../../shared/config";
const instances = useQuery({
  queryKey: ["sources"],
  queryFn: ({ signal }) =>
    api<InstanceView[]>("/api/storage-sources", { signal }),
});
const groups = useQuery({
  queryKey: ["groups"],
  queryFn: ({ signal }) => api<GroupView[]>("/api/storage-groups", { signal }),
});
const busy = ref(false),
  error = ref(""),
  deleting = ref("");

async function refresh() {
  await Promise.all(
    ["sources", "groups", "profiles", "pipelines", "plugins"].map((key) =>
      queryClient.invalidateQueries({ queryKey: [key] }),
    ),
  );
}
const rows = computed(() => groups.data.value);
const loading = computed(() => groups.isPending.value);
const loadError = computed(() => groups.error.value ?? instances.error.value);
const member = ref("");
const selectedMember = computed(() =>
  instances.data.value?.find((i) => i.id === member.value),
);
const {
  draft: group,
  editor,
  edit,
} = useConfigurationEditor<GroupView>({
  load(id, signal) {
    member.value = "";
    return id
      ? api<GroupView>("/api/storage-groups/" + encodeURIComponent(id), {
          signal,
        })
      : {
          id: "",
          name: "",
          selectionStrategy: "priority",
          replicaCount: 1,
          configVersion: 0,
          members: [],
        };
  },
  async save(g) {
    await api("/api/storage-groups" + (g.id ? "/" + g.id : ""), {
      method: g.id ? "PUT" : "POST",
      body: JSON.stringify({ ...g, expectedVersion: g.configVersion }),
    });
  },
  refresh,
});
const route = useRoute();
watch(
  () => route.query.edit,
  (id) => {
    if (typeof id === "string" && id) void edit(id);
  },
  { immediate: true },
);
function move(n: number, d: number) {
  if (!group.value) return;
  const list = [...group.value.members],
    item = list.splice(n, 1)[0]!;
  list.splice(n + d, 0, item);
  group.value.members = list;
}
async function remove() {
  busy.value = true;
  error.value = "";
  try {
    await api("/api/storage-groups/" + deleting.value, { method: "DELETE" });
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
      <h1 class="page-heading">{{ t("ui.storageGroups") }}</h1>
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
          <h2 class="break-words font-semibold">{{ item.name }}</h2>

          <p class="mt-1 break-words text-sm text-muted-foreground">
            {{
              t("configuration.members", {
                count: item.members.length,
              })
            }}
            ·
            {{
              t("configuration.replicaCount", {
                count: item.replicaCount,
              })
            }}
          </p>
        </div>
        <div class="flex shrink-0 items-center gap-2 sm:justify-end">
          <Button size="sm" variant="outline" @click="edit(item.id)">{{
            t("ui.edit")
          }}</Button>
          <ActionMenu :label="t('ui.moreActions', { name: item.name })">
            <ActionMenuItem
              destructive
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
      kind="groups"
      :name="rows?.find((item) => item.id === editor.target)?.name"
      :ready="!!group"
    >
      <p class="subtle">{{ t("groups.selectionHint") }}</p>
      <template v-if="group"
        ><label class="field"
          >{{ t("ui.groupName")
          }}<Input v-model="group.name" required maxlength="100" /></label
        ><label class="field"
          >{{ t("ui.selectionStrategy")
          }}<select
            :aria-label="t('ui.selectionStrategy')"
            v-model="group.selectionStrategy"
            class="native-select"
          >
            <option value="priority">{{ t("ui.priority") }}</option>
            <option value="weighted_random">
              {{ t("ui.weightedRandom") }}
            </option>
          </select></label
        ><label class="field"
          >{{ t("ui.replicaCount")
          }}<Input
            v-model="group.replicaCount"
            type="number"
            min="1"
            :max="Math.max(1, group.members.length)"
            required
        /></label>
        <div class="space-y-3">
          <h3 class="text-sm font-medium">
            {{
              t(
                group.selectionStrategy === "priority"
                  ? "ui.memberOrder"
                  : "groups.members",
              )
            }}
          </h3>
          <div
            v-for="(entry, n) in group.members"
            :key="entry.instanceId"
            class="border-t py-4"
          >
            <p class="break-words text-sm">
              {{
                instances.data.value?.find((i) => i.id === entry.instanceId)
                  ?.name ?? entry.instanceId
              }}
              {{
                instances.data.value?.find((i) => i.id === entry.instanceId)
                  ?.ready
                  ? ""
                  : t("ui.unavailable2")
              }}
            </p>
            <label
              v-if="group.selectionStrategy === 'weighted_random'"
              class="field mt-2"
              >{{ t("ui.readAndUploadWeight")
              }}<Input
                v-model.number="entry.weight"
                :aria-label="t('groups.memberWeight', { number: n + 1 })"
                type="number"
                min="0"
                step="any"
                required
            /></label>
            <div class="mt-2 flex gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                v-if="group.selectionStrategy === 'priority'"
                :disabled="n === 0"
                @click="move(n, -1)"
                >{{ t("ui.moveUp") }}</Button
              ><Button
                type="button"
                size="sm"
                variant="outline"
                v-if="group.selectionStrategy === 'priority'"
                :disabled="n === group.members.length - 1"
                @click="move(n, 1)"
                >{{ t("ui.moveDown") }}</Button
              ><Button
                type="button"
                size="sm"
                variant="ghost"
                @click="group.members.splice(n, 1)"
                >{{ t("ui.remove") }}</Button
              >
            </div>
          </div>
          <div class="flex flex-col gap-2 sm:flex-row">
            <select
              v-model="member"
              class="native-select min-w-0 sm:flex-1"
              :aria-label="t('ui.storageMember')"
            >
              <option value="">{{ t("ui.selectAStorageSource") }}</option>
              <option
                v-for="i in instances.data.value?.filter(
                  (i) =>
                    i.kind === 'storage' &&
                    i.ready &&
                    !group!.members.some((m) => m.instanceId === i.id),
                )"
                :key="i.id"
                :value="i.id"
              >
                {{ i.name }}
              </option></select
            ><Button
              type="button"
              variant="outline"
              :disabled="!member"
              @click="
                group.members.push({ instanceId: member, weight: 1 });
                member = '';
              "
              ><Plus />{{ t("ui.addMember") }}</Button
            >
          </div>
          <p
            v-if="selectedMember && selectedMember.name.length > 22"
            class="subtle break-words"
          >
            {{ selectedMember.name }}
          </p>
        </div>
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
