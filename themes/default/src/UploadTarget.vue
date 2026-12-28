<script setup lang="ts">
import { computed, ref, useId, watch } from "vue";
import { ArrowDown, CloudUpload } from "lucide-vue-next";
import type { Upload } from "@picloom/theme-sdk";
import type { defaultTheme } from "../../../shared/default-theme";
type TargetKey = Extract<
  keyof (typeof defaultTheme.messages)["en-US"],
  | `uploads.${string}`
  | "ui.dropImagesHere"
  | "ui.orPasteFromYourClipboard"
  | "ui.chooseFiles"
>;
const props = defineProps<{
  items: readonly Upload[];
  disabled: boolean;
  hint?: string;
  t: (key: TargetKey, params?: Record<string, string | number>) => string;
}>();
const emit = defineEmits<{ add: [files: File[]]; show: [] }>();
const choose = ref<HTMLButtonElement>();
defineExpose({ focus: () => choose.value?.focus() });
const input = ref<HTMLInputElement>();
const dragging = ref(false);
const hints = useId();
const done = computed(() => props.items.filter((i) => i.result).length);
const failed = computed(
  () => props.items.filter((i) => i.status === "failed").length,
);
const cancelled = computed(
  () => props.items.filter((i) => i.status === "cancelled").length,
);
// Report a settled summary instead of announcing every progress tick in every row.
const announcement = ref("");
const summary = computed(() => {
  if (!props.items.length) return "";
  return [
    props.t("uploads.queueStatus", {
      done: done.value,
      count: props.items.length,
    }),
    failed.value && props.t("uploads.queueFailed", { count: failed.value }),
    cancelled.value &&
      props.t("uploads.cancelCount", { count: cancelled.value }),
  ]
    .filter(Boolean)
    .join(", ");
});
watch(summary, (value, _, onCleanup) => {
  const timer = setTimeout(() => {
    announcement.value = value || props.t("uploads.empty");
  }, 350);
  onCleanup(() => clearTimeout(timer));
});
function select(files?: FileList | null) {
  dragging.value = false;
  if (files?.length && !props.disabled) emit("add", Array.from(files));
  if (input.value) input.value.value = "";
}
</script>
<template>
  <div
    class="upload-dropzone"
    :class="[
      dragging ? 'border-primary bg-primary/10' : 'border-border',
      !disabled && 'hover:border-primary',
    ]"
    @dragover.prevent="dragging = !disabled"
    @dragleave.prevent="dragging = false"
    @drop.prevent="select($event.dataTransfer?.files)"
  >
    <div class="absolute top-2 right-2 z-10"><slot /></div>
    <div
      class="px-4 text-center"
      :class="items.length ? 'pt-13 pb-2' : 'pt-12 pb-7 sm:pb-10'"
    >
      <slot v-if="!items.length" name="illustration">
        <CloudUpload
          class="mx-auto mb-3 size-9 text-primary"
          :stroke-width="1.6"
          aria-hidden="true"
        />
      </slot>
      <div :id="hints" :class="items.length > 0 && !dragging && 'sr-only'">
        <p class="text-base font-semibold">
          {{ dragging ? t("uploads.release") : t("ui.dropImagesHere") }}
        </p>
        <p class="mt-1 mb-5 text-sm text-muted-foreground">
          {{ t("ui.orPasteFromYourClipboard") }}
        </p>
      </div>
      <button
        type="button"
        ref="choose"
        class="upload-primary after:absolute after:inset-0 after:rounded-2xl"
        :aria-describedby="hints"
        :disabled="disabled"
        @click="input?.click()"
      >
        {{ t("ui.chooseFiles") }}
      </button>
      <input
        ref="input"
        type="file"
        data-testid="upload-input"
        accept="image/*"
        multiple
        hidden
        @change="select(input?.files)"
      />
      <p
        v-if="hint && !items.length"
        class="mx-auto mt-4 max-w-full text-xs leading-5 text-muted-foreground [overflow-wrap:anywhere]"
      >
        {{ hint }}
      </p>
      <span class="sr-only" role="status" aria-atomic="true">{{
        announcement
      }}</span>
      <div
        v-if="items.length"
        class="mt-1 flex flex-wrap items-center justify-center gap-x-3 text-xs"
      >
        <span class="tabular-nums text-muted-foreground"
          >{{ t("uploads.queueStatus", { done, count: items.length })
          }}<span v-if="failed" class="ml-2 text-destructive">{{
            t("uploads.queueFailed", { count: failed })
          }}</span></span
        >
        <button
          type="button"
          class="relative z-10 inline-flex min-h-9 items-center gap-1 font-medium text-primary hover:underline"
          @click="emit('show')"
        >
          {{ t("uploads.queueLink")
          }}<ArrowDown :size="14" aria-hidden="true" />
        </button>
      </div>
    </div>
  </div>
</template>
