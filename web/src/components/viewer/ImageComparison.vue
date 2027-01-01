<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useEventListener } from "@vueuse/core";
import {
  Columns2,
  ChevronsLeftRight,
  Link2,
  Unlink2,
  SplitSquareHorizontal,
  Layers,
} from "lucide-vue-next";
import type { FileView } from "../../../../shared/api";
import type { ProcessingRun } from "../../../../shared/processing";
import { t, formatNumber } from "@/lib/i18n";
import { size } from "@/lib/utils";
import { apiPath } from "@/lib/api-contract";
import ViewerDialog from "./ViewerDialog.vue";
import ImageViewport from "./ImageViewport.vue";
import { fit, type View } from "./geometry";

const props = defineProps<{
  original: FileView;
  preview: NonNullable<ProcessingRun["preview"]>;
  src: string;
}>();
const modes = { slider: SplitSquareHorizontal, side: Columns2, toggle: Layers };
const { width, height } = props.original;
const ratio =
  width && height
    ? (width * props.preview.height) / (height * props.preview.width)
    : 0;
const mode = ref<keyof typeof modes>(
  Math.abs(1 - ratio) < 0.01 ? "slider" : "side",
);
const split = ref(50);
const before = ref<InstanceType<typeof ImageViewport>>(),
  after = ref<InstanceType<typeof ImageViewport>>();
const linked = ref(true);
const active = ref<"original" | "after">("after");
const views = ref({ original: fit, after: fit });
const showOriginal = ref(false),
  held = ref(false);
const toggled = computed(
  () => mode.value === "toggle" && (held.value || showOriginal.value),
);
const current = computed(() =>
  mode.value === "toggle"
    ? toggled.value
      ? "original"
      : "after"
    : active.value,
);
const change = computed(() => {
  const bytes = props.original.byteSize;
  if (!bytes) return "";
  const delta = props.preview.byteSize - bytes;
  if (!delta) return t("viewer.same");
  const percent = formatNumber((Math.abs(delta) * 100) / bytes, {
    maximumFractionDigits: 1,
  });
  return t(delta < 0 ? "viewer.smaller" : "viewer.larger", { percent });
});
function describe(image: FileView | NonNullable<ProcessingRun["preview"]>) {
  const format = image.mimeType
    ?.split("/")[1]
    ?.replace("svg+xml", "svg")
    .toUpperCase();
  return [
    image.width && image.height && image.width + " × " + image.height,
    format,
    size(image.byteSize),
  ]
    .filter(Boolean)
    .join(" · ");
}
function update(side: "original" | "after", view: View) {
  if (linked.value) views.value = { original: view, after: view };
  else views.value[side] = view;
}
function sync() {
  linked.value = !linked.value;
  if (linked.value) update(active.value, views.value[active.value]);
}
watch(mode, () => {
  if (!linked.value) sync();
  active.value = "after";
  held.value = showOriginal.value = false;
});
function shortcut(event: KeyboardEvent) {
  if (mode.value === "toggle" && event.code === "Space") {
    event.preventDefault();
    held.value = true;
  }
}
useEventListener(window, "keyup", (event) => {
  if (event.code === "Space") held.value = false;
});
useEventListener(window, "blur", () => (held.value = false));
</script>

