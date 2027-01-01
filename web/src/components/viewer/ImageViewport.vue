<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { useElementSize, useEventListener, useTimeoutFn } from "@vueuse/core";
import { ImageOff, LoaderCircle } from "lucide-vue-next";
import { Button } from "@/components/ui/button";
import { t } from "@/lib/i18n";
import { fit, layout, type Size, type View } from "./geometry";

const props = defineProps<{
  src: string;
  alt: string;
  background: "dark" | "light" | "checker";
  relative?: boolean;
  holdEnabled?: boolean;
}>();
const view = defineModel<View>({ required: true });
const emit = defineEmits<{
  activate: [];
  error: [];
  hold: [active: boolean];
  swipe: [direction: -1 | 1];
}>();

const viewport = ref<HTMLElement>(),
  image = ref<HTMLImageElement>();
const size = ref<Size>(),
  failed = ref(false),
  attempt = ref(0);
const { width, height } = useElementSize(viewport);
const frame = computed(() =>
  size.value && width.value && height.value
    ? layout(
        { width: width.value, height: height.value },
        size.value,
        view.value,
        props.relative ? "relative" : "absolute",
      )
    : undefined,
);
const percent = computed(() => {
  const value = (frame.value?.scale ?? 0) * 100;
  return value < 1 ? Number(value.toPrecision(2)) : Math.round(value);
});
function zoomBy(factor: number) {
  if (frame.value) view.value = frame.value.move(factor);
}
function actual() {
  if (frame.value) zoomBy(1 / frame.value.scale);
}
defineExpose({ percent, zoomBy, actual, failed });

watch(image, async (element, _, cleanup) => {
  if (!element) return;
  cancel();
  failed.value = false;
  size.value = undefined;
  let active = true;
  cleanup(() => {
    active = false;
    element.removeAttribute("src");
  });
  try {
    await element.decode();
    if (active)
      size.value = {
        width: element.naturalWidth,
        height: element.naturalHeight,
      };
  } catch {
    if (active) {
      failed.value = true;
      emit("error");
    }
  }
});

function offset(a: MouseEvent, b = a) {
  const rect = viewport.value!.getBoundingClientRect();
  return {
    x: (a.clientX + b.clientX - rect.width) / 2 - rect.left,
    y: (a.clientY + b.clientY - rect.height) / 2 - rect.top,
  };
}
function wheel(event: WheelEvent) {
  emit("activate");
  if (!frame.value) return;
  const delta = event.deltaY * (event.deltaMode === 1 ? 16 : 1);
  view.value = frame.value.move(Math.exp(-delta * 0.002), offset(event));
}

const pointers = new Map<number, PointerEvent>();
let start: PointerEvent | undefined, tap: PointerEvent | undefined;
let holding = false;
const hold = useTimeoutFn(
  () => {
    holding = true;
    emit("hold", true);
  },
  450,
  { immediate: false },
);

function cancel() {
  hold.stop();
  if (holding) emit("hold", false);
  holding = false;
  pointers.clear();
  start = tap = undefined;
}
useEventListener(window, "blur", cancel);
onBeforeUnmount(cancel);

function down(event: PointerEvent) {
  if (event.button !== 0 || pointers.size === 2) return;
  emit("activate");
  viewport.value!.setPointerCapture(event.pointerId);
  pointers.set(event.pointerId, event);
  if (pointers.size === 1) {
    start = event;
    if (props.holdEnabled && event.pointerType === "touch") hold.start();
  } else {
    hold.stop();
    start = tap = undefined;
  }
}
function distance(a: PointerEvent, b: PointerEvent) {
  return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
}
function move(event: PointerEvent) {
  const last = pointers.get(event.pointerId);
  if (!last) return;
  if (start && distance(event, start) > 8) hold.stop();
  pointers.set(event.pointerId, event);
  if (!frame.value) return;
  const other = [...pointers.values()].find((p) => p !== event);
  if (!other && !frame.value.canPan) return;
  const factor = other
    ? distance(event, other) / Math.max(1, distance(last, other))
    : 1;
  view.value = frame.value.move(
    factor,
    offset(last, other),
    offset(event, other),
  );
}
function up(event: PointerEvent) {
  if (!pointers.delete(event.pointerId)) return;
  hold.stop();
  if (holding) {
    cancel();
    return;
  }
  if (!start) return;
  const dx = event.clientX - start.clientX,
    dy = event.clientY - start.clientY;
  const touch = event.pointerType === "touch";
  if (
    touch &&
    !frame.value?.canPan &&
    Math.abs(dx) > Math.max(48, Math.abs(dy) * 1.5)
  )
    emit("swipe", dx < 0 ? 1 : -1);
  if (distance(event, start) > 8 || !frame.value) {
    tap = undefined;
    return;
  }
  if (
    tap?.pointerType === event.pointerType &&
    event.timeStamp - tap.timeStamp < 350 &&
    distance(event, tap) < 32
  ) {
    const factor = touch ? 2.5 : 1 / frame.value.scale;
    view.value =
      "zoom" in view.value && view.value.zoom === 1
        ? frame.value.move(factor, offset(event))
        : fit;
    tap = undefined;
  } else tap = event;
}
</script>

<template>
  <div
    ref="viewport"
    class="relative flex h-full w-full touch-none items-center justify-center overflow-hidden bg-[var(--viewer-bg,#101315)] text-white select-none"
    :class="frame?.canPan && 'cursor-grab active:cursor-grabbing'"
    @wheel.prevent="wheel"
    @pointerdown="down"
    @pointermove="move"
    @pointerup="up"
    @pointercancel="cancel"
    @lostpointercapture="pointers.has($event.pointerId) && cancel()"
  >
    <img
      v-show="frame"
      :key="`${src}:${attempt}`"
      ref="image"
      :src="src"
      :alt="alt"
      :draggable="false"
      decoding="async"
      class="pointer-events-none absolute top-1/2 left-1/2 max-w-none"
      :class="{
        checker: background === 'checker',
        'bg-white': background === 'light',
      }"
      :style="
        frame && {
          width: frame.width + 'px',
          height: frame.height + 'px',
          transform: `translate(${-100 * frame.x}%, ${-100 * frame.y}%)`,
        }
      "
    />
    <div
      v-if="failed"
      role="alert"
      class="flex flex-col items-center gap-2 text-center text-sm"
    >
      <ImageOff aria-hidden="true" />
      {{ t("ui.imageFailedToLoad") }}
      <Button
        variant="secondary"
        size="sm"
        @pointerdown.stop
        @click="attempt++"
        >{{ t("ui.retry") }}</Button
      >
    </div>
    <div v-else-if="!frame" role="status" class="pointer-events-none">
      <LoaderCircle aria-hidden="true" class="motion-safe:animate-spin" />
      <span class="sr-only">{{ t("ui.loading") }}</span>
    </div>
  </div>
</template>
