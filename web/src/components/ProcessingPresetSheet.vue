<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { useQuery } from "@tanstack/vue-query";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ApiError, callApi, errorText, notify, queryClient } from "@/lib/api";
import { t, locale } from "@/lib/i18n";
import { useDraftGuard } from "@/lib/draft-guard";
import { createPluginDraft } from "@/lib/plugin-draft";
import {
  localizePackage,
  type PluginConfiguration,
} from "../../../shared/config";
import {
  manualProcessing,
  type ProcessingPreset,
  type ProcessingOption,
} from "../../../shared/processing";
import PluginConfigurationEditor from "./PluginConfigurationEditor.vue";
import DiscardChangesDialog from "./DiscardChangesDialog.vue";
import ProcessingParameters from "./ProcessingParameters.vue";

type Draft = Omit<ProcessingPreset, "plugin"> & { plugin: PluginConfiguration };
const props = defineProps<{
  id?: string;
  seed?: {
    option: ProcessingOption;
    params: ProcessingOption["defaultParams"];
  };
  upgradeTo?: string;
}>();
const open = defineModel<boolean>({ required: true });
const emit = defineEmits<{ saved: [preset: ProcessingPreset] }>();
const form = ref<Draft>();
const fields = ref<Array<{ path: string; message: string }>>([]);
const error = ref("");
const busy = ref(false);
const ready = ref(false);
const conflict = ref(false);
const guard = useDraftGuard(open, busy, () => form.value);
const pluginQuery = useQuery({
  queryKey: ["plugins"],
  queryFn: ({ signal }) => callApi("listPlugins", { signal }),
});
const plugins = computed(() =>
  (pluginQuery.data.value ?? [])
    .filter((p) => p.status === "loaded" && manualProcessing(p.manifest))
    .map((p) => localizePackage(p, locale.value)),
);
const selected = computed(() =>
  plugins.value.find(
    (p) =>
      p.id === form.value?.plugin.pluginId &&
      p.version === form.value?.plugin.version,
  ),
);
const manual = computed(
  () => selected.value && manualProcessing(selected.value.manifest),
);
const keys = computed(() =>
  Object.keys(manual.value?.paramsSchema?.properties ?? {}),
);
const removed = computed(() =>
  [
    ...new Set([
      ...(form.value?.enabledParams ?? []),
      ...Object.keys(form.value?.defaultParams ?? {}),
    ]),
  ].filter((k) => !keys.value.includes(k)),
);
const dailyRequired = computed(
  () => form.value?.allowMembers && manual.value?.external,
);

watch(
  () => form.value?.plugin,
  (v, old) => {
    if (!v || !old || v === old || v.upgrade || old.upgrade || !form.value)
      return;
    form.value.enabledParams = [...keys.value];
    form.value.defaultParams = {};
    form.value.allowMembers = false;
    form.value.dailyLimit = null;
  },
);

async function load() {
  busy.value = true;
  conflict.value = false;
  fields.value = [];
  error.value = "";
  form.value = undefined;
  ready.value = false;
  guard.markClean();
  try {
    if (props.id) {
      const current = await callApi("getProcessingPreset", {
        params: { id: props.id },
      });
      if (props.upgradeTo) {
        const upgrade = await callApi("previewPluginUpgrade", {
          params: { id: current.plugin.key! },
          body: { version: props.upgradeTo },
        });
        current.plugin = {
          ...current.plugin,
          ...upgrade.configuration,
          error: null,
        };
        fields.value = upgrade.fields;
      }
      form.value = current;
    } else {
      const seed = props.seed;
      if (seed && !pluginQuery.data.value)
        await pluginQuery.refetch({ throwOnError: true });
      const pkg =
        seed &&
        plugins.value.find(
          (p) =>
            p.id === seed.option.pluginId && p.version === seed.option.version,
        );
      if (seed && !pkg) throw new Error(t("ui.pluginNotLoaded"));
      form.value = {
        id: "",
        configVersion: 0,
        name: "",
        enabled: true,
        allowMembers: false,
        dailyLimit: null,
        enabledParams: Object.keys(seed?.option.paramsSchema.properties ?? {}),
        defaultParams: { ...seed?.params },
        plugin: pkg
          ? createPluginDraft(pkg, "post_save")
          : { pluginId: "", version: "", config: {} },
      };
    }
    await nextTick();
    guard.markClean();
  } catch (e) {
    error.value = errorText(e);
  } finally {
    busy.value = false;
  }
}
watch(
  open,
  (value) => {
    if (value) void load();
  },
  { immediate: true },
);

