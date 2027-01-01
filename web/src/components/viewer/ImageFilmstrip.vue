<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useElementSize, useMediaQuery } from "@vueuse/core";
import { useQueries } from "@tanstack/vue-query";
import { ImageOff } from "lucide-vue-next";
import { t } from "@/lib/i18n";
import { apiPath } from "@/lib/api-contract";
import { filePage, type GalleryQuery } from "@/lib/library-api";
import ImagePreview from "../ImagePreview.vue";

const props = defineProps<{
  params: GalleryQuery;
  index: number;
  detached: boolean;
  total: number;
}>();
const emit = defineEmits<{ select: [index: number] }>();
const strip = ref<HTMLElement>();
const { width } = useElementSize(strip);
const small = useMediaQuery("(max-width:639px), (max-height:480px)");
const pitch = computed(() => (small.value ? 52 : 66));
const left = ref(props.index * pitch.value);
const track = computed(() => pitch.value * props.total);
watch(
  [width, pitch, () => props.index],
  () => {
    if (!strip.value) return;
    const center = (props.index + 0.5) * pitch.value - width.value / 2;
    strip.value.scrollLeft = Math.max(0, center);
    left.value = strip.value.scrollLeft;
    if (strip.value.contains(document.activeElement))
      strip.value
        .querySelector<HTMLButtonElement>("[aria-current]")
        ?.focus({ preventScroll: true });
  },
  { flush: "post" },
);

const start = computed(() =>
  Math.max(0, Math.floor(left.value / pitch.value) - 2),
);
const end = computed(() =>
  Math.min(
    props.total,
    Math.ceil((left.value + width.value) / pitch.value) + 2,
  ),
);
const firstPage = computed(() => Math.floor(start.value / props.params.limit));
const pages = useQueries({
  queries: computed(() => {
    const { limit } = props.params;
    const count = width.value
      ? Math.ceil(end.value / limit) - firstPage.value
      : 0;
    return Array.from({ length: count }, (_, i) =>
      filePage(props.params, (firstPage.value + i) * limit),
    );
  }),
});
const slots = computed(() =>
  Array.from({ length: end.value - start.value }, (_, i) => {
    const index = start.value + i;
    const { limit } = props.params;
    const page = pages.value[Math.floor(index / limit) - firstPage.value];
    return { index, file: page?.data?.items[index % limit], page };
  }),
);
function wheel(event: WheelEvent) {
  if (Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
  event.preventDefault();
  strip.value!.scrollLeft += event.deltaY * (event.deltaMode === 1 ? 16 : 1);
}
</script>
<template>
  <nav
    ref="strip"
    class="overflow-x-auto overscroll-contain py-2 [scrollbar-width:none]"
    :aria-label="t('viewer.strip')"
    @wheel="wheel"
    @scroll="left = strip!.scrollLeft"
  >
    <div
      class="relative mx-auto"
      :style="{ width: track + 'px', height: pitch - 8 + 'px' }"
    >
      <button
        v-for="{ index: i, file, page } in slots"
        :key="i"
        type="button"
        :aria-current="!detached && i === index ? 'true' : undefined"
        :aria-label="
          i +
          1 +
          ' · ' +
          (file?.logicalKey ?? t(page?.isError ? 'ui.retry' : 'ui.loading'))
        "
        :tabindex="i === index || page?.isError ? 0 : -1"
        :title="file?.logicalKey"
        class="absolute top-0 flex aspect-square h-full cursor-pointer items-center justify-center overflow-hidden rounded-md bg-muted text-muted-foreground"
        :class="
          !detached && i === index
            ? 'ring-2 ring-primary ring-offset-2 ring-offset-(--viewer-bg)'
            : 'opacity-60 hover:opacity-100 focus-visible:opacity-100'
        "
        :style="{ left: i * pitch + 4 + 'px' }"
        :disabled="!page || page.isPending"
        @click="page?.isError ? page.refetch() : emit('select', i)"
      >
        <ImagePreview
          v-if="file?.status === 'ready'"
          thumbnail
          compact
          :src="apiPath('getThumbnail', { id: file.id })"
          alt=""
        >
          <template #fallback><ImageOff :size="18" /></template>
        </ImagePreview>
        <ImageOff v-else-if="file || page?.isError" :size="18" />
      </button>
    </div>
  </nav>
</template>
