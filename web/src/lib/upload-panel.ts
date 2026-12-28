import { computed, provide, ref, watch, type InjectionKey } from "vue";
import { useEventListener } from "@vueuse/core";
import { useRoute } from "vue-router";
import { isPendingUpload, libraryUploads, uploads } from "./uploads";

export const openUploadPanelKey: InjectionKey<(collectionId?: string) => void> =
  Symbol("openUploadPanel");

export function useUploadPanel() {
  const route = useRoute();
  const open = ref(false);
  const collectionId = ref<string>();
  const remaining = computed(
    () => libraryUploads.value.filter(isPendingUpload).length,
  );
  provide(openUploadPanelKey, (target) => {
    collectionId.value = target;
    open.value = true;
  });

  // The collection belongs to the launching page. The upload queue does not.
  watch(
    () => route.fullPath,
    () => {
      open.value = false;
      collectionId.value = undefined;
    },
  );

  // Replacements have their own dialog, but also need protection on reload.
  useEventListener(
    () => (uploads.some(isPendingUpload) ? window : null),
    "beforeunload",
    (event) => {
      event.preventDefault();
      event.returnValue = true;
    },
  );

  return { open, collectionId, remaining };
}
