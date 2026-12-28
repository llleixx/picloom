<script setup lang="ts">
import { computed, ref, watch } from "vue";
import type {
  ThemeContext,
  Snapshot,
  OrganizationItem,
  OrganizationKind,
} from "@picloom/theme-sdk";
import { useOrganizationSearch } from "./useOrganizationSearch";
const props = defineProps<{
  context: ThemeContext;
  organization: Snapshot["organization"];
  kind: OrganizationKind;
}>();
const ctx = props.context;
const t = ctx.t;
const {
  field,
  open,
  search,
  composing,
  query,
  offset,
  pending,
  submitSearch,
  hasExactMatch,
} = useOrganizationSearch();
const items = ref<OrganizationItem[]>([]),
  total = ref(0),
  known = ref(new Map<string, string>()),
  error = ref(""),
  retry = ref(0),
  loading = ref(false),
  loadError = ref(""),
  busy = ref(false);
const selected = computed(() =>
  props.kind === "tags"
    ? props.organization.tagIds
    : props.organization.collectionIds,
);
const selectedItems = computed(() =>
  selected.value.map((id) => ({ id, name: known.value.get(id) ?? id })),
);
const canCreate = computed(
  () =>
    open.value &&
    !loading.value &&
    !pending.value &&
    !busy.value &&
    !loadError.value &&
    !!query.value &&
    selected.value.length < 100 &&
    !hasExactMatch(items.value),
);
watch(search, () => (error.value = ""));
watch([open, query, offset, retry], async (_, __, onCleanup) => {
  if (!open.value) return;
  let current = true;
  onCleanup(() => {
    current = false;
  });
  loading.value = true;
  loadError.value = "";
  error.value = "";
  try {
    const result = await ctx.organization.list(props.kind, {
      q: query.value,
      limit: 50,
      offset: offset.value,
    });
    if (!current) return;
    items.value = result.items;
    total.value = result.total;
    for (const item of items.value) known.value.set(item.id, item.name);
  } catch (e) {
    if (current) loadError.value = e instanceof Error ? e.message : String(e);
  } finally {
    if (current) loading.value = false;
  }
});
function toggle(id: string) {
  const value = selected.value.includes(id)
    ? selected.value.filter((item) => item !== id)
    : selected.value.length < 100
      ? [...selected.value, id]
      : [...selected.value];
  ctx.organization.select({
    ...props.organization,
    [props.kind === "tags" ? "tagIds" : "collectionIds"]: value,
  });
}
async function create() {
  if (!canCreate.value) return;
  busy.value = true;
  error.value = "";
  try {
    const item = await ctx.organization.create(props.kind, query.value);
    known.value.set(item.id, item.name);
    if (!selected.value.includes(item.id)) toggle(item.id);
    search.value = "";
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
  } finally {
    busy.value = false;
  }
}
defineExpose({ selectedItems, toggle });
</script>
<template>
  <fieldset ref="field" class="organization-picker" :disabled="busy">
    <legend>
      {{
        t(kind === "tags" ? "organization.tags" : "organization.collections")
      }}
    </legend>
    <div class="organization-search">
      <input
        v-model="search"
        :placeholder="t('organization.search')"
        :aria-label="
          t(
            kind === 'tags'
              ? 'organization.searchTags'
              : 'organization.searchCollections',
          )
        "
        enterkeyhint="search"
        @compositionstart="composing = true"
        @compositionend="composing = false"
        @keydown.enter="submitSearch"
      /><button type="button" :disabled="!canCreate" @click="create">
        {{ t("organization.create") }}
      </button>
    </div>
    <p v-if="loading || pending" role="status">{{ t("ui.loading") }}</p>
    <p v-else-if="loadError" role="alert">
      {{ loadError }}
      <button type="button" @click="retry++">{{ t("ui.retry") }}</button>
    </p>
    <p v-else-if="!items.length" role="status">
      {{
        t(
          query
            ? "organization.noMatches"
            : kind === "tags"
              ? "organization.noTags"
              : "organization.noCollections",
        )
      }}
    </p>
    <div v-else class="organization-options">
      <button
        v-for="item in items"
        :key="item.id"
        type="button"
        :aria-pressed="selected.includes(item.id)"
        :disabled="!selected.includes(item.id) && selected.length >= 100"
        @click="toggle(item.id)"
      >
        {{ item.name }}
      </button>
    </div>
    <div
      v-if="!loading && !pending && !loadError && total > 50"
      class="organization-search"
    >
      <button type="button" :disabled="offset === 0" @click="offset -= 50">
        {{ t("organization.previous") }}</button
      ><span>{{ offset + 1 }}–{{ offset + items.length }} / {{ total }}</span
      ><button
        type="button"
        :disabled="offset + 50 >= total"
        @click="offset += 50"
      >
        {{ t("organization.next") }}
      </button>
    </div>
    <p v-if="error" role="alert">{{ error }}</p>
  </fieldset>
</template>
<style scoped>
.organization-picker {
  min-width: 0;
  font-size: 12px;
}
.organization-picker legend {
  font-weight: 500;
}
.organization-search,
.organization-options {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 6px;
}
.organization-search input {
  flex: 1;
  min-width: 80px;
  border: 1px solid color-mix(in srgb, currentColor 20%, transparent);
  border-radius: 4px;
  padding: 6px;
  background: transparent;
  color: inherit;
}
.organization-picker button {
  border: 1px solid color-mix(in srgb, currentColor 20%, transparent);
  border-radius: 4px;
  padding: 4px 7px;
  cursor: pointer;
  text-align: left;
  overflow-wrap: anywhere;
}
.organization-picker button[aria-pressed="true"] {
  background: color-mix(in srgb, currentColor 12%, transparent);
}
.organization-picker button:disabled {
  opacity: 0.5;
  cursor: default;
}
.organization-options {
  max-height: 96px;
  overflow-y: auto;
}
.organization-picker p {
  margin-top: 6px;
  overflow-wrap: anywhere;
}
</style>
