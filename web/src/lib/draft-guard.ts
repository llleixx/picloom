import { computed, reactive, ref, watch, type Ref } from "vue";
import { useConfirmDialog, useEventListener } from "@vueuse/core";
import { onBeforeRouteLeave, onBeforeRouteUpdate } from "vue-router";

export function useDraftGuard(
  open: Ref<boolean>,
  busy: Ref<boolean>,
  snapshot: () => unknown,
  onDismiss?: () => void,
) {
  const leave = reactive(useConfirmDialog());
  const baseline = ref<string>();
  function markClean(value = snapshot()) {
    baseline.value = JSON.stringify(value);
  }
  const dirty = computed(
    () =>
      open.value &&
      baseline.value !== undefined &&
      JSON.stringify(snapshot()) !== baseline.value,
  );

  async function canLeave() {
    if (!open.value) return true;
    if (busy.value || leave.isRevealed) return false;
    return !dirty.value || !(await leave.reveal()).isCanceled;
  }

  async function close() {
    if (!open.value) return true;
    if (!(await canLeave())) return false;
    onDismiss?.();
    open.value = false;
    return true;
  }

  onBeforeRouteLeave(canLeave);
  onBeforeRouteUpdate(close);
  watch(dirty, (changed, _, onCleanup) => {
    if (!changed) return;
    onCleanup(
      useEventListener(window, "beforeunload", (event) => {
        event.preventDefault();
        event.returnValue = true;
      }),
    );
  });
  return { leave, close, dirty, markClean };
}