async function save() {
  const draft = form.value;
  if (!draft || !ready.value || busy.value || !manual.value) return;
  error.value = "";
  fields.value = [];
  busy.value = true;
  try {
    const { key, pluginId, version, config, secretEdits, upgrade } =
      draft.plugin;
    const body = {
      name: draft.name.trim(),
      enabled: draft.enabled,
      allowMembers: draft.allowMembers,
      dailyLimit: draft.allowMembers ? draft.dailyLimit : null,
      enabledParams: draft.enabledParams,
      defaultParams: draft.defaultParams,
      plugin: { key, pluginId, version, config, secretEdits, upgrade },
    };
    const saved = draft.id
      ? await callApi("updateProcessingPreset", {
          params: { id: draft.id },
          body: { ...body, expectedVersion: draft.configVersion },
        })
      : await callApi("createProcessingPreset", { body });
    form.value = undefined;
    await nextTick();
    form.value = saved;
    await nextTick();
    guard.markClean();
    await Promise.all(
      ["processing-presets", "processing-options", "plugins"].map((key) =>
        queryClient.invalidateQueries({ queryKey: [key] }),
      ),
    );
    emit("saved", saved);
    if (!saved.plugin.ready) {
      error.value = t("ui.savedButInitializationFailedEditAndSave");
      return;
    }
    notify({ key: "ui.saved" });
    open.value = false;
  } catch (e) {
    error.value = errorText(e);
    if (e instanceof ApiError) {
      fields.value = e.fields;
      if (e.code === "CONFLICT") {
        conflict.value = true;
        error.value += t("ui.yourDraftIsPreservedReloadBeforeSaving");
      }
    }
  } finally {
    busy.value = false;
  }
}
function discardRemoved() {
  const draft = form.value;
  if (!draft) return;
  draft.enabledParams = draft.enabledParams.filter((k) =>
    keys.value.includes(k),
  );
  for (const k of removed.value) delete draft.defaultParams[k];
}
</script>
<template>
  <Sheet
    :open="open"
    @update:open="
      (value) => {
        if (!value) guard.close();
      }
    "
  >
    <SheetContent
      :busy="busy"
      class="flex w-full flex-col overflow-hidden p-0 sm:max-w-2xl"
    >
      <header class="px-6 pt-6 pr-12">
        <SheetTitle>{{
          id ? t("manual.editPreset") : t("manual.createPreset")
        }}</SheetTitle>
        <SheetDescription>{{ t("manual.presetHint") }}</SheetDescription>
      </header>
      <form
        v-if="form"
        class="flex min-h-0 flex-1 flex-col"
        @submit.prevent="save"
      >
        <fieldset :disabled="busy" class="editor-body">
          <label class="field"
            >{{ t("manual.presetName")
            }}<Input required v-model="form.name" maxlength="100"
          /></label>
          <p v-if="pluginQuery.error.value" class="error-box" role="alert">
            {{ errorText(pluginQuery.error.value) }}
            <Button
              variant="outline"
              type="button"
              size="sm"
              @click="pluginQuery.refetch()"
              >{{ t("ui.retry") }}</Button
            >
          </p>
          <p
            v-else-if="!pluginQuery.isPending.value && !plugins.length"
            class="subtle"
          >
            {{ t("manual.noPlugins") }}
          </p>
          <PluginConfigurationEditor
            v-model="form.plugin"
            :plugins="plugins"
            kind="processor"
            stage="post_save"
            :label="t('ui.plugin')"
            :errors="
              fields.map((field) => ({
                ...field,
                path: field.path.replace(/^\/(plugin\/)?config\//, '/'),
              }))
            "
            :upgrade-only="!!upgradeTo"
            :locked="!!upgradeTo"
            @ready="ready = $event"
          />
          <section v-if="manual && selected" class="form-section">
            <h3 class="section-heading">{{ t("manual.defaults") }}</h3>
            <p v-if="!keys.length" class="subtle">
              {{ t("manual.noParameters") }}
            </p>
            <template v-else-if="manual.paramsSchema">
              <p class="subtle">{{ t("manual.defaultsHint") }}</p>
              <ProcessingParameters
                v-model="form.defaultParams"
                v-model:enabled="form.enabledParams"
                :localization="selected.manifest"
                :schema="manual.paramsSchema"
              />
            </template>
            <div
              v-if="removed.length"
              class="text-sm text-warning"
              role="alert"
            >
              {{ t("plugins.removedParams") }} {{ removed.join(", ") }}
              <Button
                variant="outline"
                type="button"
                size="sm"
                @click="discardRemoved"
                >{{ t("manual.removeUnknown") }}</Button
              >
            </div>
          </section>
          <section class="form-section text-sm">
            <h3 class="section-heading">{{ t("manual.availability") }}</h3>
            <label class="flex items-center gap-2"
              ><input type="checkbox" v-model="form.enabled" />{{
                t("manual.enablePreset")
              }}</label
            >
            <label class="flex items-center gap-2"
              ><input type="checkbox" v-model="form.allowMembers" />{{
                t("manual.allowMembers")
              }}</label
            >
            <p v-if="manual?.external" class="text-warning">
              {{ t("manual.externalPreset") }}
            </p>
            <label v-if="form.allowMembers" class="field"
              >{{ t("manual.dailyLimit") }}
              <Input
                :model-value="form.dailyLimit ?? ''"
                type="number"
                min="1"
                max="1000000"
                step="1"
                :required="dailyRequired"
                @update:model-value="
                  form.dailyLimit = $event === '' ? null : Number($event)
                "
              />
              <span class="subtle">{{
                dailyRequired
                  ? t("manual.limitRequired")
                  : t("manual.limitOptional")
              }}</span>
            </label>
          </section>
        </fieldset>
        <p v-if="error" role="alert" class="error-box mx-6 mb-3">
          {{ error }}
          <Button
            v-if="conflict"
            variant="outline"
            type="button"
            size="sm"
            @click="load"
            >{{ t("ui.reload") }}</Button
          >
        </p>
        <div class="editor-footer">
          <Button
            type="button"
            variant="outline"
            :disabled="busy"
            @click="guard.close"
            >{{ t("ui.cancel") }}</Button
          >
          <Button
            :disabled="
              busy || !ready || !manual || !!removed.length || !form.name.trim()
            "
            :loading="busy"
            type="submit"
            >{{ t("ui.save") }}</Button
          >
        </div>
      </form>
      <p v-else-if="error" class="error-box mx-6 mb-4" role="alert">
        {{ error }}
        <Button type="button" variant="outline" @click="load">{{
          t("ui.retry")
        }}</Button>
      </p>
      <p v-else role="status" class="subtle px-6">{{ t("ui.loading") }}</p>
    </SheetContent>
  </Sheet>
  <DiscardChangesDialog :leave="guard.leave" />
</template>
