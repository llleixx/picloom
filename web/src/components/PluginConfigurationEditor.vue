<script setup lang="ts">
import type { ParameterSchema } from "@picloom/plugin-sdk";
import { t, locale } from "@/lib/i18n";
import { computed, ref, watch } from "vue";
import { Button } from "@/components/ui/button";
import PluginField from "./PluginField.vue";
import { api, errorText } from "@/lib/api";
import { createPluginDraft, stageManifestFrom } from "@/lib/plugin-draft";
import {
  fieldText,
  sensitivePaths,
  type ConfiguredStep,
  type PackageView,
  type PipelineKind,
  type UpgradePreview,
} from "../../../shared/config";

const model = defineModel<ConfiguredStep>({ required: true });
const props = defineProps<{
  plugins: (PackageView & { name: string })[];
  kind: "path" | "storage" | "processor";
  locked?: boolean;
  upgradeOnly?: boolean;
  stage?: PipelineKind;
  label: string;
  errors?: Array<{ path: string; message: string }>;
}>();
const emit = defineEmits<{ ready: [value: boolean] }>();

const loadedPlugins = computed(() =>
  props.plugins.filter((p) => p.status === "loaded"),
);

const error = ref("");
const upgrading = ref(false);
const targetVersion = ref("");
const upgradeFields = ref<Array<{ path: string; message: string }>>([]);
const beforeUpgrade = ref<ConfiguredStep>();

const selectedPackage = computed(() =>
  loadedPlugins.value.find(
    (p) => p.id === model.value.pluginId && p.version === model.value.version,
  ),
);

const definition = computed(() => {
  const pkg = selectedPackage.value;
  if (!pkg) return undefined;
  const stageDesc = stageManifestFrom(pkg.manifest, props.stage);
  if (!stageDesc) return undefined;
  return {
    ...stageDesc,
    defaultLocale: pkg.manifest.defaultLocale,
    messages: pkg.manifest.messages,
  };
});

const choice = computed({
  get: () =>
    model.value.pluginId
      ? model.value.pluginId + "@" + model.value.version
      : "",
  set: (value: string) => {
    selectPlugin(value);
  },
});

function selectPlugin(value: string) {
  const plugin = loadedPlugins.value.find(
    (p) => p.id + "@" + p.version === value,
  );
  if (!plugin) return;
  error.value = "";
  try {
    const draft = model.value;
    const next = createPluginDraft(plugin, props.stage);
    model.value = {
      ...next,
      ...("onNotApplicable" in draft
        ? { onNotApplicable: draft.onNotApplicable }
        : {}),
    };
  } catch (e) {
    error.value = errorText(e);
  }
}

const versions = computed(() => {
  const current = loadedPlugins.value.find(
    (p) =>
      p.id === model.value.pluginId &&
      p.version === (model.value.upgrade?.fromVersion ?? model.value.version),
  );
  if (!model.value.key || current?.source !== "external") return [];
  return loadedPlugins.value.filter(
    (p) =>
      p.id === current.id &&
      p.kind === props.kind &&
      p.version !== current.version &&
      p.source === "external" &&
      (!props.stage || p.supportedStages?.includes(props.stage)),
  );
});

const removedParams = computed(() =>
  (model.value.enabledParams ?? []).filter(
    (key) =>
      !Object.hasOwn(definition.value?.paramsSchema?.properties ?? {}, key),
  ),
);

async function previewUpgrade() {
  if (!model.value.key || !targetVersion.value || upgrading.value) return;
  const draft = model.value;
  upgrading.value = true;
  emit("ready", false);
  error.value = "";
  try {
    const result = await api<UpgradePreview>(
      `/api/plugin-configurations/${encodeURIComponent(model.value.key)}/upgrade-preview`,
      {
        method: "POST",
        body: JSON.stringify({ version: targetVersion.value }),
      },
    );
    if (model.value !== draft) return;
    beforeUpgrade.value = structuredClone(
      JSON.parse(JSON.stringify(model.value)),
    );
    model.value = {
      ...model.value,
      ...result.configuration,
      error: null,
      errorCode: null,
    };
    upgradeFields.value = result.fields;
  } catch (e) {
    if (model.value !== draft) return;
    error.value = errorText(e);
  } finally {
    upgrading.value = false;
    emit("ready", !!definition.value);
  }
}

watch(
  () => model.value.config,
  (value, old) => {
    if (value === old) upgradeFields.value = [];
  },
  { deep: true },
);

function cancelUpgrade() {
  if (beforeUpgrade.value) model.value = beforeUpgrade.value;
  beforeUpgrade.value = undefined;
  upgradeFields.value = [];
  targetVersion.value = "";
}

