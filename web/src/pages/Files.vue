<script setup lang="ts">
import { mimeLabels } from "../../../shared/upload-messages";
import { t } from "@/lib/i18n";
import { computed, inject, ref, watch } from "vue";
import { useMediaQuery, useTimeoutFn } from "@vueuse/core";
import { useRoute, useRouter } from "vue-router";
import { keepPreviousData, useQuery } from "@tanstack/vue-query";
import {
  Plus,
  History,
  Search,
  Expand,
  LayoutGrid,
  List,
  Image,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Check,
  Copy,
  X,
  Tag,
  Folder,
} from "lucide-vue-next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import ActionMenu from "@/components/ActionMenu.vue";
import ActionMenuItem from "@/components/ActionMenuItem.vue";
import type { FileView } from "../../../shared/api";
import {
  callApi,
  isAdmin,
  errorText,
  errorMessage,
  copy,
  queryClient,
  session,
} from "@/lib/api";
import { date, size, statuses, fileStatus } from "@/lib/utils";
import ImagePreview from "@/components/ImagePreview.vue";
import ImageFilters from "@/components/ImageFilters.vue";
import {
  DropdownMenuRoot,
  DropdownMenuTrigger,
  DropdownMenuPortal,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuItemIndicator,
} from "reka-ui";
import { openUploadPanelKey } from "@/lib/upload-panel";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  copyFormats,
  copyPreferences,
  formatLink,
  type CopyFormat,
} from "@/lib/link-formats";
import { dateBoundary, localDate } from "@/lib/date-range";
import DeleteScope from "@/components/DeleteScope.vue";
import OrganizationOwner from "@/components/OrganizationOwner.vue";
import OrganizationPicker from "@/components/OrganizationPicker.vue";
import OrganizationEditor from "@/components/OrganizationEditor.vue";
import { apiPath } from "@/lib/api-contract";
import { filePage, removeFiles, type GalleryQuery } from "@/lib/library-api";
import ProcessingSheet from "@/components/ProcessingSheet.vue";
import ProcessingHistorySheet from "@/components/ProcessingHistorySheet.vue";
import {
  isProcessing,
  onImagesProcessed,
  useProcessingHistory,
} from "@/lib/processing";
import ImageViewer from "@/components/viewer/ImageViewer.vue";
import FileDetail from "@/components/FileDetail.vue";
const processingFiles = ref<FileView[]>();
const { data: recentRuns } = useProcessingHistory();
const attentionCount = computed(
  () =>
    recentRuns.value?.items.filter(
      (run) =>
        isProcessing(run) ||
        run.status === "partial" ||
        run.status === "failed",
    ).length ?? 0,
);
const historyHint = computed(() =>
  attentionCount.value && recentRuns.value
    ? t("manual.recent", {
        count: attentionCount.value,
        total: recentRuns.value.items.length,
      })
    : undefined,
);
const pageSizes = [24, 48, 96] as const;
type PageSize = (typeof pageSizes)[number];
function readPageSize(): PageSize {
  try {
    const raw = Number(localStorage.getItem("filePageSize"));
    if (raw === 24 || raw === 48 || raw === 96) return raw;
  } catch {}
  return 24;
}
const pageSize = ref<PageSize>(readPageSize());
const route = useRoute(),
  router = useRouter();
const openUploadPanel = inject(openUploadPanelKey)!;
const collectionId = computed(() =>
  typeof route.query.collection === "string" ? route.query.collection : "",
);
const collection = useQuery({
  queryKey: computed(() => ["organization", "collection", collectionId.value]),
  enabled: computed(() => !!collectionId.value),
  queryFn: () =>
    callApi("getCollection", { params: { id: collectionId.value } }),
});
type ImageScope = "mine" | "all";
const rememberedScope = ref<ImageScope>("mine");
const scopePreferenceKey = computed(
  () => `imageScope:${session.value?.user.id ?? ""}`,
);
watch(
  scopePreferenceKey,
  (key) => {
    try {
      rememberedScope.value =
        localStorage.getItem(key) === "all" ? "all" : "mine";
    } catch {
      rememberedScope.value = "mine";
    }
  },
  { immediate: true },
);
const imageScope = computed<ImageScope>(() => {
  if (!isAdmin.value) return "mine";
  if (route.query.scope === "mine" || route.query.scope === "all")
    return route.query.scope;
  if (route.query.source) return "all";
  if (typeof route.query.owner === "string" && route.query.owner)
    return ["me", session.value?.user.id].includes(route.query.owner)
      ? "mine"
      : "all";
  if (collection.data.value)
    return collection.data.value.ownerId === session.value?.user.id
      ? "mine"
      : "all";
  return rememberedScope.value;
});
const allImages = computed(() => imageScope.value === "all");
watch(
  [scopePreferenceKey, () => route.query.scope],
  ([key, scope]) => {
    if (!isAdmin.value || (scope !== "mine" && scope !== "all")) return;
    rememberedScope.value = scope;
    try {
      localStorage.setItem(key, scope);
    } catch {}
  },
  { immediate: true },
);
const imageOwner = computed({
  get: () => {
    if (!allImages.value) return "me";
    const owner = route.query.owner;
    return typeof owner === "string" && owner
      ? owner
      : (collection.data.value?.ownerId ?? "all");
  },
  set: (value: string) => {
    const mine = value === "me" || value === session.value?.user.id;
    update({
      scope: mine ? "mine" : "all",
      owner: mine || value === "all" ? undefined : value,
      source: mine ? undefined : sourceId.value || undefined,
      tag: undefined,
      tagMode: undefined,
      collection: undefined,
      untagged: undefined,
      uncollected: undefined,
    });
  },
});
const tagPicker = ref<InstanceType<typeof OrganizationPicker>>();
const sources = useQuery({
  queryKey: ["storage-sources"],
  enabled: allImages,
  queryFn: () => callApi("listStorageSources", {}),
});
const sourceId = computed(() =>
  allImages.value && typeof route.query.source === "string"
    ? route.query.source
    : "",
);
const deleteWhole = ref(false),
  includeLast = ref(true),
  removalMode = ref<"delete" | "detach">("delete");
