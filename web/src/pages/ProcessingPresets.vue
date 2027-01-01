<script setup lang="ts">
import { computed, ref } from "vue";
import { useQuery } from "@tanstack/vue-query";
import { Plus } from "lucide-vue-next";
import { locale, t } from "@/lib/i18n";
import { callApi, errorText, notify, queryClient } from "@/lib/api";
import { manualPlugin } from "@/lib/processing";
import { localizePackage } from "../../../shared/config";
import type { ProcessingPreset } from "../../../shared/processing";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import ActionMenu from "@/components/ActionMenu.vue";
import ActionMenuItem from "@/components/ActionMenuItem.vue";
import ProcessingPresetSheet from "@/components/ProcessingPresetSheet.vue";

const presets = useQuery({
  queryKey: ["processing-presets"],
  queryFn: ({ signal }) => callApi("listProcessingPresets", { signal }),
});
const plugins = useQuery({
  queryKey: ["plugins"],
  queryFn: ({ signal }) => callApi("listPlugins", { signal }),
});
const available = computed(() =>
  (plugins.data.value ?? [])
    .filter((p) => p.status === "loaded" && manualPlugin(p))
    .map((p) => localizePackage(p, locale.value)),
);
function label(pluginId: string, version: string) {
  return available.value.find((p) => p.id === pluginId && p.version === version)
    ?.name;
}
const editing = ref(false),
  editId = ref<string>();
const copying = ref(false),
  stepId = ref(""),
  name = ref("");
const deleting = ref<ProcessingPreset>();
const busy = ref(false),
  error = ref("");
