<script setup lang="ts">
import { ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import {
  DialogRoot,
  DialogPortal,
  DialogOverlay,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DropdownMenuRoot,
  DropdownMenuTrigger,
  DropdownMenuPortal,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuItemIndicator,
} from "reka-ui";
import {
  Check,
  Ellipsis,
  Maximize,
  Minimize,
  Minus,
  Plus,
  Scan,
  X,
} from "lucide-vue-next";
import ActionMenuItem from "@/components/ActionMenuItem.vue";
import { t } from "@/lib/i18n";
import type ImageViewport from "./ImageViewport.vue";

const props = defineProps<{
  title: string;
  subtitle?: string;
  viewport?: InstanceType<typeof ImageViewport>;
}>();
const emit = defineEmits<{ fit: []; shortcut: [event: KeyboardEvent] }>();
const router = useRouter(),
  route = useRoute();
const background = ref<"dark" | "light" | "checker">("dark");
const minimal = ref(false);
const closeButton = ref<HTMLButtonElement>(),
  showButton = ref<HTMLButtonElement>();
watch(
  minimal,
  (hidden) => {
    (hidden ? showButton : closeButton).value?.focus({ preventScroll: true });
  },
  { flush: "post" },
);

function close() {
  if (history.state?.viewer) router.back();
  else
    void router.replace({
      query: {
        ...route.query,
        viewer: undefined,
        at: undefined,
        compare: undefined,
      },
    });
}

function keydown(event: KeyboardEvent) {
  if (event.altKey || event.defaultPrevented) return;
  switch (event.key) {
    case "+":
    case "=":
      props.viewport?.zoomBy(1.25);
      break;
    case "-":
      props.viewport?.zoomBy(0.8);
      break;
    case "0":
      emit("fit");
      break;
    case "1":
      props.viewport?.actual();
      break;
    case "h":
      minimal.value = !minimal.value;
      break;
    default:
      emit("shortcut", event);
      return;
  }
  event.preventDefault();
}
</script>
<template>
  <DialogRoot :open="true" @update:open="close">
    <DialogPortal>
      <DialogOverlay class="fixed inset-0 z-50 bg-black" />
      <DialogContent
        class="viewer dark fixed inset-0 z-50 flex h-dvh flex-col overflow-hidden text-foreground"
        data-testid="image-viewer"
        @keydown="keydown"
      >
        <header
          class="flex min-w-0 items-center gap-1 px-2 sm:gap-x-3 sm:px-4"
          :class="[
            minimal && 'hidden!',
            $slots.modes && 'max-[860px]:flex-wrap',
          ]"
        >
          <button
            ref="closeButton"
            class="tool"
            :aria-label="t('ui.close')"
            :title="t('ui.close')"
            @click="close"
          >
            <X />
          </button>
          <div aria-live="polite" aria-atomic="true" class="min-w-0 flex-1">
            <DialogTitle
              class="truncate text-sm font-semibold"
              :title="title"
              >{{ title }}</DialogTitle
            >
            <DialogDescription
              class="truncate text-xs text-muted-foreground tabular-nums"
              >{{ subtitle }}</DialogDescription
            >
          </div>
          <div
            v-if="$slots.modes"
            class="flex justify-center max-[860px]:order-last max-[860px]:w-full"
          >
            <slot name="modes" />
          </div>
          <div class="flex items-center">
            <button
              class="tool"
              :aria-label="t('viewer.zoomOut')"
              :title="t('viewer.zoomOut')"
              @click="viewport?.zoomBy(0.8)"
            >
              <Minus />
            </button>
            <button
              class="tool min-w-12 text-xs font-medium tabular-nums"
              :aria-label="t('viewer.actual')"
              :title="t('viewer.actual')"
              data-testid="zoom-percent"
              @click="viewport?.actual()"
            >
              {{ viewport?.percent ? viewport.percent + "%" : "…" }}
            </button>
            <button
              class="tool"
              :aria-label="t('viewer.zoomIn')"
              :title="t('viewer.zoomIn')"
              @click="viewport?.zoomBy(1.25)"
            >
              <Plus />
            </button>
            <button
              class="tool max-sm:hidden!"
              :aria-label="t('viewer.fit')"
              :title="t('viewer.fit')"
              @click="emit('fit')"
            >
              <Scan />
            </button>
          </div>
          <slot name="tools" />
          <DropdownMenuRoot>
            <DropdownMenuTrigger
              class="tool"
              :aria-label="t('viewer.more')"
              :title="t('viewer.more')"
              ><Ellipsis
            /></DropdownMenuTrigger>
            <DropdownMenuPortal>
              <DropdownMenuContent
                align="end"
                :collision-padding="8"
                :side-offset="5"
                class="dark z-50 max-h-[var(--reka-dropdown-menu-content-available-height)] min-w-48 overflow-auto rounded-lg border bg-background p-1 text-foreground shadow-lg"
              >
                <slot name="options" />
                <ActionMenuItem @select="emit('fit')">{{
                  t("viewer.fit")
                }}</ActionMenuItem>
                <ActionMenuItem @select="viewport?.actual()">{{
                  t("viewer.actual")
                }}</ActionMenuItem>
                <ActionMenuItem @select="minimal = true"
                  ><span class="flex items-center gap-2"
                    ><Maximize :size="15" />{{ t("viewer.hide") }}</span
                  ></ActionMenuItem
                >
                <DropdownMenuLabel
                  class="mt-1 border-t px-2 pt-3 pb-1 text-xs text-muted-foreground"
                  >{{ t("viewer.background") }}</DropdownMenuLabel
                >
                <DropdownMenuRadioGroup v-model="background">
                  <DropdownMenuRadioItem
                    v-for="tone in ['dark', 'light', 'checker'] as const"
                    :key="tone"
                    :value="tone"
                    class="flex cursor-pointer items-center gap-2 rounded px-2 py-2 text-sm outline-none data-[highlighted]:bg-muted"
                  >
                    <span
                      class="size-4 rounded-xs border"
                      :class="
                        tone === 'checker'
                          ? 'checker'
                          : tone === 'light'
                            ? 'bg-white'
                            : 'bg-black'
                      "
                    />
                    {{ t(`viewer.${tone}`) }}
                    <DropdownMenuItemIndicator class="ml-auto text-primary"
                      ><Check :size="15"
                    /></DropdownMenuItemIndicator>
                  </DropdownMenuRadioItem>
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenuPortal>
          </DropdownMenuRoot>
        </header>
        <slot :background="background" :minimal="minimal" />
        <button
          v-if="minimal"
          ref="showButton"
          class="tool absolute top-[max(8px,env(safe-area-inset-top))] right-3 z-10 bg-black/60"
          :aria-label="t('viewer.show')"
          :title="t('viewer.show')"
          @click="minimal = false"
        >
          <Minimize />
        </button>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>
<style>
.viewer {
  --viewer-bg: #101315;
  background: var(--viewer-bg);
  padding: env(safe-area-inset-top) env(safe-area-inset-right)
    env(safe-area-inset-bottom) env(safe-area-inset-left);
}
.viewer > header {
  min-height: clamp(3.25rem, 8dvh, 4rem);
}
.viewer .tool {
  display: inline-flex;
  flex: none;
  height: 2.5rem;
  min-width: 2.5rem;
  align-items: center;
  justify-content: center;
  border-radius: 0.5rem;
  color: var(--foreground);
  cursor: pointer;
}
.viewer .tool svg {
  width: 1.125rem;
  height: 1.125rem;
}
.viewer .tool:hover,
.viewer .tool[aria-pressed="true"] {
  background: var(--muted);
}
.viewer :focus-visible {
  outline: 2px solid var(--primary);
  outline-offset: -2px;
}
@media (max-width: 360px) {
  .viewer .tool {
    min-width: 2.125rem;
  }
}
</style>