const canUpload = computed(
  () =>
    !collectionId.value ||
    collection.data.value?.ownerId === session.value?.user.id,
);
const filterOwner = computed(() => {
  if (!allImages.value) return undefined;
  if (collection.data.value) return collection.data.value.ownerId;
  const owner = route.query.owner;
  if (owner === "guest") return null;
  if (owner === "me") return undefined;
  return typeof owner === "string" && owner ? owner : null;
});
const tagFilters = computed({
  get: () =>
    (Array.isArray(route.query.tag)
      ? route.query.tag
      : route.query.tag
        ? [route.query.tag]
        : []
    ).filter((id): id is string => typeof id === "string"),
  set: (value) =>
    update({ tag: value.length ? value : undefined, untagged: undefined }),
});
const collectionFilter = computed({
  get: () => (collectionId.value ? [collectionId.value] : []),
  set: (value) => update({ collection: value[0], uncollected: undefined }),
});
const organizing = ref(false);
const sameOwner = computed(
  () =>
    checked.value.size > 0 &&
    [...checked.value.values()].every((file) => file.ownerId !== null) &&
    new Set([...checked.value.values()].map((file) => file.ownerId)).size === 1,
);
const mode = ref(localStorage.getItem("fileView") === "list" ? "list" : "grid");
watch(mode, (value) => localStorage.setItem("fileView", value));
const page = computed(() => {
  const n = Number(route.query.page ?? 1);
  return Number.isSafeInteger(n) && n > 0 ? n : 1;
});
const status = computed(() =>
  typeof route.query.status === "string" ? route.query.status : "ready",
);
const mime = computed(() =>
  typeof route.query.mimeType === "string" ? route.query.mimeType : "",
);
const appliedSearch = computed(() =>
  typeof route.query.q === "string" ? route.query.q : "",
);
const search = ref(appliedSearch.value);
const searchForm = ref<HTMLFormElement>();
watch(appliedSearch, (q) => (search.value = q));
function clearSearch() {
  search.value = "";
  if (appliedSearch.value) update({ q: undefined });
  searchForm.value?.querySelector("input")?.focus();
}
const params = computed(() => {
  const query: GalleryQuery = {
    limit: pageSize.value,
    offset: (page.value - 1) * pageSize.value,
    source: sourceId.value || undefined,
    status: status.value === "all" ? undefined : status.value,
    mimeType: mime.value || undefined,
    q: appliedSearch.value || undefined,
    tag: tagFilters.value,
    tagMode: route.query.tagMode === "any" ? "any" : undefined,
    untagged: route.query.untagged === "true" || undefined,
    collection: collectionId.value || undefined,
    uncollected: route.query.uncollected === "true" || undefined,
    sort: route.query.sort === "size" ? "size" : undefined,
    order: route.query.order === "asc" ? "asc" : "desc",
  };
  if (isAdmin.value) {
    if (!allImages.value) query.owner = "me";
    else if (typeof route.query.owner === "string" && route.query.owner)
      query.owner = route.query.owner;
  }
  try {
    query.createdFrom = dateBoundary(String(route.query.from ?? ""));
    query.createdBefore = dateBoundary(String(route.query.to ?? ""), true);
  } catch {
    // Invalid dates must not silently widen the query.
    query.createdFrom = Number.NaN;
  }
  return query;
});
const files = useQuery<{ items: FileView[]; total: number }>(() => ({
  ...filePage(params.value),
  placeholderData: keepPreviousData,
  refetchInterval: (query) =>
    sourceId.value && query.state.data?.items.some((f) => f.backgroundPending)
      ? 2000
      : false,
}));
const emptySearch = computed(
  () =>
    !!appliedSearch.value &&
    !files.isPlaceholderData.value &&
    files.data.value?.total === 0,
);
function update(values: Record<string, string | string[] | undefined>) {
  return router.push({
    query: {
      ...route.query,
      ...(isAdmin.value ? { scope: imageScope.value } : {}),
      page: undefined,
      file: undefined,
      ...values,
    },
  });
}
const viewing = computed(() =>
  typeof route.query.viewer === "string" ? route.query.viewer : "",
);
const historyScope = computed(() =>
  typeof route.query.history === "string" ? route.query.history : "",
);
const selected = computed<string>((previous) => {
  if (viewing.value) return previous ?? "";
  return typeof route.query.file === "string" ? route.query.file : "";
});
const range = computed(() => String(route.query.range ?? "all"));
const from = ref(String(route.query.from ?? "")),
  to = ref(String(route.query.to ?? "")),
  dateError = ref("");
watch(
  () => [route.query.from, route.query.to],
  () => {
    from.value = String(route.query.from ?? "");
    to.value = String(route.query.to ?? "");
    dateError.value = "";
  },
);
function chooseRange(value: string) {
  if (value === "custom") {
    update({ range: value });
    return;
  }
  if (value === "all") {
    update({ range: undefined, from: undefined, to: undefined });
    return;
  }
  const end = new Date(),
    start = new Date(end);
  start.setDate(start.getDate() - (Number(value) - 1));
  update({ range: value, from: localDate(start), to: localDate(end) });
}
function applyDates() {
  try {
    const a = dateBoundary(from.value),
      b = dateBoundary(to.value, true);
    if (a !== undefined && b !== undefined && a >= b) throw new Error();
    update({
      range: "custom",
      from: from.value || undefined,
      to: to.value || undefined,
    });
    dateError.value = "";
  } catch {
    dateError.value = t("images.invalidDates");
  }
}
type FilterChip = {
  key: string;
  label: string;
  icon?: "tag" | "collection";
  remove: () => void;
};
const filterChips = computed(() => {
  const chips: FilterChip[] = [];
  if (mime.value)
    chips.push({
      key: "mime",
      label:
        mime.value === "image/svg+xml"
          ? "SVG"
          : mime.value.replace("image/", "").toUpperCase(),
      remove: () => update({ mimeType: undefined }),
    });
  if (route.query.from || route.query.to) {
    const label =
      range.value === "1"
        ? t("images.today")
        : range.value === "7"
          ? t("images.last7")
          : range.value === "30"
            ? t("images.last30")
            : `${route.query.from ?? "…"} – ${route.query.to ?? "…"}`;
    chips.push({ key: "time", label, remove: () => chooseRange("all") });
  }
  for (const id of tagFilters.value)
    chips.push({
      key: `tag:${id}`,
      icon: "tag",
      label:
        tagPicker.value?.selectedItems.find((item) => item.id === id)?.name ??
        id,
      remove: () => {
        tagFilters.value = tagFilters.value.filter((value) => value !== id);
      },
    });
  if (tagFilters.value.length > 1 && route.query.tagMode === "any")
    chips.push({
      key: "tagMode",
      label: t("organization.anyTag"),
      remove: () => update({ tagMode: undefined }),
    });
  if (collectionId.value)
    chips.push({
      key: "collection",
      icon: "collection",
      label: collection.data.value?.name ?? collectionId.value,
      remove: () => update({ collection: undefined }),
    });
  if (route.query.untagged === "true")
    chips.push({
      key: "untagged",
      label: t("organization.untagged"),
      remove: () => update({ untagged: undefined }),
    });
  if (route.query.uncollected === "true")
    chips.push({
      key: "uncollected",
      label: t("organization.uncollected"),
      remove: () => update({ uncollected: undefined }),
    });
  if (sourceId.value)
    chips.push({
      key: "source",
      label: `${t("replicas.source")}: ${sources.data.value?.find((source) => source.id === sourceId.value)?.name ?? sourceId.value}`,
      remove: () => update({ source: undefined }),
    });
  if (route.query.sort === "size")
    chips.push({
      key: "size",
      label: t("statistics.largeFiles"),
      remove: () => update({ sort: undefined }),
    });
  if (route.query.order === "asc")
    chips.push({
      key: "order",
      label: t("organization.oldest"),
      remove: () => update({ order: undefined }),
    });
  return chips;
});
function resetFilters() {
  update({
    mimeType: undefined,
    range: undefined,
    from: undefined,
    to: undefined,
    tag: undefined,
    tagMode: undefined,
    collection: undefined,
    untagged: undefined,
    uncollected: undefined,
    source: undefined,
    order: undefined,
    sort: undefined,
  });
}
const checked = ref(new Map<string, FileView>()),
  bulkBusy = ref(false),
  confirmDelete = ref(false);
