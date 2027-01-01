<script setup lang="ts">
import { computed } from "vue";
import { locale, t } from "@/lib/i18n";
import {
  fieldText,
  pointer,
  type Json,
  type MessageCatalog,
  type ParamsSchema,
} from "../../../shared/config";
import type { ProcessingOption } from "../../../shared/processing";
import SchemaField from "./SchemaField.vue";

const props = defineProps<{
  schema: ParamsSchema;
  localization: MessageCatalog;
  errors?: Array<{ path: string; message: string }>;
}>();
const params = defineModel<ProcessingOption["defaultParams"]>({
  required: true,
});
const enabled = defineModel<string[]>("enabled");
const fields = computed(() =>
  Object.entries(props.schema.properties ?? {}).sort(
    ([, a], [, b]) => (a["x-ui"]?.order ?? 0) - (b["x-ui"]?.order ?? 0),
  ),
);
function change(key: string, value?: Json) {
  const next = { ...params.value };
  if (value === undefined) delete next[key];
  else if (
    typeof value === "number" ||
    typeof value === "boolean" ||
    typeof value === "string"
  ) {
    params.value = { ...next, [key]: value };
    return;
  }
  params.value = next;
}
</script>
<template>
  <div class="grid min-w-0 gap-x-5 gap-y-4 sm:grid-cols-2">
    <div v-for="[key, rule] in fields" :key="key" class="min-w-0 space-y-2">
      <SchemaField
        :schema="rule"
        :path="'/' + pointer(key)"
        :label="key"
        :localization="localization"
        :value="Object.hasOwn(params, key) ? params[key] : undefined"
        :root="params"
        :removable="(schema) => schema.type === 'string' && !schema.enum"
        :errors="errors"
        @change="change(key, $event)"
      />
      <label v-if="enabled" class="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          v-model="enabled"
          :value="key"
          :aria-label="
            t('manual.enableParameter', {
              name: fieldText(localization, locale, rule['x-ui']).label ?? key,
            })
          "
        />
        {{ t("manual.allowChanges") }}
      </label>
    </div>
  </div>
</template>
