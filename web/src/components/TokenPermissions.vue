<script setup lang="ts">
import { computed } from "vue";
import { Button } from "@/components/ui/button";
import { session } from "@/lib/api";
import { t } from "@/lib/i18n";
import {
  TOKEN_SCOPES,
  siteScopesFor,
  type ApiTokenScope,
} from "../../../shared/api";

const scopes = defineModel<ApiTokenScope[]>({ required: true });
const allowed = computed(() =>
  siteScopesFor(session.value?.user.role ?? "member"),
);
const modules = computed(() =>
  allowed.value.filter((scope) => scope !== "site:secrets"),
);
const selected = computed(() => new Set(scopes.value));
const groups = computed(
  () =>
    [
      {
        id: "personal",
        options: TOKEN_SCOPES,
        included: selected.value.has("site:files"),
      },
      { id: "site", options: modules.value, included: false },
      {
        id: "sensitive",
        included: false,
        options: allowed.value.filter((s) => s === "site:secrets"),
      },
    ] as const,
);
const allModules = computed(() =>
  modules.value.every((scope) => selected.value.has(scope)),
);
const presets = computed(
  () =>
    [
      { key: "upload", scopes: ["files:upload"] },
      { key: "personal", scopes: TOKEN_SCOPES },
      { key: "site", scopes: allowed.value },
    ] as const,
);
let savedPersonal: ApiTokenScope[] = [];
const preset = computed({
  get() {
    return (
      presets.value.find(
        ({ scopes: options }) =>
          options.length > 0 &&
          options.length === selected.value.size &&
          options.every((scope) => selected.value.has(scope)),
      )?.key ?? "custom"
    );
  },
  set(key: string) {
    const choice = presets.value.find((item) => item.key === key);
    savedPersonal = [];
    scopes.value = choice ? [...choice.scopes] : [];
  },
});

function update(options: readonly ApiTokenScope[], checked: boolean) {
  const next = new Set(scopes.value);
  for (const scope of options) {
    if (checked) next.add(scope);
    else next.delete(scope);
  }
  if (checked && next.has("site:processing")) next.add("site:files");
  if (!next.has("site:files")) next.delete("site:processing");
  if (checked && next.has("files:process")) next.add("files:read");
  if (!next.has("files:read")) next.delete("files:process");
  const hadSiteFiles = selected.value.has("site:files");
  if (!hadSiteFiles && next.has("site:files")) {
    savedPersonal = TOKEN_SCOPES.filter((scope) => next.has(scope));
    for (const scope of savedPersonal) next.delete(scope);
  } else if (hadSiteFiles && !next.has("site:files")) {
    for (const scope of savedPersonal) next.add(scope);
  }
  if (checked && next.has("site:secrets")) next.add("site:configuration");
  if (!next.has("site:configuration")) next.delete("site:secrets");
  scopes.value = [...next];
}
</script>
<template>
  <label class="field">
    {{ t("tokens.preset") }}
    <select v-model="preset" class="native-select">
      <option value="upload">{{ t("tokens.uploadOnly") }}</option>
      <option value="personal">{{ t("tokens.manageMine") }}</option>
      <option v-if="allowed.length" value="site">
        {{ t("tokens.manageSite") }}
      </option>
      <option value="custom">{{ t("tokens.customPermissions") }}</option>
    </select>
  </label>
  <p v-if="preset === 'site'" role="status" class="text-sm text-warning">
    {{
      selected.has("site:plugins")
        ? t("tokens.ownerGrant")
        : t("tokens.adminGrant")
    }}
  </p>
  <template v-for="group in groups" :key="group.id">
    <fieldset v-if="group.options.length" class="min-w-0">
      <legend class="mb-2 w-full text-sm font-medium">
        <span class="flex items-center justify-between">
          {{ t(`tokens.${group.id}`) }}
          <Button
            v-if="group.id === 'site'"
            type="button"
            variant="link"
            size="xs"
            @click="update(modules, !allModules)"
            >{{
              allModules ? t("tokens.clearModules") : t("tokens.selectModules")
            }}</Button
          >
        </span>
      </legend>
      <p v-if="group.included" class="mb-2 subtle">
        {{ t("tokens.included") }}
      </p>
      <div
        class="grid gap-3"
        :class="
          group.included
            ? 'grid-cols-2 sm:grid-cols-4'
            : { 'sm:grid-cols-2': group.options.length > 1 }
        "
      >
        <label
          v-for="scope in group.options"
          :key="scope"
          class="flex items-start gap-2 text-sm"
          :class="group.included ? 'opacity-60' : 'cursor-pointer'"
        >
          <input
            type="checkbox"
            class="mt-1"
            :value="scope"
            :disabled="group.included"
            :checked="
              selected.has(scope) ||
              (group.included &&
                (scope !== 'files:process' || selected.has('site:processing')))
            "
            @change="update([scope], !selected.has(scope))"
          />
          <span>
            <span class="font-medium">{{ t(`tokens.${scope}`) }}</span>
            <span
              v-if="!group.included"
              class="block text-xs text-muted-foreground"
              >{{ t(`tokens.${scope}.hint`) }}</span
            >
          </span>
        </label>
      </div>
    </fieldset>
    <slot v-if="group.id === 'personal'" />
  </template>
</template>
