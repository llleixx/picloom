<script setup lang="ts">
import { t } from "@/lib/i18n";
import { useMenuDialogFocus } from "@/lib/dialog-focus";
import type { DialogContentEmits, DialogContentProps } from "reka-ui";
import type { HTMLAttributes } from "vue";
import { reactiveOmit } from "@vueuse/core";
import { X } from "lucide-vue-next";
import {
  DialogClose,
  DialogContent,
  DialogOverlay,
  DialogPortal,
  useForwardPropsEmits,
} from "reka-ui";
import { cn } from "@/lib/utils";

const props = withDefaults(
  defineProps<
    DialogContentProps & { class?: HTMLAttributes["class"]; busy?: boolean }
  >(),
  {
    disableOutsidePointerEvents: undefined,
  },
);
const emits = defineEmits<DialogContentEmits>();

const delegatedProps = reactiveOmit(props, "class", "busy");

const forwarded = useForwardPropsEmits(delegatedProps, emits);
const rememberMenuTrigger = useMenuDialogFocus();
</script>

<template>
  <DialogPortal>
    <DialogOverlay
      class="fixed inset-0 z-50 bg-black/60 motion-safe:data-[state=open]:animate-in motion-safe:data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0"
    />
    <DialogContent
      @open-auto-focus="rememberMenuTrigger"
      @escape-key-down="
        (event) => {
          if (busy) event.preventDefault();
        }
      "
      @interact-outside="
        (event) => {
          if (busy) event.preventDefault();
        }
      "
      v-bind="forwarded"
      :class="
        cn(
          'fixed left-1/2 top-1/2 z-50 grid grid-cols-1 max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg overflow-y-auto -translate-x-1/2 -translate-y-1/2 gap-4 rounded-lg border bg-background p-6 shadow-lg duration-200 motion-safe:data-[state=open]:animate-in motion-safe:data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[state=closed]:slide-out-to-left-1/2 data-[state=closed]:slide-out-to-top-[48%] data-[state=open]:slide-in-from-left-1/2 data-[state=open]:slide-in-from-top-[48%]',
          props.class,
        )
      "
    >
      <slot />

      <DialogClose
        :disabled="busy"
        :aria-label="t('ui.close')"
        class="absolute right-1 top-1 inline-flex size-10 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
      >
        <X class="w-4 h-4" />
        <span class="sr-only">{{ t("ui.close") }}</span>
      </DialogClose>
    </DialogContent>
  </DialogPortal>
</template>