const pipelines = useQuery({
  queryKey: ["pipelines"],
  queryFn: ({ signal }) => callApi("listPipelines", { signal }),
  enabled: copying,
});
const steps = computed(() =>
  (pipelines.data.value ?? [])
    .filter((p) => p.kind === "post_save")
    .flatMap((p) =>
      p.steps.flatMap((s, index) => {
        const plugin = label(s.pluginId, s.version);
        return s.key && plugin
          ? [
              {
                pipelineId: p.id,
                stepId: s.key,
                name:
                  p.name +
                  " · " +
                  t("plugins.stepNumber", { number: index + 1 }) +
                  " · " +
                  plugin,
              },
            ]
          : [];
      }),
    ),
);
const copySource = computed(() =>
  steps.value.find((s) => s.stepId === stepId.value),
);
function edit(id?: string) {
  editId.value = id;
  editing.value = true;
}
async function change() {
  if (busy.value || !(deleting.value || copySource.value)) return;
  error.value = "";
  busy.value = true;
  try {
    if (deleting.value) {
      await callApi("deleteProcessingPreset", {
        params: { id: deleting.value.id },
      });
      deleting.value = undefined;
      notify({ key: "ui.deleted" });
    } else if (copySource.value) {
      const result = await callApi("cloneProcessingStep", {
        body: {
          name: name.value.trim(),
          stepId: copySource.value.stepId,
          pipelineId: copySource.value.pipelineId,
        },
      });
      copying.value = false;
      edit(result.id);
    }
    await Promise.all(
      ["processing-presets", "processing-options", "plugins"].map((key) =>
        queryClient.invalidateQueries({ queryKey: [key] }),
      ),
    );
  } catch (e) {
    error.value = errorText(e);
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <section>
    <header class="page-header flex-wrap">
      <h1 class="page-heading">{{ t("manual.presets") }}</h1>
      <div class="flex flex-wrap gap-2">
        <Button
          variant="outline"
          @click="
            stepId = '';
            name = '';
            error = '';
            copying = true;
          "
          >{{ t("manual.fromStep") }}</Button
        >
        <Button @click="edit()"><Plus />{{ t("ui.create") }}</Button>
      </div>
    </header>
    <p class="subtle mb-4">{{ t("manual.presetHint") }}</p>
    <p v-if="presets.isPending.value" role="status" class="subtle">
      {{ t("ui.loading") }}
    </p>
    <div
      v-else-if="presets.error.value || plugins.error.value"
      role="alert"
      class="error-box"
    >
      {{ errorText(presets.error.value ?? plugins.error.value) }}
      <Button
        variant="outline"
        size="sm"
        @click="
          presets.refetch();
          plugins.refetch();
        "
        >{{ t("ui.retry") }}</Button
      >
    </div>
    <p v-else-if="!presets.data.value?.length" class="subtle py-16 text-center">
      {{ t("manual.noPresets") }}
    </p>
    <div v-else class="record-list">
      <article
        v-for="preset in presets.data.value"
        :key="preset.id"
        class="flex items-center gap-3 py-4"
      >
        <div class="min-w-0 flex-1 space-y-1">
          <h2 class="break-words font-semibold">{{ preset.name }}</h2>
          <p class="subtle break-words">
            {{
              label(preset.plugin.pluginId, preset.plugin.version) ??
              preset.plugin.pluginId
            }}
            · {{ preset.plugin.version }}
          </p>
          <p
            class="text-xs text-muted-foreground"
            :class="{ 'text-destructive': !preset.plugin.ready }"
          >
            {{
              !preset.plugin.ready
                ? t("ui.pluginUnavailableCheckSettingsOrRetryInitialization")
                : !preset.enabled
                  ? t("ui.disabled")
                  : preset.allowMembers
                    ? t("manual.shared")
                    : t("manual.adminOnly")
            }}
          </p>
        </div>
        <div class="flex items-center gap-2">
          <Button variant="outline" size="sm" @click="edit(preset.id)">{{
            t("ui.edit")
          }}</Button>
          <ActionMenu :label="t('ui.moreActions', { name: preset.name })">
            <ActionMenuItem
              destructive
              @select="
                deleting = preset;
                error = '';
              "
              >{{ t("ui.delete") }}</ActionMenuItem
            >
          </ActionMenu>
        </div>
      </article>
    </div>
    <ProcessingPresetSheet v-if="editing" v-model="editing" :id="editId" />
    <Dialog
      :open="!!deleting || copying"
      @update:open="
        (value) => {
          if (!value && !busy) {
            deleting = undefined;
            copying = false;
          }
        }
      "
    >
      <DialogContent :busy="busy" class="max-h-[90dvh] overflow-y-auto">
        <DialogTitle class="break-words pr-6">{{
          deleting
            ? t("manual.deletePreset", { name: deleting.name })
            : t("manual.fromStep")
        }}</DialogTitle>
        <DialogDescription>{{
          deleting ? t("manual.deleteHint") : t("manual.copyHint")
        }}</DialogDescription>
        <form @submit.prevent="change" class="min-w-0 space-y-4">
          <fieldset v-if="copying" class="min-w-0 space-y-4" :disabled="busy">
            <p
              v-if="pipelines.isPending.value || plugins.isPending.value"
              class="subtle"
              role="status"
            >
              {{ t("ui.loading") }}
            </p>
            <p
              v-else-if="pipelines.error.value || plugins.error.value"
              role="alert"
              class="error-box"
            >
              {{ errorText(pipelines.error.value ?? plugins.error.value) }}
              <Button
                size="sm"
                type="button"
                variant="outline"
                @click="
                  pipelines.refetch();
                  plugins.refetch();
                "
                >{{ t("ui.retry") }}</Button
              >
            </p>
            <p v-else-if="!steps.length" class="subtle">
              {{ t("manual.noSteps") }}
            </p>
            <template v-else>
              <label class="field"
                >{{ t("manual.step") }}
                <select v-model="stepId" class="native-select w-full" required>
                  <option value="" disabled>
                    {{ t("pipelines.selectStep") }}
                  </option>
                  <option
                    v-for="step in steps"
                    :key="step.stepId"
                    :value="step.stepId"
                  >
                    {{ step.name }}
                  </option>
                </select>
              </label>
              <label class="field"
                >{{ t("manual.presetName")
                }}<Input v-model="name" required maxlength="100"
              /></label>
            </template>
          </fieldset>
          <p v-if="error" class="error-box" role="alert">{{ error }}</p>
          <div class="flex flex-wrap justify-end gap-2">
            <Button
              variant="outline"
              type="button"
              :disabled="busy"
              @click="
                deleting = undefined;
                copying = false;
              "
              >{{ t("ui.cancel") }}</Button
            >
            <Button
              type="submit"
              :variant="deleting ? 'destructive' : 'default'"
              :disabled="busy || (copying && (!copySource || !name.trim()))"
              :loading="busy"
              >{{ deleting ? t("ui.confirmDelete") : t("ui.copy") }}</Button
            >
          </div>
        </form>
      </DialogContent>
    </Dialog>
  </section>
</template>
