<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useMediaQuery } from "@vueuse/core";
import { useQuery } from "@tanstack/vue-query";
import { onBeforeRouteUpdate, useRouter, useRoute } from "vue-router";
import {
  Check,
  Copy,
  Download,
  Info,
  ChevronLeft,
  ChevronRight,
  PanelBottomClose,
  PanelBottomOpen,
} from "lucide-vue-next";
import { t } from "@/lib/i18n";
import { apiPath } from "@/lib/api-contract";
import { callApi, copy, isAdmin, queryClient } from "@/lib/api";
import { filePage, type GalleryQuery } from "@/lib/library-api";
import ActionMenuItem from "../ActionMenuItem.vue";
import { fit } from "./geometry";
import ViewerDialog from "./ViewerDialog.vue";
import ImageViewport from "./ImageViewport.vue";
import ImageFilmstrip from "./ImageFilmstrip.vue";

const props = defineProps<{
  params: GalleryQuery;
  total: number;
  id: string;
}>();
const router = useRouter(),
  route = useRoute();
const small = useMediaQuery("(max-width: 639px)");
const fromDetail = history.state?.fromDetail;
const start = Number(route.query.at);
const inGallery = Number.isInteger(start) && start >= 0;
const index = ref(inGallery ? Math.min(start, props.total) : 0);
const detached = ref(!inGallery || start >= props.total);
const page = useQuery(() => ({
  ...filePage(props.params, index.value),
  enabled: inGallery,
}));
const item = computed(
  () => page.data.value?.items[index.value % props.params.limit],
);
watch(
  page.data,
  (data) => {
    if (!data || index.value !== Number(route.query.at)) return;
    const position = data.items.findIndex((file) => file.id === props.id);
    const offset = index.value - (index.value % props.params.limit);
    detached.value = position < 0;
    index.value = detached.value
      ? Math.min(index.value, data.total)
      : offset + position;
  },
  { immediate: true },
);
const single = useQuery({
  queryKey: computed(() => ["file", props.id]),
  queryFn: ({ signal }) =>
    callApi("getFile", { params: { id: props.id }, signal }),
  enabled: detached,
});
const file = computed(() => (detached.value ? single.data.value : item.value));
const total = computed(() => page.data.value?.total ?? props.total);
const navigable = computed(
  () => inGallery && total.value > (detached.value ? 0 : 1),
);
const next = computed(() => (detached.value ? index.value : index.value + 1));
const name = computed(
  () => file.value?.logicalKey.split("/").pop() ?? t("ui.imagePreview"),
);
const src = computed(
  () => file.value && apiPath("previewFile", { id: file.value.id }),
);
const viewport = ref<InstanceType<typeof ImageViewport>>();
const view = ref(fit);
const expanded = ref(true);
const copied = ref(false);
const download = ref<HTMLAnchorElement>();

const activeQuery = computed(() => (detached.value ? single : page));

