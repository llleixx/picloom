<script setup lang="ts">
import { computed, ref, useId, nextTick, watch } from "vue";
import { Check, CircleAlert, Copy, FileImage, X } from "lucide-vue-next";
import type { ThemeContext, Upload } from "@picloom/theme-sdk";
import type { defaultTheme } from "../../../shared/default-theme";

type QueueEntry = Upload & { batchId?: string; requestId?: string };
type QueueKey = Extract<
  keyof (typeof defaultTheme.messages)["en-US"],
  | `uploads.${string}`
  | "ui.uploadQueue"
  | "ui.uploadProgress"
  | "ui.queued"
  | "ui.uploaded"
  | "ui.processingOnServer"
  | "ui.cancel"
  | "ui.copy"
>;
const props = defineProps<{
  items: readonly QueueEntry[];
  actions: Pick<ThemeContext["uploads"], "cancel" | "resume" | "dismiss"> & {
    clearCompleted?(): void;
  };
  links: Pick<ThemeContext["links"], "format" | "copy"> & {
    copyAll(batchId?: string): Promise<void>;
  };
  t: (key: QueueKey, params?: Record<string, number | string>) => string;
  size: (bytes: number) => string;
}>();
const emit = defineEmits<{ empty: [] }>();
const uid = useId();
const pageSize = 25;
const page = ref(1);
const pages = computed(() => Math.ceil(props.items.length / pageSize));
const start = computed(() => (page.value - 1) * pageSize);
const visible = computed(() =>
  props.items.slice(start.value, start.value + pageSize),
);
// Follow the first item of a new selection, but never change pages on progress updates.
watch(
  () => props.items.length,
  (count, previous) => {
    page.value =
      count > previous
        ? Math.floor(previous / pageSize) + 1
        : Math.max(1, Math.min(page.value, pages.value));
  },
);
const heading = ref<HTMLElement>();
const successful = computed(() => props.items.filter((item) => item.result));
const latest = computed(() => props.items.at(-1)?.batchId);
const batchCount = computed(
  () => successful.value.filter((item) => item.batchId === latest.value).length,
);
const settled = computed(() =>
  props.items.every((item) =>
    ["success", "failed", "cancelled"].includes(item.status),
  ),
);
const broken = ref(new Set<string>());
async function restoreFocus() {
  await nextTick();
  if (props.items.length) show();
  else emit("empty");
}
async function dismiss(id: string) {
  const trigger = document.activeElement;
  await props.actions.dismiss(id);
  if (trigger === document.activeElement || !trigger?.isConnected)
    await restoreFocus();
}
async function clearCompleted() {
  if (!settled.value) return;
  if (props.actions.clearCompleted) props.actions.clearCompleted();
  else
    await Promise.all(
      successful.value.map((item) => props.actions.dismiss(item.id)),
    );
  broken.value.clear();
  await restoreFocus();
}
function show() {
  heading.value?.focus({ preventScroll: true });
  heading.value?.scrollIntoView({ block: "start" });
}
function splitName(name: string) {
  const suffix = name.match(/.{0,4}\.[^.]{1,6}$/u)?.[0] ?? "";
  return [name.slice(0, name.length - suffix.length), suffix];
}
defineExpose({ show });
</script>
<template>
  <section v-if="items.length" class="min-w-0 space-y-2 border-t pt-3">
    <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
      <h2 ref="heading" tabindex="-1" class="scroll-mt-3 text-sm font-semibold">
        {{ t("ui.uploadQueue") }}
        <span class="ml-1 font-normal tabular-nums text-muted-foreground"
          >{{ successful.length }} / {{ items.length }}</span
        >
      </h2>
      <div
        v-if="successful.length"
        class="flex flex-wrap items-center gap-x-3 text-xs font-medium"
      >
        <button
          v-if="latest && batchCount && batchCount < successful.length"
          type="button"
          class="min-h-9 text-primary hover:underline"
          @click="links.copyAll(latest)"
        >
          {{ t("uploads.copyBatch", { count: batchCount }) }}
        </button>
        <button
          type="button"
          class="inline-flex min-h-9 items-center gap-1.5 hover:underline"
          @click="links.copyAll()"
        >
          <Copy :size="14" aria-hidden="true" />{{
            t("uploads.copyReady", { count: successful.length })
          }}
        </button>
      </div>
    </div>
    <select
      v-if="pages > 1"
      v-model="page"
      class="native-select max-w-full text-xs"
      :aria-label="t('uploads.page')"
    >
      <option v-for="n in pages" :key="n" :value="n">
        {{
          t("uploads.range", {
            start: (n - 1) * pageSize + 1,
            end: Math.min(n * pageSize, items.length),
            total: items.length,
          })
        }}
      </option>
    </select>
    <ul class="divide-y">
      <li
        v-for="(item, index) in visible"
        :aria-setsize="items.length"
        :aria-posinset="start + index + 1"
        :key="item.id"
        data-testid="upload-row"
        class="min-w-0 space-y-2 py-3"
      >
        <div class="flex items-center gap-3">
          <div
            class="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted text-muted-foreground"
          >
            <img
              v-if="item.result && !broken.has(item.id)"
              :src="item.result.url"
              class="size-full object-cover"
              alt=""
              decoding="async"
              loading="lazy"
              @error="broken.add(item.id)"
            />
            <CircleAlert
              v-else-if="item.status === 'failed'"
              class="text-destructive"
              :size="19"
              aria-hidden="true"
            />
            <FileImage v-else :size="18" aria-hidden="true" />
          </div>
          <div class="min-w-0 flex-1">
            <span :id="uid + item.id" class="sr-only">{{ item.name }}</span>
            <p
              aria-hidden="true"
              class="flex text-sm font-medium"
              :title="item.name"
            >
              <span class="truncate">{{ splitName(item.name)[0] }}</span
              ><span class="shrink-0">{{ splitName(item.name)[1] }}</span>
            </p>
            <div
              class="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground"
            >
              <span class="truncate"
                >{{ item.sourceUrl ? t("uploads.fromUrl") : size(item.size) }} ·
                {{ item.profileName }}</span
              >
              <span
                v-if="!item.error"
                class="inline-flex items-center gap-1"
                :class="item.result && 'text-primary'"
              >
                <Check v-if="item.result" :size="13" aria-hidden="true" />
                {{
                  {
                    queued: t("ui.queued"),
                    uploading: t("uploads.progress", {
                      progress: item.progress,
                    }),
                    processing: t("ui.processingOnServer"),
                    success: t("ui.uploaded"),
                    cancelled: t("uploads.cancelled"),
                    failed: "",
                  }[item.status]
                }}
              </span>
            </div>
          </div>
          <button
            v-if="item.result"
            type="button"
            class="queue-action"
            :aria-describedby="uid + item.id"
            @click="links.copy(item.result.url)"
          >
            <Copy :size="14" aria-hidden="true" />{{ t("ui.copy") }}
          </button>
          <button
            v-else-if="['queued', 'uploading'].includes(item.status)"
            type="button"
            class="queue-action"
            :aria-describedby="uid + item.id"
            @click="actions.cancel(item.id)"
          >
            {{ t("ui.cancel") }}
          </button>
          <button
            v-else-if="['failed', 'cancelled'].includes(item.status)"
            type="button"
            class="queue-action"
            :aria-describedby="uid + item.id"
            :aria-label="t('uploads.removeHint')"
            @click="dismiss(item.id)"
          >
            <X :size="16" />
          </button>
        </div>
        <progress
          v-if="item.status === 'uploading'"
          :value="item.progress"
          max="100"
          :aria-describedby="uid + item.id"
          class="block h-1 w-full accent-primary"
          :aria-label="t('ui.uploadProgress')"
        />
        <p
          v-if="item.error"
          :role="items.length === 1 ? 'alert' : undefined"
          class="break-words text-sm text-destructive"
        >
          {{ item.error }}
        </p>
        <details
          v-if="item.requestId"
          class="break-all text-xs text-muted-foreground"
        >
          <summary
            :aria-describedby="uid + item.id"
            class="cursor-pointer py-1"
          >
            {{ t("uploads.requestId") }}
          </summary>
          <code class="select-all">{{ item.requestId }}</code>
        </details>
        <button
          v-if="item.status === 'failed' && item.resumable"
          type="button"
          class="queue-action"
          :aria-describedby="uid + item.id"
          @click="actions.resume(item.id)"
        >
          {{ t("uploads.continue") }}
        </button>
        <input
          v-if="item.result"
          :aria-describedby="uid + item.id"
          readonly
          class="native-select w-full font-normal text-muted-foreground text-xs"
          :value="links.format(item.result.url)"
          :aria-label="t('uploads.result')"
          @focus="($event.target as HTMLInputElement).select()"
        />
      </li>
    </ul>
    <div
      v-if="settled && successful.length"
      class="flex flex-wrap items-center justify-between gap-x-2 text-xs text-muted-foreground"
    >
      <span>{{ t("uploads.clearHint") }}</span>
      <button
        type="button"
        class="min-h-9 font-medium text-foreground hover:underline"
        @click="clearCompleted"
      >
        {{ t("uploads.clearResults") }}
      </button>
    </div>
  </section>
</template>
