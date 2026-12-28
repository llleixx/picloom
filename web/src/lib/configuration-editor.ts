import { nextTick, onScopeDispose, reactive, ref, type Ref } from "vue";
import { useDraftGuard } from "./draft-guard";
import { ApiError, errorText, notify } from "./api";
import { t } from "./i18n";

export function useConfigurationEditor<
  T extends { id: string; name: string },
>(options: {
  load: (id: string, signal: AbortSignal, plugin?: string) => T | Promise<T>;
  validate?: (draft: T) => boolean;
  save: (draft: T) => Promise<void | { draft: T; warning: string }>;
  refresh: () => Promise<void>;
}) {
  const draft = ref() as Ref<T | undefined>;
  let controller: AbortController | undefined;
  const open = ref(false),
    saving = ref(false);
  const { leave, close, markClean } = useDraftGuard(
    open,
    saving,
    () => draft.value,
    () => controller?.abort(),
  );
  const editor = reactive({
    open,
    loading: false,
    saving,
    target: "",
    error: "",
    conflict: false,
    fieldErrors: [] as ApiError["fields"],
    leave,
    close,
    save,
    reload,
  });
  let plugin: string | undefined;

  // Take the baseline after plugin controls have populated their defaults.
  async function apply(value: T) {
    draft.value = value;
    await nextTick();
    markClean();
  }

  function edit(id = "", choice?: string) {
    if (editor.saving) return;
    editor.target = id;
    plugin = choice;
    editor.open = true;
    return reload();
  }

  async function reload() {
    if (editor.saving) return;
    controller?.abort();
    controller = new AbortController();
    const { signal } = controller;
    draft.value = undefined;
    markClean();
    editor.loading = true;
    editor.error = "";
    editor.conflict = false;
    editor.fieldErrors = [];
    try {
      const value = await options.load(editor.target, signal, plugin);
      if (signal.aborted) return;
      if (value.id !== editor.target) throw new Error(t("ui.loadFailed"));
      await apply(value);
    } catch (error) {
      if (!signal.aborted) editor.error = errorText(error);
    } finally {
      if (!signal.aborted) editor.loading = false;
    }
  }
  onScopeDispose(() => controller?.abort());

  async function save() {
    const value = draft.value;
    if (
      !editor.open ||
      editor.loading ||
      editor.saving ||
      !value ||
      value.id !== editor.target ||
      options.validate?.(value) === false
    )
      return;
    editor.saving = true;
    editor.error = "";
    editor.fieldErrors = [];
    try {
      const result = await options.save(value);
      // A persisted configuration can still require plugin initialization.
      // Any further save must update the newly assigned ID and version.
      if (result) {
        editor.target = result.draft.id;
        await apply(result.draft);
        editor.error = result.warning;
      } else {
        editor.open = false;
        notify({ key: "ui.saved" });
      }
      await options.refresh();
    } catch (error) {
      editor.error = errorText(error);
      if (error instanceof ApiError) {
        editor.fieldErrors = error.fields;
        if (error.code === "CONFLICT") {
          editor.conflict = true;
          editor.error += t("ui.yourDraftIsPreservedReloadBeforeSaving");
        }
      }
    } finally {
      editor.saving = false;
    }
  }

  return { editor, edit, draft };
}

export type ConfigurationEditor = ReturnType<
  typeof useConfigurationEditor
>["editor"];
