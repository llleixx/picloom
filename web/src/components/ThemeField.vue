<script setup lang="ts">
import { computed, ref, shallowRef } from "vue";
import { languages } from "../../../shared/locales";
import {
  fieldText,
  messageText,
  resolveLocalizedValue,
  type Config,
  type FieldSchema,
  type Json,
  type Schema,
  type ThemeManifest,
} from "../../../shared/config";
import { t, locale } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import TranslationDialog from "./TranslationDialog.vue";
import SchemaField from "./SchemaField.vue";

const props = defineProps<{
  field: FieldSchema;
  value?: Json;
  localization: ThemeManifest;
  editingLocale: string;
}>();
const emit = defineEmits<{ change: [value: Json | undefined] }>();

function projectLocaleValue(
  schema: Schema,
  value: Json | undefined,
  editLocale: string,
  defaultLocale: string,
): Json | undefined {
  if (value === undefined || value === null) return value;
  if (schema["x-localized"]) {
    return resolveLocalizedValue(value, editLocale, [defaultLocale]);
  }
  if (schema.type === "array" && Array.isArray(value) && schema.items) {
    return value.map((item) =>
      projectLocaleValue(schema.items!, item, editLocale, defaultLocale),
    ) as Json;
  }
  if (
    schema.type === "object" &&
    typeof value === "object" &&
    !Array.isArray(value)
  ) {
    const out: Config = {};
    for (const [k, v] of Object.entries(value)) {
      const child = schema.properties?.[k];
      const projected = child
        ? projectLocaleValue(child, v, editLocale, defaultLocale)
        : v;
      if (projected !== undefined) out[k] = projected;
    }
    return out;
  }
  return value;
}

const root = computed(
  () =>
    (projectLocaleValue(
      props.field,
      props.value,
      props.editingLocale,
      props.localization.defaultLocale,
    ) as Config) ?? {},
);

const editingLanguageName = computed(
  () =>
    languages.find((language) => language.tag === props.editingLocale)?.name ??
    props.editingLocale,
);

function translated(
  value: Json | undefined,
  next: Json | undefined,
  language: string,
) {
  const dictionary =
    value && typeof value === "object" && !Array.isArray(value)
      ? { ...(value as Config) }
      : {};
  if (next === undefined || next === "") delete dictionary[language];
  else dictionary[language] = next;
  return dictionary;
}

function scalar(schema: Schema): Schema {
  return {
    ...schema,
    "x-localized": false,
    "x-ui": { widget: schema["x-ui"]?.widget },
  };
}

const open = ref(false);
const target = shallowRef<{
  schema: Schema;
  path: string;
  label: string;
  change: (value: Json | undefined) => void;
}>();
const draft = ref<Config>({});

function edit(node: NonNullable<typeof target.value> & { value?: Json }) {
  target.value = node;
  draft.value =
    node.value && typeof node.value === "object" && !Array.isArray(node.value)
      ? { ...(node.value as Config) }
      : {};
  open.value = true;
}

const title = computed(() => {
  if (!target.value) return "";
  let schema: FieldSchema | undefined = props.field;
  const parts: string[] = [];
  for (const token of target.value.path.split("/").slice(1)) {
    const key = token.replace(/~1/g, "/").replace(/~0/g, "~");
    if (schema?.type === "array") {
      parts.push(t("fields.item", { number: Number(key) + 1 }));
      schema = schema.items;
    } else {
      schema = schema?.properties?.[key];
      parts.push(
        fieldText(props.localization, locale.value, schema?.["x-ui"] ?? {})
          .label ?? key,
      );
    }
  }
  return parts.join(" · ");
});

function confirm() {
  target.value?.change({ ...draft.value });
  open.value = false;
}
</script>
<template>
  <SchemaField
    :schema="field"
    :value="value"
    :root="root"
    :removable="(schema) => !schema['x-localized']"
    :localization="localization"
    @change="emit('change', $event)"
  >
    <template #header="node">
      <div
        v-if="node.schema['x-localized']"
        class="flex flex-wrap items-center justify-between gap-2"
      >
        <label
          :for="node.id"
          class="relative pr-3 text-sm"
          :class="{ 'required-label': node.required }"
        >
          {{ node.label
          }}<span class="font-normal text-muted-foreground">
            · {{ editingLanguageName }}</span
          >
          <span v-if="node.schema['x-ui']?.groupKey" class="ml-2 subtle">{{
            messageText(localization, locale, node.schema["x-ui"].groupKey)
          }}</span>
        </label>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          :disabled="node.locked"
          :aria-label="t('ui.editTranslations') + ' · ' + node.label"
          @click="edit(node)"
          >{{ t("ui.editTranslations") }}</Button
        >
      </div>
    </template>
    <template #field="node">
      <SchemaField
        v-if="node.schema['x-localized']"
        :schema="scalar(node.schema)"
        :value="(node.value as Config | undefined)?.[editingLocale]"
        :input-id="node.id"
        :label="node.label + ' · ' + editingLanguageName"
        :required="false"
        :disabled="() => node.locked"
        :localization="localization"
        :root="root"
        @change="node.change(translated(node.value, $event, editingLocale))"
      />
    </template>
  </SchemaField>
  <TranslationDialog
    v-if="target"
    v-model:open="open"
    :title="title"
    :help="t('themes.translationHelp')"
    @confirm="confirm"
  >
    <SchemaField
      v-for="language in languages"
      :key="language.tag"
      :schema="scalar(target.schema)"
      :value="draft[language.tag]"
      :path="'/' + language.tag"
      :label="language.name"
      :localization="localization"
      @change="draft = translated(draft, $event, language.tag)"
    />
  </TranslationDialog>
</template>
