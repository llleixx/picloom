import { watch } from "vue";
import { injectDialogRootContext } from "reka-ui";

export function useMenuDialogFocus() {
  const dialog = injectDialogRootContext();
  const remember = () => {
    // A selected menu item is removed when its menu closes. Return to the
    // persistent menu trigger instead when the dialog subsequently closes.
    const source =
      dialog.triggerElement.value ??
      (document.activeElement instanceof HTMLElement
        ? document.activeElement
        : undefined);
    const menu = source?.closest('[role="menu"]');
    const triggerId = menu?.getAttribute("aria-labelledby");
    const trigger = triggerId ? document.getElementById(triggerId) : null;
    if (trigger) dialog.triggerElement.value = trigger;
  };
  watch(
    dialog.open,
    (open) => {
      if (open) remember();
    },
    { immediate: true, flush: "sync" },
  );
  return remember;
}