watch(
  [index, file],
  ([position, current]) => {
    if (
      !current ||
      detached.value ||
      (current.id === props.id && position === Number(route.query.at))
    )
      return;
    void router.replace({
      query: { ...route.query, viewer: current.id, at: String(position) },
    });
  },
  { immediate: true },
);
watch(src, () => {
  view.value = fit;
  copied.value = false;
});
function select(position: number) {
  detached.value = false;
  index.value = position;
}
function move(direction: -1 | 1) {
  const target = direction === 1 ? next.value : index.value - 1;
  if (navigable.value && target >= 0 && target < total.value) select(target);
}
function shortcut(event: KeyboardEvent) {
  if (event.altKey || event.metaKey || event.ctrlKey) return;
  if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
    event.preventDefault();
    move(event.key === "ArrowRight" ? 1 : -1);
  }
}
function detailLocation() {
  return {
    replace: true,
    query: {
      ...route.query,
      viewer: undefined,
      at: undefined,
      file: props.id,
      page: detached.value
        ? route.query.page
        : String(Math.floor(index.value / props.params.limit) + 1),
    },
    state: { viewer: false },
  };
}
onBeforeRouteUpdate((to) => {
  if (fromDetail && to.query.file && to.query.file !== props.id)
    return detailLocation();
});
function details() {
  if (fromDetail) router.back();
  else void router.replace(detailLocation());
}
function failed() {
  void queryClient.invalidateQueries({ queryKey: ["files"] });
  void queryClient.invalidateQueries({ queryKey: ["file", props.id] });
}
</script>
<template>
  <ViewerDialog
    :title="name"
    :subtitle="detached ? undefined : index + 1 + ' / ' + total"
    :viewport="viewport"
    @fit="view = fit"
    @shortcut="shortcut"
  >
    <template #tools>
      <div class="flex items-center sm:border-l sm:pl-3">
        <template v-if="file?.status === 'ready' && !viewport?.failed">
          <button
            class="tool max-sm:hidden!"
            :aria-label="t('viewer.copy')"
            :title="t('viewer.copy')"
            @click="copy(file.url, () => (copied = true))"
          >
            <Check v-if="copied" class="text-primary" /><Copy v-else />
          </button>
          <a
            ref="download"
            class="tool max-sm:hidden!"
            :href="src"
            :download="name"
            :aria-label="t('viewer.download')"
            :title="t('viewer.download')"
            ><Download
          /></a>
        </template>
        <button
          v-if="navigable"
          class="tool"
          :aria-label="t(expanded ? 'viewer.collapse' : 'viewer.expand')"
          :title="t(expanded ? 'viewer.collapse' : 'viewer.expand')"
          :aria-expanded="expanded"
          @click="expanded = !expanded"
        >
          <PanelBottomClose v-if="expanded" /><PanelBottomOpen v-else />
        </button>
        <button
          class="tool max-sm:hidden!"
          :disabled="!file"
          :aria-label="t('ui.imageDetails')"
          :title="t('ui.imageDetails')"
          @click="details"
        >
          <Info />
        </button>
      </div>
    </template>
    <template v-if="small" #options>
      <ActionMenuItem :disabled="!file" @select="details">{{
        t("ui.imageDetails")
      }}</ActionMenuItem>
      <template v-if="file?.status === 'ready' && !viewport?.failed">
        <ActionMenuItem @select="copy(file.url)">{{
          t("viewer.copy")
        }}</ActionMenuItem>
        <ActionMenuItem @select="download?.click()">{{
          t("viewer.download")
        }}</ActionMenuItem>
      </template>
    </template>
    <template #default="{ background, minimal }">
      <div class="relative min-h-0 flex-1">
        <ImageViewport
          v-if="
            file &&
            src &&
            (file.status === 'ready' || (isAdmin && file.status === 'blocked'))
          "
          ref="viewport"
          :key="file.id"
          v-model="view"
          :src="src"
          :alt="name"
          :background="background"
          @swipe="move"
          @error="failed"
        />
        <div
          v-else
          class="flex h-full items-center justify-center gap-3 px-14 text-sm"
          role="status"
        >
          <template v-if="activeQuery.isPending.value">{{
            t("ui.loading")
          }}</template>
          <template v-else
            >{{ t("viewer.unavailable")
            }}<button class="tool" @click="activeQuery.refetch()">
              {{ t("ui.retry") }}
            </button></template
          >
        </div>
        <template v-if="!minimal && navigable">
          <button
            v-if="index > 0"
            class="step left-2 sm:left-5"
            :aria-label="t('images.previousImage')"
            @click="move(-1)"
          >
            <ChevronLeft />
          </button>
          <button
            v-if="next < total"
            class="step right-2 sm:right-5"
            :aria-label="t('images.nextImage')"
            @click="move(1)"
          >
            <ChevronRight />
          </button>
        </template>
      </div>
      <ImageFilmstrip
        v-if="!minimal && expanded && navigable"
        class="mx-2 my-1 sm:mx-5 sm:my-2"
        :index="index"
        :detached="detached"
        :params="params"
        :total="total"
        @select="select"
      />
    </template>
  </ViewerDialog>
</template>
<style scoped>
.step {
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
  width: 2.75rem;
  height: 2.75rem;
  display: grid;
  place-items: center;
  background: rgb(24 28 30 / 74%);
  color: white;
  border: 1px solid rgb(255 255 255 / 14%);
  border-radius: 50%;
  cursor: pointer;
}
.step:hover {
  background: var(--muted);
}
</style>
