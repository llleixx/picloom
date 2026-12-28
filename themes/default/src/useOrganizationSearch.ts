import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import type { OrganizationItem } from "../../../shared/organization";

/** Keep the picker mounted for its selected chips, but only query an open list. */
export function useOrganizationSearch() {
  const field = ref<HTMLFieldSetElement>();
  const open = ref(false);
  let panel: HTMLDetailsElement | null;
  function updateOpen() {
    open.value = panel?.open ?? true;
  }
  onMounted(() => {
    panel = field.value?.closest("details") ?? null;
    panel?.addEventListener("toggle", updateOpen);
    updateOpen();
  });
  onUnmounted(() => panel?.removeEventListener("toggle", updateOpen));

  const search = ref("");
  const composing = ref(false);
  const query = ref("");
  const offset = ref(0);
  const term = computed(() => search.value.trim().normalize("NFC"));
  const pending = computed(() => composing.value || term.value !== query.value);
  function commit() {
    if (term.value === query.value) return;
    offset.value = 0;
    query.value = term.value;
  }
  watch([term, composing], (_, __, onCleanup) => {
    if (composing.value) return;
    if (!term.value) return commit();
    const timer = setTimeout(commit, 220);
    onCleanup(() => clearTimeout(timer));
  });
  function submitSearch(event: KeyboardEvent) {
    if (event.isComposing || composing.value) return;
    // Only the separate Create button may submit a new name.
    event.preventDefault();
    commit();
  }
  function hasExactMatch(items: readonly OrganizationItem[]) {
    const key = query.value.toLowerCase().normalize("NFC");
    return items.some(
      (item) => item.name.toLowerCase().normalize("NFC") === key,
    );
  }
  return {
    field,
    open,
    search,
    composing,
    query,
    offset,
    pending,
    submitSearch,
    hasExactMatch,
  };
}