const compactSelection = useMediaQuery(
  "(max-width: 639px), (max-height: 36rem)",
);
const removeLabel = computed(() =>
  t(sourceId.value ? "images.deleteSelectedReplicas" : "images.deleteSelected"),
);
function openRemoval() {
  deleteWhole.value = false;
  includeLast.value = true;
  removalMode.value = "delete";
  confirmDelete.value = true;
}
const failures = ref<Array<{ id: string; name: string; error: string }>>([]),
  acceptedCount = ref<number | null>(null),
  keptCount = ref(0);
const resultScope = ref({
  mode: "delete" as "delete" | "detach",
  replica: false,
  count: 0,
});
const bulkReplica = computed(() => !!sourceId.value && !deleteWhole.value);
const bulkTitle = computed(() => {
  const selection = bulkBusy.value
    ? resultScope.value
    : {
        mode: removalMode.value,
        replica: bulkReplica.value,
        count: checked.value.size,
      };
  return t(
    selection.mode === "detach"
      ? selection.replica
        ? "images.detachReplicasTitle"
        : "images.detachImagesTitle"
      : selection.replica
        ? "images.deleteReplicasTitle"
        : "images.deleteImagesTitle",
    { count: selection.count },
  );
});
const resultSummary = computed(() =>
  t(
    resultScope.value.mode === "detach"
      ? resultScope.value.replica
        ? "images.detachedReplicasSummary"
        : "images.detachedImagesSummary"
      : resultScope.value.replica
        ? "images.deletedReplicasSummary"
        : "images.deletedImagesSummary",
    {
      accepted: acceptedCount.value ?? 0,
      kept: keptCount.value,
      failed: failures.value.length,
    },
  ),
);
const unselectable = (file: FileView) =>
  ["deleting", "delete_failed", "deleted"].includes(file.status);
const checkboxDisabled = (file: FileView) =>
  bulkBusy.value || unselectable(file);
const selectable = computed(
  () => files.data.value?.items.filter((f) => !unselectable(f)) ?? [],
);
const allChecked = computed(
  () =>
    !!selectable.value.length &&
    selectable.value.every((f) => checked.value.has(f.id)),
);
const lastToggledId = ref<string | null>(null);
onImagesProcessed((items) => {
  if (historyScope.value) {
    const currentId = (id: string) =>
      items.find((item) => item.fileId === id)?.currentFileId ?? id;
    const file = currentId(selected.value);
    const history = currentId(historyScope.value);
    if (file !== selected.value || history !== historyScope.value)
      void router.replace({
        query: { ...route.query, file: file || undefined, history },
      });
  }
  for (const item of items) {
    if (
      item.fileId === item.currentFileId &&
      item.error !== "PROCESSING_CHANGED" &&
      item.error !== "NOT_FOUND"
    )
      continue;
    checked.value.delete(item.fileId);
    if (lastToggledId.value === item.fileId) lastToggledId.value = null;
  }
});
let pendingShift = false;
function onCheckboxClick(file: FileView, event: MouseEvent) {
  if (!checkboxDisabled(file) && event.isTrusted) pendingShift = event.shiftKey;
}
function toggle(file: FileView) {
  const shift = pendingShift;
  pendingShift = false;
  const nextSelected = !checked.value.has(file.id);
  const items = files.data.value?.items ?? [];
  if (shift && lastToggledId.value) {
    const anchorIndex = items.findIndex((f) => f.id === lastToggledId.value);
    const currentIndex = items.findIndex((f) => f.id === file.id);
    if (anchorIndex >= 0 && currentIndex >= 0) {
      const start = Math.min(anchorIndex, currentIndex),
        end = Math.max(anchorIndex, currentIndex);
      for (let i = start; i <= end; i++) {
        const item = items[i]!;
        if (unselectable(item)) continue;
        if (nextSelected) checked.value.set(item.id, item);
        else checked.value.delete(item.id);
      }
      lastToggledId.value = file.id;
      return;
    }
  }
  if (nextSelected) checked.value.set(file.id, file);
  else checked.value.delete(file.id);
  lastToggledId.value = file.id;
}
function clearSelection() {
  checked.value.clear();
  lastToggledId.value = null;
}
function togglePage() {
  const remove = allChecked.value;
  for (const file of selectable.value) {
    if (remove) checked.value.delete(file.id);
    else checked.value.set(file.id, file);
  }
}
watch([page, pageSize], () => {
  lastToggledId.value = null;
});
watch(
  [
    () => imageScope.value,
    () => JSON.stringify(tagFilters.value),
    () => route.query.collection,
    () => route.query.untagged,
    () => route.query.uncollected,
    () => route.query.owner,
    () => route.query.source,
    () => status.value,
    () => mime.value,
    () => route.query.q,
    () => route.query.from,
    () => route.query.to,
  ],
  () => {
    clearSelection();
    failures.value = [];
    acceptedCount.value = null;
  },
);
watch(
  () => files.data.value?.items,
  (items) => {
    for (const item of items ?? [])
      if (checked.value.has(item.id)) {
        if (unselectable(item)) checked.value.delete(item.id);
        else checked.value.set(item.id, item);
      }
  },
);
const totalPages = computed(() =>
  Math.max(1, Math.ceil((files.data.value?.total ?? 0) / pageSize.value)),
);
const paginationItems = computed<
  Array<number | "ellipsis-start" | "ellipsis-end">
>(() => {
  const total = totalPages.value;
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const current = Math.min(total, Math.max(1, page.value));
  if (current <= 4) return [1, 2, 3, 4, 5, "ellipsis-end", total];
  if (current >= total - 3)
    return [
      1,
      "ellipsis-start",
      total - 4,
      total - 3,
      total - 2,
      total - 1,
      total,
    ];
  return [
    1,
    "ellipsis-start",
    current - 1,
    current,
    current + 1,
    "ellipsis-end",
    total,
  ];
});
const jumpInput = ref<string | number>("");
async function changePageSize(value: number) {
  if (value !== 24 && value !== 48 && value !== 96) return;
  if (pageSize.value === value) return;
  try {
    localStorage.setItem("filePageSize", String(value));
  } catch {}
  if (route.query.page !== undefined || route.query.file !== undefined)
    await update({ page: undefined });
  pageSize.value = value;
}
function goToPage(target: number) {
  const clamped = Math.min(totalPages.value, Math.max(1, Math.trunc(target)));
  if (clamped !== page.value) update({ page: String(clamped) });
}
function submitJumpPage() {
  const raw = String(jumpInput.value).trim();
  if (!raw) return;
  const parsed = Number(raw);
  jumpInput.value = "";
  if (!Number.isFinite(parsed)) return;
  goToPage(parsed);
}
watch(
  [() => files.data.value, () => files.isPlaceholderData.value],
  ([data, isPlaceholder]) => {
    if (data && !isPlaceholder && page.value > totalPages.value)
      update({ page: String(totalPages.value) });
  },
);
const copyable = computed(() =>
  [...checked.value.values()].filter((f) => f.status === "ready"),
);
function setCopyFormat(format: unknown) {
  copyPreferences.format = format as CopyFormat;
}
const copiedId = ref("");
const { start: clearCopied } = useTimeoutFn(() => (copiedId.value = ""), 1800, {
  immediate: false,
});
function quickCopy(file: FileView) {
  copiedId.value = "";
  void copy(formatLink(file.url, copyPreferences.format), () => {
    copiedId.value = file.id;
    clearCopied();
  });
}
function copySelected() {
  void copy(
    copyable.value
      .map((f) => formatLink(f.url, copyPreferences.format))
      .join("\n"),
  );
}
async function deleteSelected() {
  if (bulkBusy.value) return;
  bulkBusy.value = true;
  failures.value = [];
  acceptedCount.value = 0;
  keptCount.value = 0;
  const submission = {
    mode: removalMode.value,
    sourceId: sourceId.value && !deleteWhole.value ? sourceId.value : "",
    includeLast: includeLast.value,
  };
  resultScope.value = {
    mode: submission.mode,
    replica: !!submission.sourceId,
    count: checked.value.size,
  };
  const targets = [...checked.value.values()];
  try {
    for (let i = 0; i < targets.length; i += 100) {
      const chunk = targets.slice(i, i + 100);
      try {
        const { results } = await removeFiles(submission.mode, {
          ids: chunk.map((f) => f.id),
          ...(submission.sourceId
            ? {
                sourceId: submission.sourceId,
                includeLast: submission.includeLast,
              }
            : {}),
        });
        for (const result of results) {
          if (result.accepted) {
            acceptedCount.value++;
            checked.value.delete(result.id);
            if (selected.value === result.id)
              update({ file: undefined, page: String(page.value) });
          } else if (
            submission.sourceId &&
            !submission.includeLast &&
            result.error === "LAST_REPLICA"
          ) {
            keptCount.value++;
          } else
            failures.value.push({
              id: result.id,
              name: chunk.find((f) => f.id === result.id)!.logicalKey,
              error: errorMessage(result.error),
            });
        }
      } catch (e) {
        for (const file of chunk)
          failures.value.push({
            id: file.id,
            name: file.logicalKey,
            error: errorText(e),
          });
      }
    }
    confirmDelete.value = false;
    await queryClient.invalidateQueries({ queryKey: ["files"] });
    await queryClient.invalidateQueries({ queryKey: ["file"] });
  } finally {
    bulkBusy.value = false;
  }
}
const navigating = ref(false),
  navigationError = ref("");
