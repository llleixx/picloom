<script setup lang="ts">
import { useTemplateRef, watch } from "vue";
import { t } from "@/lib/i18n";
import type { ConfigurationEditor } from "@/lib/configuration-editor";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet";
import DiscardChangesDialog from "./DiscardChangesDialog.vue";

const props = defineProps<{
  editor: ConfigurationEditor;
  kind: "sources" | "groups" | "profiles";
  name?: string;
  ready: boolean;
  disabled?: boolean;
}>();

// Keep focus inside a slow editor, without pulling it away from someone
// who has already tabbed to Cancel or Close.
const body = useTemplateRef<HTMLElement>("body");
function focusLoading(event: Event) {
  if (!props.editor.loading || !body.value) return;
  event.preventDefault();
  body.value.focus();
}
watch(
  () => props.editor.loading,
  (loading) => {
    const el = body.value;
    if (!el || !props.editor.open) return;
    if (loading) el.focus();
    else if (document.activeElement === el)
      el.querySelector<HTMLElement>("input, button")?.focus();
  },
  { flush: "post" },
);
</script>
<template>
  <Sheet
    :open="editor.open"
    @update:open="
      (open) => {
        if (!open) editor.close();
      }
    "
  >
    <SheetContent
      @open-auto-focus="focusLoading"
      :busy="editor.saving"
      class="flex w-full flex-col overflow-hidden p-0 sm:max-w-2xl"
    >
      <div class="shrink-0 px-6 pt-6 pr-12">
        <SheetTitle class="break-words">
          {{ t(`configuration.${editor.target ? "edit" : "create"}.${kind}`) }}
          <template v-if="name"> · {{ name }}</template>
        </SheetTitle>
        <SheetDescription>{{
          t("ui.changesApplyToFutureRequests")
        }}</SheetDescription>
      </div>
      <form class="flex min-h-0 flex-1 flex-col" @submit.prevent="editor.save">
        <div ref="body" tabindex="-1" class="editor-body focus:outline-none">
          <p v-if="editor.loading && !ready" class="subtle" role="status">
            {{ t("ui.loading") }}
          </p>
          <fieldset
            v-if="ready"
            :disabled="editor.saving"
            class="min-w-0 space-y-5"
          >
            <slot />
          </fieldset>
          <div v-if="editor.error" class="error-box" role="alert">
            {{ editor.error }}
            <Button
              v-if="!ready || editor.conflict"
              type="button"
              variant="outline"
              size="sm"
              class="mt-3 block"
              :disabled="editor.saving"
              @click="editor.reload"
            >
              {{ t(ready ? "ui.reload" : "ui.retry") }}
            </Button>
          </div>
        </div>
        <div class="editor-footer">
          <Button
            type="button"
            variant="outline"
            :disabled="editor.saving"
            @click="editor.close"
            >{{ t("ui.cancel") }}</Button
          >
          <Button
            v-if="ready"
            type="submit"
            :loading="editor.saving"
            :disabled="editor.loading || editor.saving || disabled"
          >
            {{ t(editor.saving ? "ui.saving" : "ui.save") }}
          </Button>
        </div>
      </form>
    </SheetContent>
  </Sheet>
  <DiscardChangesDialog :leave="editor.leave" />
</template>