watch(
  () => [definition.value, model.value, props.stage, upgrading.value] as const,
  ([def]) => {
    if (!def) {
      emit("ready", false);
      return;
    }
    if (
      (props.stage === "access" || props.stage === "upload") &&
      model.value.enabledParams === undefined
    ) {
      model.value.enabledParams = Object.keys(
        def.paramsSchema?.properties ?? {},
      );
    }
    model.value.secretEdits ??= {};
    for (const path of sensitivePaths(def.configSchema)) {
      model.value.secretEdits[path] ??= { action: "preserve" };
    }
    emit("ready", !upgrading.value);
  },
  { immediate: true },
);
</script>
<template>
  <div class="space-y-3">
    <label class="field"
      >{{ label
      }}<select
        :disabled="locked || upgrading || !!model.upgrade"
        v-model="choice"
        :aria-label="label"
        class="native-select"
        required
      >
        <option value="" disabled>{{ t("ui.selectAPlugin") }}</option>
        <option
          v-for="p in loadedPlugins.filter(
            (p) =>
              p.kind === kind &&
              (!stage || p.supportedStages?.includes(stage)) &&
              (!model.key ||
                p.id !== model.pluginId ||
                p.version === model.version),
          )"
          :key="p.id + '@' + p.version"
          :value="p.id + '@' + p.version"
        >
          {{ p.name }} · {{ p.version }}
        </option>
        <option
          v-if="
            choice &&
            !loadedPlugins.some((p) => p.id + '@' + p.version === choice)
          "
          :value="choice"
        >
          {{ model.pluginId }} · {{ model.version }}{{ t("ui.notLoaded") }}
        </option>
      </select></label
    >
    <div
      v-if="!upgradeOnly && versions.length && !model.upgrade"
      class="space-y-2"
    >
      <p class="subtle">{{ t("plugins.upgradeSaved") }}</p>
      <div class="flex gap-2">
        <select
          v-model="targetVersion"
          class="native-select flex-1"
          :aria-label="t('plugins.targetVersion')"
          :disabled="upgrading"
        >
          <option value="">{{ t("plugins.targetVersion") }}</option>
          <option v-for="p in versions" :key="p.version" :value="p.version">
            {{ p.version }}
          </option>
        </select>
        <Button
          type="button"
          variant="outline"
          :loading="upgrading"
          :disabled="!targetVersion || upgrading"
          @click="previewUpgrade"
          >{{ t("plugins.previewUpgrade") }}</Button
        >
      </div>
    </div>
    <div v-if="model.upgrade" class="space-y-2 border-l-2 border-primary pl-3">
      <p class="text-sm">
        {{ model.upgrade.fromVersion }} → {{ model.version }}
      </p>
      <p class="subtle">{{ t("plugins.upgradePending") }}</p>
      <Button
        type="button"
        variant="outline"
        size="sm"
        v-if="!upgradeOnly"
        @click="cancelUpgrade"
        >{{ t("plugins.cancelUpgrade") }}</Button
      >
    </div>
    <ul
      v-if="model.upgrade && upgradeFields.length"
      class="text-sm text-destructive"
      role="alert"
    >
      <li v-for="field in upgradeFields" :key="field.path + field.message">
        {{ field.path }}: {{ field.message }}
      </li>
    </ul>
    <div
      v-if="model.upgrade && definition && removedParams.length"
      class="space-y-2"
    >
      <p class="subtle">{{ t("plugins.removedParams") }}</p>
      <label
        v-for="key in removedParams"
        :key="key"
        class="flex items-center gap-2 text-sm"
      >
        <input type="checkbox" v-model="model.enabledParams" :value="key" />{{
          key
        }}
      </label>
    </div>
    <p v-if="upgrading" class="subtle" role="status">
      {{ t("ui.loading") }}
    </p>
    <div v-if="error" role="alert" class="error-box">
      {{ error }}
    </div>
    <p v-if="model.error" class="text-sm text-destructive">
      {{ t("ui.savedButInitializationFailedEditAndSave") }}
      <span v-if="model.errorCode" class="font-mono text-xs"
        >({{ model.errorCode }})</span
      >
    </p>
    <fieldset
      v-if="
        (stage === 'access' || stage === 'upload') &&
        definition?.paramsSchema &&
        Object.keys(definition.paramsSchema.properties ?? {}).length
      "
      class="space-y-3 py-2"
    >
      <legend class="text-sm font-medium">
        {{ t("plugins.requestParameters") }}
      </legend>
      <label
        v-for="(rule, key) in definition.paramsSchema.properties as Record<
          string,
          ParameterSchema
        >"
        :key="key"
        class="mr-4 inline-flex items-center gap-2 text-sm"
      >
        <input
          type="checkbox"
          v-model="model.enabledParams"
          :value="key"
          :aria-label="t('plugins.enableParameter', { name: key })"
        />
        {{ fieldText(definition, locale, rule["x-ui"]).label ?? key }}
        <span class="text-xs text-muted-foreground">({{ key }})</span>
      </label>
    </fieldset>
    <PluginField
      v-if="definition"
      :schema="definition.configSchema"
      :config="model.config"
      :localization="definition"
      :edits="model.secretEdits ?? {}"
      :secret-presence="model.secretPresence ?? {}"
      :editing="!!model.key && !model.upgrade"
      :configuration-key="model.key"
      :errors="errors?.length ? errors : upgradeFields"
    />
  </div>
</template>