const position = computed(
  () => files.data.value?.items.findIndex((f) => f.id === selected.value) ?? -1,
);
function viewImage(id: string, index: number) {
  void router.push({
    query: {
      ...route.query,
      file: undefined,
      viewer: id,
      at: index < 0 ? undefined : String(params.value.offset + index),
    },
    state: { viewer: true, fromDetail: !!selected.value },
  });
}
const canPrevious = computed(
  () => position.value >= 0 && (position.value > 0 || page.value > 1),
);
const canNext = computed(
  () =>
    position.value >= 0 &&
    (page.value - 1) * pageSize.value + position.value + 1 <
      (files.data.value?.total ?? 0),
);
async function navigate(direction: -1 | 1) {
  if (
    navigating.value ||
    (direction === -1 ? !canPrevious.value : !canNext.value)
  )
    return;
  navigating.value = true;
  navigationError.value = "";
  const originId = selected.value,
    originParams = params.value;
  try {
    const index = position.value + direction;
    let target = files.data.value?.items[index],
      targetPage = page.value;
    if (!target) {
      targetPage += direction;
      const { items } = await queryClient.fetchQuery(
        filePage(params.value, (targetPage - 1) * pageSize.value),
      );
      target = direction === 1 ? items[0] : items.at(-1);
    }
    if (target && selected.value === originId && params.value === originParams)
      await router.push({
        query: { ...route.query, page: String(targetPage), file: target.id },
      });
  } catch (e) {
    navigationError.value = errorText(e);
  } finally {
    navigating.value = false;
  }
}
</script>
<template>
  <section :class="{ 'has-selection-dock': compactSelection && checked.size }">
    <header class="page-header">
      <div class="min-w-0">
        <div class="flex min-w-0 flex-wrap items-center gap-2">
          <h1 class="page-heading min-w-0">
            {{ collection.data.value?.name ?? t("ui.images") }}
          </h1>
          <span
            v-if="files.data.value && !collectionId"
            class="hidden section-count sm:inline"
            >{{ files.data.value.total }}</span
          >
          <OrganizationOwner
            v-model="imageOwner"
            :mine-label="t('users.myImages')"
            :all-label="t('users.allImages')"
            :aria-label="t('images.scope')"
            include-guest
            include-deleted
          />
        </div>
        <template v-if="collection.data.value"
          ><p
            v-if="collection.data.value.description"
            class="mt-2 max-w-xl whitespace-pre-line text-sm text-muted-foreground"
          >
            {{ collection.data.value.description }}
          </p>
          <p class="subtle">
            {{
              t("organization.readyCount", {
                count: collection.data.value.readyFileCount,
              })
            }}
          </p>
          <RouterLink
            :to="{
              path: '/app/collections',
              query: { owner: collection.data.value.ownerId },
            }"
            class="text-sm text-primary"
            >{{ t("organization.manage") }}</RouterLink
          ></template
        >
      </div>
      <div class="flex shrink-0 items-center gap-2 self-start">
        <Button
          as-child
          variant="outline"
          class="relative max-lg:size-9 max-lg:p-0"
        >
          <RouterLink
            :to="{ query: { ...route.query, history: 'all' } }"
            aria-haspopup="dialog"
            :title="historyHint ?? t('manual.tasks')"
            :aria-description="historyHint"
          >
            <History aria-hidden="true" />
            <span class="max-lg:sr-only">{{ t("manual.tasks") }}</span>
            <span
              v-if="attentionCount"
              aria-hidden="true"
              class="rounded-full bg-primary px-1.5 text-xs tabular-nums text-primary-foreground max-lg:absolute max-lg:-right-1.5 max-lg:-top-1.5"
              >{{ attentionCount }}</span
            >
          </RouterLink>
        </Button>
        <Button
          v-if="canUpload"
          class="max-sm:px-2.5"
          @click="openUploadPanel(collectionId)"
        >
          <Plus aria-hidden="true" />
          <span class="max-sm:sr-only">{{
            t(collectionId ? "organization.uploadHere" : "ui.uploadImages")
          }}</span>
          <span class="sm:hidden" aria-hidden="true">{{
            t("home.upload")
          }}</span>
        </Button>
      </div>
    </header>
    <div class="mb-3 flex flex-wrap items-center gap-2">
      <form
        ref="searchForm"
        class="relative min-w-32 flex-1"
        @submit.prevent="update({ q: search || undefined })"
      >
        <Input
          v-model="search"
          :aria-label="t('ui.searchImages')"
          enterkeyhint="search"
          class="pr-10 max-sm:placeholder:text-xs"
          :class="(search || appliedSearch) && !emptySearch && 'pr-[4.5rem]'"
          :placeholder="t('ui.searchPathOrFileId')"
          maxlength="2048"
        />
        <Button
          v-if="(search || appliedSearch) && !emptySearch"
          type="button"
          variant="ghost"
          size="icon-sm"
          class="absolute right-9 top-0.5 text-muted-foreground"
          :aria-label="t('images.clearSearch')"
          @click="clearSearch"
          ><X
        /></Button>
        <Button
          type="submit"
          variant="ghost"
          size="icon-sm"
          class="absolute right-0.5 top-0.5"
          :class="
            search !== appliedSearch
              ? 'bg-primary/10 text-primary'
              : 'text-muted-foreground'
          "
          :aria-label="t('ui.searchImages')"
          :title="t('ui.searchImages')"
          ><Search
        /></Button>
      </form>
      <div
        class="order-2 flex w-full shrink-0 items-center justify-between gap-2 sm:contents"
      >
        <select
          :value="status"
          :aria-label="t('ui.fileStatus')"
          class="native-select order-1 max-w-36 shrink-0 px-2 text-xs shadow-none sm:text-sm"
          @change="
            update({ status: ($event.target as HTMLSelectElement).value })
          "
        >
          <option value="all">{{ t("ui.allStatuses") }}</option>
          <option
            v-for="key in [
              'ready',
              'blocked',
              'preparing',
              'failed',
              'deleting',
              'delete_failed',
            ] as const"
            :key="key"
            :value="key"
          >
            {{ statuses[key] }}
          </option>
          <option disabled>────────</option>
          <option value="attention">{{ t("statistics.attention") }}</option>
        </select>
        <div class="order-3 flex shrink-0 gap-0.5 rounded-md bg-muted p-0.5">
          <Button
            variant="ghost"
            size="icon-sm"
            :aria-label="t('ui.gridView')"
            :aria-pressed="mode === 'grid'"
            :class="mode === 'grid' && 'bg-background text-primary shadow-xs'"
            @click="mode = 'grid'"
            ><LayoutGrid /></Button
          ><Button
            variant="ghost"
            size="icon-sm"
            :aria-label="t('ui.listView')"
            :aria-pressed="mode === 'list'"
            :class="mode === 'list' && 'bg-background text-primary shadow-xs'"
            @click="mode = 'list'"
            ><List
          /></Button>
        </div>
      </div>
      <ImageFilters :count="filterChips.length" @reset="resetFilters">
        <div class="grid grid-cols-2 gap-3">
          <label class="field"
            >{{ t("ui.imageType") }}
            <select
              :value="mime"
              :aria-label="t('ui.imageType')"
              class="native-select"
              @change="
                update({
                  mimeType:
                    ($event.target as HTMLSelectElement).value || undefined,
                })
              "
            >
              <option value="">{{ t("ui.allTypes") }}</option>
              <option
                v-for="t in [
                  'jpeg',
                  'png',
                  'webp',
                  'svg+xml',
                  'gif',
                  'avif',
                  'tiff',
                ]"
                :key="t"
                :value="'image/' + t"
              >
                {{ t === "svg+xml" ? "SVG" : t.toUpperCase() }}
              </option>
            </select>
          </label>
          <label class="field"
            >{{ t("images.uploadedTime") }}
            <select
              :value="range"
              :aria-label="t('images.uploadedTime')"
              class="native-select"
              @change="chooseRange(($event.target as HTMLSelectElement).value)"
            >
              <option value="all">{{ t("images.anyTime") }}</option>
              <option value="1">{{ t("images.today") }}</option>
              <option value="7">{{ t("images.last7") }}</option>
              <option value="30">{{ t("images.last30") }}</option>
              <option value="custom">{{ t("images.customDates") }}</option>
            </select>
          </label>
          <form
            v-if="range === 'custom'"
            class="col-span-2 grid grid-cols-2 items-end gap-3"
            @submit.prevent="applyDates"
          >
            <label class="field"
              >{{ t("images.from") }}<Input v-model="from" type="date"
            /></label>
            <label class="field"
              >{{ t("images.to") }}<Input v-model="to" type="date"
            /></label>
            <Button variant="outline" type="submit">{{
              t("images.applyDates")
            }}</Button>
            <p v-if="dateError" role="alert" class="error-box">
              {{ dateError }}
            </p>
          </form>
          <label class="field col-span-2"
            >{{ t("organization.order")
            }}<select
              :value="
                route.query.sort === 'size'
                  ? 'size'
                  : (route.query.order ?? 'desc')
              "
              class="native-select"
              :aria-label="t('organization.order')"
              @change="
                update({
                  sort:
                    ($event.target as HTMLSelectElement).value === 'size'
                      ? 'size'
                      : undefined,
                  order:
                    ($event.target as HTMLSelectElement).value === 'asc'
                      ? 'asc'
                      : 'desc',
                })
              "
            >
              <option value="desc">{{ t("organization.newest") }}</option>
              <option value="asc">{{ t("organization.oldest") }}</option>
              <option value="size">{{ t("statistics.largeFiles") }}</option>
            </select></label
          >
        </div>
        <div v-if="filterOwner !== null" class="space-y-2">
          <details class="rounded-lg border p-2.5" name="image-organization">
            <summary
              role="button"
              class="flex cursor-pointer list-none items-center gap-2 text-sm [&::-webkit-details-marker]:hidden"
            >
              <Tag :size="14" />{{ t("organization.addTags")
              }}<ChevronDown :size="14" class="ml-auto" />
            </summary>
            <OrganizationPicker
              ref="tagPicker"
              v-model="tagFilters"
              kind="tags"
              :owner="filterOwner"
              :create="false"
              compact
              class="mt-3"
            />
          </details>
          <details class="rounded-lg border p-2.5" name="image-organization">
            <summary
              role="button"
              class="flex cursor-pointer list-none items-center gap-2 text-sm [&::-webkit-details-marker]:hidden"
            >
              <Folder :size="14" />{{ t("organization.addCollections")
              }}<ChevronDown :size="14" class="ml-auto" />
            </summary>
            <OrganizationPicker
              v-model="collectionFilter"
              kind="collections"
              :owner="filterOwner"
              :create="false"
              :max="1"
              compact
              class="mt-3"
            />
          </details>
        </div>
        <div
          v-if="filterOwner !== null"
          class="flex flex-wrap items-center gap-3 text-xs"
        >
          <select
            :value="route.query.tagMode ?? 'all'"
            class="native-select"
            :aria-label="t('organization.tagMode')"
            @change="
              update({ tagMode: ($event.target as HTMLSelectElement).value })
            "
          >
            <option value="all">{{ t("organization.allTags") }}</option>
            <option value="any">
              {{ t("organization.anyTag") }}
            </option></select
          ><label class="flex items-center gap-2"
            ><input
              type="checkbox"
              :checked="route.query.untagged === 'true'"
              @change="
                update({
                  untagged: ($event.target as HTMLInputElement).checked
                    ? 'true'
                    : undefined,
                  tag: undefined,
                })
              "
            />{{ t("organization.untagged") }}</label
          ><label class="flex items-center gap-2"
            ><input
              type="checkbox"
              :checked="route.query.uncollected === 'true'"
              @change="
                update({
                  uncollected: ($event.target as HTMLInputElement).checked
                    ? 'true'
                    : undefined,
                  collection: undefined,
                })
              "
            />{{ t("organization.uncollected") }}</label
          >
        </div>
        <div v-if="allImages" class="space-y-3 border-t pt-4">
          <label class="field"
            >{{ t("replicas.source") }}
            <select
              :value="sourceId"
              :aria-label="t('replicas.source')"
              class="native-select"
              @change="
                update({
                  source: ($event.target as HTMLSelectElement).value,
                  page: '1',
                })
              "
            >
              <option value="">{{ t("replicas.allSources") }}</option>
              <option
                v-for="source in sources.data.value"
                :key="source.id"
                :value="source.id"
              >
                {{ source.name }}
              </option>
            </select>
          </label>
        </div>
      </ImageFilters>
    </div>
    <div
      v-if="filterChips.length"
      class="mb-4 flex min-w-0 flex-wrap items-center gap-1.5"
    >
      <button
        v-for="chip in filterChips"
        :key="chip.key"
        type="button"
        class="upload-chip"
        :class="{ 'upload-chip-collection': chip.icon === 'collection' }"
        :title="chip.label"
        :aria-label="t('images.removeFilter', { name: chip.label })"
        @click="chip.remove()"
      >
        <Tag v-if="chip.icon === 'tag'" /><Folder
          v-else-if="chip.icon === 'collection'"
        />
        <span class="truncate">{{ chip.label }}</span
        ><X :size="12" class="shrink-0 text-muted-foreground" />
      </button>
      <Button variant="ghost" size="sm" @click="resetFilters">{{
        t("images.resetFilters")
      }}</Button>
    </div>
    <div
      v-if="selectable.length || checked.size"
      class="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs"
      :class="
        checked.size && !compactSelection
          ? 'selection-bar z-20 rounded-lg border border-primary/25 bg-background p-2.5 shadow-sm'
          : 'border-b pb-3'
      "
    >
      <label class="flex items-center gap-2"
        ><input
          type="checkbox"
          class="accent-primary"
          :checked="allChecked"
          :indeterminate="
            !allChecked && selectable.some((f) => checked.has(f.id))
          "
          :disabled="bulkBusy || !selectable.length"
          @change="togglePage"
        />{{ t("images.selectPage") }}</label
      >
      <div
        v-if="checked.size"
        :class="
          compactSelection
            ? 'selection-dock fixed z-20 flex items-center gap-2 rounded-lg border border-primary/25 bg-background p-2 shadow-sm'
            : 'contents'
        "
      >
        <span
          role="status"
          class="min-w-0 font-semibold tabular-nums text-primary"
          :class="compactSelection && 'mr-auto pl-1'"
          >{{ t("images.selectedCount", { count: checked.size }) }}</span
        >
        <div class="inline-flex rounded-md border">
          <Button
            variant="ghost"
            size="sm"
            class="rounded-r-none"
            :disabled="
              !copyable.length || copyable.length !== checked.size || bulkBusy
            "
            @click="copySelected"
            >{{ t("images.copySelected") }}</Button
          >
          <DropdownMenuRoot>
            <DropdownMenuTrigger as-child
              ><Button
                variant="ghost"
                size="icon-sm"
                class="rounded-l-none border-l"
                :disabled="bulkBusy"
                :aria-label="t('uploads.copyFormat')"
                ><ChevronDown /></Button
            ></DropdownMenuTrigger>
            <DropdownMenuPortal
              ><DropdownMenuContent
                align="start"
                :side-offset="6"
                class="z-50 min-w-40 rounded-lg border bg-background p-1 shadow-lg"
              >
                <DropdownMenuRadioGroup
                  :model-value="copyPreferences.format"
                  @update:model-value="setCopyFormat"
                >
                  <DropdownMenuRadioItem
                    v-for="format in copyFormats"
                    :key="format"
                    :value="format"
                    class="relative flex cursor-default items-center rounded px-7 py-2 text-sm outline-none data-[highlighted]:bg-muted"
                  >
                    <DropdownMenuItemIndicator class="absolute left-2"
                      ><Check :size="14" /></DropdownMenuItemIndicator
                    >{{ format }}
                  </DropdownMenuRadioItem>
                </DropdownMenuRadioGroup>
              </DropdownMenuContent></DropdownMenuPortal
            >
          </DropdownMenuRoot>
        </div>
        <ActionMenu v-if="compactSelection" :label="t('images.moreActions')">
          <ActionMenuItem :disabled="bulkBusy" @select="clearSelection">{{
            t("images.clearSelection")
          }}</ActionMenuItem>
          <ActionMenuItem
            :disabled="bulkBusy || !sameOwner"
            :description="!sameOwner ? t('organization.sameOwner') : undefined"
            @select="organizing = true"
            >{{ t("organization.edit") }}</ActionMenuItem
          >
          <ActionMenuItem
            :disabled="bulkBusy"
            @select="processingFiles = [...checked.values()]"
            >{{ t("manual.batch") }}</ActionMenuItem
          >
          <ActionMenuItem
            destructive
            separator
            :disabled="bulkBusy"
            @select="openRemoval"
            >{{ removeLabel }}</ActionMenuItem
          >
        </ActionMenu>
        <template v-else>
          <Button
            variant="ghost"
            size="sm"
            :disabled="bulkBusy || !sameOwner"
            @click="organizing = true"
            >{{ t("organization.edit") }}</Button
          >
          <Button
            variant="ghost"
            size="sm"
            :disabled="bulkBusy"
            @click="processingFiles = [...checked.values()]"
            >{{ t("manual.batch") }}</Button
          >
          <Button
            variant="ghost"
            size="sm"
            class="text-destructive hover:bg-destructive/10 hover:text-destructive"
            :disabled="bulkBusy"
            @click="openRemoval"
          >
            {{ removeLabel }}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            :disabled="bulkBusy"
            @click="clearSelection"
            >{{ t("images.clearSelection") }}</Button
          >
          <span
            v-if="!sameOwner"
            class="w-full text-xs text-muted-foreground"
            >{{ t("organization.sameOwner") }}</span
          >
        </template>
      </div>
      <p
        v-if="checked.size && copyable.length !== checked.size"
        class="w-full text-xs text-muted-foreground"
      >
        {{ t("images.copyReadyOnly") }}
      </p>
    </div>
    <div v-if="acceptedCount !== null" class="mb-4 space-y-2" role="status">
      <p class="subtle">
        {{ resultSummary }}
      </p>
      <ul v-if="failures.length" class="space-y-1 text-sm">
        <li v-for="failure in failures" :key="failure.id" class="break-all">
          {{ failure.name }}: {{ failure.error }}
        </li>
      </ul>
    </div>
    <div
      v-if="
        files.isPending.value ||
        (files.isPlaceholderData.value && !files.data.value?.items.length)
      "
      role="status"
      class="image-grid"
    >
      <div
        v-for="n in 8"
        :key="n"
        class="h-56 motion-safe:animate-pulse rounded-xl bg-muted"
      />
      <span class="sr-only">{{ t("ui.loadingImages") }}</span>
    </div>
    <div
      v-else-if="files.error.value"
      role="alert"
      class="error-box flex flex-wrap items-center justify-between gap-3"
    >
      <span>{{ errorText(files.error.value) }}</span>
      <Button variant="outline" size="sm" @click="files.refetch()">{{
        t("ui.retry")
      }}</Button>
    </div>
    <div
      v-else-if="!files.data.value?.items.length"
      class="flex min-h-60 flex-col items-center justify-center gap-4 px-4 py-8 text-center sm:min-h-80 sm:px-8 sm:py-16"
    >
      <span class="rounded-2xl bg-muted p-4"
        ><component
          :is="emptySearch ? Search : Image"
          :size="30"
          class="text-muted-foreground"
      /></span>
      <div role="status" class="max-w-full">
        <h2 class="line-clamp-2 text-lg font-medium [overflow-wrap:anywhere]">
          {{
            emptySearch
              ? t("images.noMatches", { query: appliedSearch })
              : t("ui.noImagesFound")
          }}
        </h2>
      </div>
      <Button v-if="emptySearch" variant="outline" @click="clearSearch">
        {{ t("images.clearSearch") }}
      </Button>
      <p v-else-if="filterChips.length" class="subtle">
        {{ t("images.filteredEmpty") }}
      </p>
      <Button
        v-else-if="status !== 'ready' && status !== 'all'"
        variant="outline"
        @click="update({ status: undefined })"
      >
        {{ t("images.resetStatus") }}
      </Button>
      <p v-else-if="imageOwner === 'me'" class="subtle">
        {{ t("images.startUploading") }}
      </p>
    </div>
    <div
      v-else
      :class="[
        mode === 'grid' ? 'image-grid' : 'record-list',
        files.isPlaceholderData.value && 'opacity-60 transition-opacity',
      ]"
    >
      <article
        v-for="(file, index) in files.data.value.items"
        :key="file.id"
        class="group file-item relative overflow-hidden motion-safe:transition-colors"
        :class="[
          mode === 'grid'
            ? 'rounded-lg border shadow-xs hover:border-primary/50'
            : 'flex items-center gap-3 py-3 sm:gap-4',
          checked.has(file.id) &&
            'border-primary bg-primary/5 ring-1 ring-primary',
        ]"
        data-testid="file-card"
      >
        <label
          class="select-none"
          :class="[
            mode === 'grid'
              ? 'absolute left-0 top-0 z-10 flex items-center justify-center p-2'
              : 'relative z-10 -m-2 flex shrink-0 items-center justify-center p-2',
            checkboxDisabled(file) ? 'cursor-not-allowed' : 'cursor-pointer',
          ]"
          @click.capture="onCheckboxClick(file, $event)"
        >
          <span
            class="flex items-center justify-center"
            :class="
              mode === 'grid' && 'size-6 rounded-md bg-background/95 shadow-xs'
            "
          >
            <input
              type="checkbox"
              class="size-4 accent-primary"
              :class="
                checkboxDisabled(file) ? 'cursor-not-allowed' : 'cursor-pointer'
              "
              :aria-label="t('images.selectImage', { name: file.logicalKey })"
              :checked="checked.has(file.id)"
              :disabled="checkboxDisabled(file)"
              @change="toggle(file)"
            />
          </span>
        </label>
        <div
          :class="
            mode === 'grid'
              ? 'aspect-[4/3]'
              : 'size-16 shrink-0 overflow-hidden rounded-md'
          "
          class="relative"
        >
          <ImagePreview
            v-if="file.status === 'ready'"
            thumbnail
            :compact="mode === 'list'"
            :src="apiPath('getThumbnail', { id: file.id })"
            alt=""
          />
          <div
            v-else
            class="flex h-full items-center justify-center bg-muted text-xs text-muted-foreground"
          >
            {{ fileStatus(file) }}
          </div>
        </div>
        <div :class="mode === 'grid' ? 'relative' : 'contents'">
          <button
            type="button"
            class="file-open min-w-0 text-left before:absolute focus-visible:-outline-offset-2"
            :class="
              mode === 'grid'
                ? 'block w-full p-3 before:inset-x-0 before:bottom-full before:aspect-[4/3]'
                : 'flex-1 py-1 before:inset-0'
            "
            @click="update({ file: file.id, page: String(page) })"
          >
            <span class="sr-only">{{
              t("images.openLabel", { name: file.logicalKey })
            }}</span>
            <span
              aria-hidden="true"
              class="block truncate text-sm font-medium"
              :class="mode === 'grid' && file.status === 'ready' && 'pr-9'"
              :title="file.logicalKey"
            >
              {{ file.logicalKey.split("/").pop() }}
            </span>
            <span
              v-if="
                file.status !== 'ready' ||
                file.replicaIssue ||
                file.postSaveIssue
              "
              class="mt-1 flex flex-wrap items-center gap-x-1 text-[11px] text-muted-foreground"
            >
              <span
                v-if="file.status !== 'ready'"
                :class="{
                  'text-warning':
                    file.status === 'blocked' ||
                    file.status === 'delete_failed',
                }"
                >{{ fileStatus(file) }}</span
              >
              <span v-if="file.replicaIssue" class="text-warning">{{
                t("images.replicaError")
              }}</span>
              <span v-if="file.postSaveIssue" class="text-warning">
                {{ t("images.postSaveFailed") }}
              </span>
            </span>
            <span
              class="mt-2 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs tabular-nums text-muted-foreground"
            >
              <span
                v-if="allImages"
                class="max-w-28 truncate"
                :title="
                  file.ownerName ??
                  file.ownerId ??
                  file.guestIp ??
                  t('users.guest')
                "
                >{{
                  file.ownerName ??
                  file.ownerId ??
                  file.guestIp ??
                  t("users.guest")
                }}</span
              >
              <span v-if="allImages">·</span>
              <span
                >{{
                  file.mimeType
                    ? (mimeLabels[file.mimeType] ??
                      file.mimeType.replace("image/", "").toUpperCase())
                    : t("ui.unknown")
                }}
                <span class="mx-1">·</span> {{ size(file.byteSize) }}</span
              ><span>· {{ file.width ?? "—" }} × {{ file.height ?? "—" }}</span>
            </span>
            <span
              v-if="file.tags?.length || file.collections?.length"
              class="mt-2 flex min-w-0 items-center gap-1 overflow-hidden"
            >
              <span
                v-for="tag in file.tags.slice(0, 2)"
                :key="tag.id"
                class="upload-chip upload-chip-compact min-w-0 max-w-[45%]"
                :title="t('organization.tags') + ': ' + tag.name"
                ><Tag /><span class="truncate">{{ tag.name }}</span></span
              >
              <span
                v-if="file.tags.length > 2"
                class="shrink-0 text-[11px] text-muted-foreground"
                :title="
                  t('organization.tags') +
                  ': ' +
                  file.tags
                    .slice(2)
                    .map((tag) => tag.name)
                    .join(' · ')
                "
                >+{{ file.tags.length - 2 }}</span
              >
              <span
                v-for="collection in file.collections?.slice(0, 2)"
                :key="collection.id"
                class="upload-chip upload-chip-compact upload-chip-collection min-w-0 max-w-[45%]"
                :title="t('organization.collections') + ': ' + collection.name"
                ><Folder /><span class="truncate">{{
                  collection.name
                }}</span></span
              >
              <span
                v-if="file.collections && file.collections.length > 2"
                class="shrink-0 text-[11px] text-muted-foreground"
                :title="
                  t('organization.collections') +
                  ': ' +
                  file.collections
                    .slice(2)
                    .map((collection) => collection.name)
                    .join(' · ')
                "
                >+{{ file.collections.length - 2 }}</span
              >
            </span>
          </button>
          <Button
            v-if="file.status === 'ready'"
            type="button"
            variant="ghost"
            size="icon"
            :class="[
              mode === 'grid' ? 'absolute top-1 right-1 z-10' : 'relative z-10',
              copiedId === file.id ? 'text-primary' : 'text-muted-foreground',
            ]"
            :aria-label="
              t('images.quickCopy', {
                format: copyPreferences.format,
                name: file.logicalKey,
              })
            "
            :title="t('ui.copy') + ' ' + copyPreferences.format"
            @click="quickCopy(file)"
          >
            <Check v-if="copiedId === file.id" /><Copy v-else />
          </Button>
        </div>
        <button
          v-if="
            file.status === 'ready' || (isAdmin && file.status === 'blocked')
          "
          type="button"
          class="z-10 inline-flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-md"
          :class="
            mode === 'grid'
              ? 'absolute right-1 top-1 text-white [@media(hover:hover)]:opacity-0 group-hover:opacity-100 focus-visible:opacity-100 motion-safe:transition-opacity'
              : 'relative text-muted-foreground hover:bg-muted hover:text-foreground'
          "
          :aria-label="t('viewer.open')"
          :title="t('viewer.open')"
          :disabled="files.isPlaceholderData.value"
          @click="viewImage(file.id, index)"
        >
          <span
            class="grid size-8 place-items-center rounded-md"
            :class="mode === 'grid' && 'bg-black/60 hover:bg-black/80'"
            ><Expand :size="17"
          /></span>
        </button>
        <span
          v-if="mode === 'list'"
          class="hidden pr-3 text-xs text-muted-foreground lg:block"
          >{{ date(file.createdAt) }}</span
        >
      </article>
    </div>
    <footer
      v-if="files.data.value?.total"
      class="mt-6 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-xs text-muted-foreground"
    >
      <span>{{ t("images.total", { count: files.data.value.total }) }}</span>
      <div class="flex flex-wrap items-center gap-2">
        <select
          :value="pageSize"
          :aria-label="t('ui.pageSize')"
          class="native-select h-8 px-2 text-xs shadow-none"
          @change="
            changePageSize(Number(($event.target as HTMLSelectElement).value))
          "
        >
          <option v-for="n in pageSizes" :key="n" :value="n">
            {{ t("ui.perPage", { count: n }) }}
          </option>
        </select>
        <nav
          v-if="totalPages > 1"
          :aria-label="t('ui.pagination')"
          class="flex items-center gap-1"
        >
          <Button
            variant="outline"
            size="icon-sm"
            :aria-label="t('ui.previousPage')"
            :disabled="page <= 1"
            @click="goToPage(page - 1)"
            ><ChevronLeft
          /></Button>
          <span class="px-1.5 tabular-nums sm:hidden"
            >{{ page }} / {{ totalPages }}</span
          >
          <template v-for="item in paginationItems" :key="item">
            <span
              v-if="typeof item === 'string'"
              aria-hidden="true"
              class="hidden h-8 min-w-6 items-center justify-center px-1 select-none sm:inline-flex"
              >…</span
            >
            <Button
              v-else
              :variant="item === page ? 'default' : 'outline'"
              size="sm"
              class="hidden h-8 min-w-8 px-2 tabular-nums sm:inline-flex"
              :aria-label="t('ui.pageNumber', { page: item })"
              :aria-current="item === page ? 'page' : undefined"
              @click="goToPage(item)"
              >{{ item }}</Button
            >
          </template>
          <Button
            variant="outline"
            size="icon-sm"
            :aria-label="t('ui.nextPage')"
            :disabled="page >= totalPages"
            @click="goToPage(page + 1)"
            ><ChevronRight
          /></Button>
        </nav>
        <form
          v-if="totalPages > 1"
          novalidate
          class="flex items-center gap-1.5"
          @submit.prevent="submitJumpPage"
        >
          <span aria-hidden="true" class="whitespace-nowrap">{{
            t("ui.goToPage")
          }}</span>
          <Input
            v-model="jumpInput"
            type="number"
            inputmode="numeric"
            min="1"
            :max="totalPages"
            :placeholder="String(page)"
            :aria-label="t('ui.jumpToPage')"
            class="h-8 w-14 px-2 text-center text-xs shadow-none tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
          />
        </form>
      </div>
    </footer>
    <FileDetail
      v-if="selected"
      :key="selected"
      :id="selected"
      :open="!historyScope && !viewing"
      :source-id="sourceId"
      :can-previous="canPrevious"
      :can-next="canNext"
      :navigating="navigating"
      :navigation-error="navigationError"
      @replaced="(id) => update({ file: id })"
      @view="viewImage(selected, position)"
      @previous="navigate(-1)"
      @next="navigate(1)"
      @close="update({ file: undefined, page: String(page) })"
    />
    <ProcessingHistorySheet
      v-if="historyScope"
      :file-id="historyScope === 'all' ? undefined : historyScope"
      :file-name="
        files.data.value?.items.find((f) => f.id === historyScope)?.logicalKey
      "
    />
    <ImageViewer
      v-if="viewing && files.data.value"
      :id="viewing"
      :params="params"
      :total="files.data.value.total"
    />
    <ProcessingSheet
      v-if="processingFiles"
      :model-value="true"
      :files="processingFiles"
      @update:model-value="
        (value) => {
          if (!value) processingFiles = undefined;
        }
      "
      @complete="clearSelection"
      @replaced="
        processingFiles = undefined;
        clearSelection();
      "
    />
    <Dialog v-model:open="organizing"
      ><DialogContent class="max-h-[90dvh] overflow-y-auto"
        ><DialogTitle>{{ t("organization.edit") }}</DialogTitle
        ><DialogDescription>{{ t("organization.batchHint") }}</DialogDescription
        ><OrganizationEditor
          :files="[...checked.values()]"
          batch /></DialogContent
    ></Dialog>
    <Dialog
      :open="confirmDelete"
      @update:open="
        (value) => {
          if (!bulkBusy) confirmDelete = value;
        }
      "
    >
      <DialogContent :busy="bulkBusy"
        ><DialogTitle>{{ bulkTitle }}</DialogTitle
        ><DialogDescription class="sr-only">{{
          t(
            removalMode === "detach"
              ? "removal.detachHint"
              : "removal.deleteHint",
          )
        }}</DialogDescription>
        <DeleteScope
          v-if="isAdmin"
          :scoped="!!sourceId"
          :allow-whole="!!sourceId"
          v-model:mode="removalMode"
          v-model:whole="deleteWhole"
          v-model:include-last="includeLast"
          :disabled="bulkBusy"
        />
        <p v-if="!isAdmin" class="subtle">{{ t("removal.deleteHint") }}</p>
        <div class="flex justify-end gap-2">
          <Button
            variant="outline"
            :disabled="bulkBusy"
            @click="confirmDelete = false"
            >{{ t("ui.cancel") }}</Button
          ><Button
            variant="destructive"
            :loading="bulkBusy"
            @click="deleteSelected"
            >{{
              bulkBusy
                ? t(
                    removalMode === "detach"
                      ? "removal.detaching"
                      : "ui.deletingNow",
                  )
                : t(
                    removalMode === "detach"
                      ? "removal.confirmDetach"
                      : "ui.confirmDelete",
                  )
            }}</Button
          >
        </div>
      </DialogContent>
    </Dialog>
  </section>
</template>

<style scoped>
.selection-bar {
  position: sticky;
  top: 0.5rem;
}
.file-open > span:not(.sr-only) {
  position: relative;
}
.selection-bar ~ div .file-item :focus-visible {
  scroll-margin-top: 12rem;
}
.selection-dock {
  inset-inline: 0.75rem;
  bottom: calc(0.75rem + env(safe-area-inset-bottom));
  margin-inline: auto;
  max-width: 26rem;
}
.selection-dock :deep(button) {
  min-width: 2.5rem;
  min-height: 2.5rem;
}
.has-selection-dock {
  padding-bottom: calc(5rem + env(safe-area-inset-bottom));
}
.has-selection-dock :focus-visible {
  scroll-margin-bottom: calc(5rem + env(safe-area-inset-bottom));
}
.image-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 220px), 1fr));
  gap: 1.25rem;
}
</style>