<template>
  <ViewerDialog
    :title="original.logicalKey.split('/').pop()!"
    :subtitle="t('viewer.compare')"
    :viewport="current === 'original' ? before : after"
    @fit="update(current, fit)"
    @shortcut="shortcut"
  >
    <template #modes>
      <div
        role="group"
        :aria-label="t('viewer.mode')"
        class="compare-modes flex items-center gap-0.5 rounded-lg bg-card p-1"
      >
        <button
          v-for="(icon, key) in modes"
          :key="key"
          class="flex h-8 cursor-pointer items-center justify-center gap-2 rounded-md px-3 text-sm text-muted-foreground hover:text-foreground aria-pressed:bg-muted aria-pressed:text-primary"
          :aria-pressed="mode === key"
          @click="mode = key"
        >
          <component :is="icon" :size="16" />{{ t(`viewer.${key}`) }}
        </button>
      </div>
    </template>
    <template #tools>
      <button
        v-if="mode === 'side'"
        :aria-pressed="linked"
        :aria-label="t('viewer.sync')"
        :title="t('viewer.sync')"
        class="tool"
        @click="sync"
      >
        <Link2 v-if="linked" class="text-primary" /><Unlink2 v-else />
      </button>
    </template>
    <template #default="{ background, minimal }">
      <div
        class="comparison relative grid min-h-0 flex-1 overflow-hidden"
        :class="mode"
      >
        <div
          class="pane"
          :class="{
            invisible: mode === 'toggle' && !toggled,
            'pointer-events-none z-10': mode === 'slider',
            active: !linked && current === 'original',
          }"
          :style="
            mode === 'slider'
              ? { clipPath: 'inset(0 ' + (100 - split) + '% 0 0)' }
              : undefined
          "
        >
          <ImageViewport
            relative
            :hold-enabled="mode === 'toggle'"
            ref="before"
            :model-value="views.original"
            :background="background"
            :src="apiPath('previewFile', { id: original.id })"
            :alt="t('manual.original')"
            @update:model-value="update('original', $event)"
            @activate="active = 'original'"
            @error="mode = 'side'"
            @hold="held = $event"
          />
          <span v-if="!minimal" class="caption left-3">{{
            t("manual.original")
          }}</span>
        </div>
        <div
          class="pane"
          :class="{
            invisible: toggled,
            active: !linked && current === 'after',
          }"
        >
          <ImageViewport
            relative
            :hold-enabled="mode === 'toggle'"
            ref="after"
            :model-value="views.after"
            :background="background"
            :src="src"
            :alt="t('manual.after')"
            @update:model-value="update('after', $event)"
            @activate="active = 'after'"
            @error="mode = 'side'"
            @hold="held = $event"
          />
          <span v-if="!minimal" class="caption right-3">{{
            t("manual.after")
          }}</span>
        </div>
        <template v-if="mode === 'slider'">
          <input
            v-model.number="split"
            class="divider absolute top-0 z-20 h-full"
            type="range"
            min="0"
            max="100"
            :aria-label="t('viewer.divider')"
          />
          <span
            class="handle pointer-events-none absolute top-0 z-20 flex h-full w-0.5 items-center justify-center bg-white shadow-md"
            :style="{ left: split + '%' }"
          >
            <span
              class="grid size-10 shrink-0 place-items-center rounded-full bg-white text-black shadow-md"
              ><ChevronsLeftRight :size="20"
            /></span>
          </span>
        </template>
      </div>
      <div
        v-if="!minimal"
        class="flex shrink-0 flex-wrap items-center justify-between gap-x-2 gap-y-1 px-4 py-3 text-xs text-muted-foreground tabular-nums sm:px-6 sm:py-4"
      >
        <div class="min-w-0 flex-1">
          <strong class="block font-medium text-foreground">{{
            t("manual.original")
          }}</strong
          >{{ describe(original) }}
        </div>
        <div
          v-if="mode === 'toggle'"
          class="flex flex-col items-center gap-1 max-sm:order-first max-sm:w-full"
        >
          <button
            class="cursor-pointer rounded-md bg-muted px-3 py-2 text-sm text-foreground"
            :aria-pressed="toggled"
            @click="showOriginal = !showOriginal"
          >
            {{ t(toggled ? "manual.after" : "manual.original") }}
          </button>
          <span>{{ t("viewer.hint") }}</span>
        </div>
        <div class="min-w-0 flex-1 text-right">
          <strong class="block font-medium text-foreground"
            >{{ t("manual.after") }}
            <span class="ml-1 text-primary">{{ change }}</span></strong
          >{{ describe(preview) }}
        </div>
      </div>
    </template>
  </ViewerDialog>
</template>
<style scoped>
.comparison {
  grid-template: minmax(0, 1fr) / minmax(0, 1fr);
}
.pane {
  position: relative;
  min-height: 0;
  min-width: 0;
}
.slider .pane,
.toggle .pane {
  grid-area: 1 / 1;
}
.side {
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 2px;
  background: var(--border);
}
.active::after {
  content: "";
  position: absolute;
  inset: 0;
  border: 2px solid var(--primary);
  pointer-events: none;
}
.caption {
  position: absolute;
  top: 0.75rem;
  padding: 0.25rem 0.625rem;
  border-radius: 0.375rem;
  background: #101315cf;
  color: white;
  pointer-events: none;
  font-size: 0.75rem;
  font-weight: 500;
}
.divider {
  appearance: none;
  left: -20px;
  width: calc(100% + 40px);
  pointer-events: none;
  background: none;
  touch-action: none;
}
.divider::-webkit-slider-thumb {
  appearance: none;
  width: 40px;
  height: 100dvh;
  background: transparent;
  cursor: ew-resize;
  pointer-events: auto;
}
.divider::-moz-range-thumb {
  width: 40px;
  height: 100dvh;
  border: 0;
  background: transparent;
  cursor: ew-resize;
  pointer-events: auto;
}
.divider:focus-visible + .handle span {
  outline: 3px solid var(--primary);
}
@media (orientation: portrait) {
  .side {
    grid-template: repeat(2, minmax(0, 1fr)) / minmax(0, 1fr);
  }
}
@media (max-width: 859px) {
  .compare-modes {
    margin-bottom: 0.5rem;
  }
  .compare-modes button {
    font-size: 0.8125rem;
    padding-inline: 0.625rem;
  }
}
@media (max-width: 359px) {
  .compare-modes svg {
    display: none;
  }
}
</style>
