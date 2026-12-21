<script setup lang="ts">
import OrganizationPicker from "./OrganizationPicker.vue";
import { computed, ref, reactive, onBeforeUnmount } from "vue";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Sheet,
  SheetContent,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet";
import { api, errorText, queryClient } from "@/lib/api";
import { t } from "@/lib/i18n";
import { importMimeTypes, type ImportResult } from "../../../shared/import";
import {
  normalizePublicPrefix,
  validatePublicPrefix,
} from "../../../shared/web-routes";
import { publicPrefixMessage } from "@/lib/utils";
import type { InstanceView } from "../../../shared/config";
const props = defineProps<{ source: InstanceView }>();
const emit = defineEmits<{ close: [] }>();
const open = ref(true),
  started = ref(false),
  busy = ref(false),
  stopping = ref(false),
  complete = ref(false),
  error = ref("");
const scope = ref(""),
  publicPrefix = ref("/i/"),
  prefixTouched = ref(false),
  stripDirectories = ref(0),
  types = ref<string[]>([...importMimeTypes]);
const prefixError = computed(() => {
  if (!prefixTouched.value) return "";
  return publicPrefixMessage(
    validatePublicPrefix(normalizePublicPrefix(publicPrefix.value)),
  );
});
function blurPrefix() {
  publicPrefix.value = normalizePublicPrefix(publicPrefix.value);
  prefixTouched.value = Boolean(publicPrefix.value);
}
const tagIds = ref<string[]>([]),
  collectionIds = ref<string[]>([]);
const MAX_ISSUES = 10000;
const totals = reactive({
  scanned: 0,
  imported: 0,
  existing: 0,
  unsupported: 0,
  conflicts: 0,
  failed: 0,
});
const unimportedTotal = computed(
  () => totals.unsupported + totals.conflicts + totals.failed,
);
const statusHeading = computed(() => {
  if (busy.value) return t("import.scanning", { scanned: totals.scanned });
  if (complete.value) return t("import.complete", { scanned: totals.scanned });
  if (stopping.value) return t("import.stopped", { scanned: totals.scanned });
  return t("import.scanned", { scanned: totals.scanned });
});
type IssueCategory =
  | "ALL"
  | "PATH_CONFLICT"
  | "UNSUPPORTED_TYPE"
  | "PATH_TOO_SHALLOW"
  | "INVALID_ENTRY";
const issues = ref<ImportResult["issues"]>([]);
const omittedIssues = ref(0);
const activeFilter = ref<IssueCategory>("ALL");
function normalizeCategory(code: string): Exclude<IssueCategory, "ALL"> {
  if (
    code === "PATH_CONFLICT" ||
    code === "UNSUPPORTED_TYPE" ||
    code === "PATH_TOO_SHALLOW"
  )
    return code;
  return "INVALID_ENTRY";
}
const categoryFilters = computed(() => {
  const counts = {
    PATH_CONFLICT: 0,
    UNSUPPORTED_TYPE: 0,
    PATH_TOO_SHALLOW: 0,
    INVALID_ENTRY: 0,
  };
  for (const item of issues.value) counts[normalizeCategory(item.code)]++;
  const pills: Array<{ key: IssueCategory; label: string }> = [
    {
      key: "ALL",
      label: t("import.filterAll", { count: issues.value.length }),
    },
  ];
  const entries: Array<[Exclude<IssueCategory, "ALL">, string]> = [
    [
      "PATH_CONFLICT",
      t("import.filterConflict", { count: counts.PATH_CONFLICT }),
    ],
    [
      "UNSUPPORTED_TYPE",
      t("import.filterUnsupported", { count: counts.UNSUPPORTED_TYPE }),
    ],
    [
      "PATH_TOO_SHALLOW",
      t("import.filterShallow", { count: counts.PATH_TOO_SHALLOW }),
    ],
    [
      "INVALID_ENTRY",
      t("import.filterInvalid", { count: counts.INVALID_ENTRY }),
    ],
  ];
  for (const [key, label] of entries) {
    if (counts[key] > 0) pills.push({ key, label });
  }
  return pills;
});
const filteredIssues = computed(() =>
  activeFilter.value === "ALL"
    ? issues.value
    : issues.value.filter(
        (item) => normalizeCategory(item.code) === activeFilter.value,
      ),
);
let disposed = false;
onBeforeUnmount(() => {
  disposed = true;
  stopping.value = true;
});
function issueReason(code: string): string {
  switch (code) {
    case "PATH_CONFLICT":
      return t("import.conflict");
    case "UNSUPPORTED_TYPE":
      return t("import.unsupported");
    case "PATH_TOO_SHALLOW":
      return t("import.pathTooShallow");
    default:
      return t("import.invalid");
  }
}
function csvCell(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}
function exportIssuesCsv() {
  const lines = [
    [csvCell(t("import.issuePath")), csvCell(t("import.issueReason"))].join(
      ",",
    ),
    ...filteredIssues.value.map((item) =>
      [csvCell(item.logicalKey), csvCell(issueReason(item.code))].join(","),
    ),
  ];
  const blob = new Blob(["\uFEFF" + lines.join("\r\n")], {
    type: "text/csv;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "import-issues.csv";
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
async function start() {
  if (busy.value) return;
  publicPrefix.value = normalizePublicPrefix(publicPrefix.value);
  prefixTouched.value = true;
  if (validatePublicPrefix(publicPrefix.value)) return;
  started.value = true;
  busy.value = true;
  stopping.value = false;
  complete.value = false;
  error.value = "";
  issues.value = [];
  omittedIssues.value = 0;
  activeFilter.value = "ALL";
  for (const key of Object.keys(totals) as Array<keyof typeof totals>)
    totals[key] = 0;
  const options = {
    scope: scope.value,
    publicPrefix: publicPrefix.value,
    stripDirectories: stripDirectories.value,
    mimeTypes: [...types.value],
    organization: {
      tagIds: [...tagIds.value],
      collectionIds: [...collectionIds.value],
    },
  };
  let cursor: string | undefined;
  try {
    do {
      const result = await api<ImportResult>(
        `/api/storage-sources/${props.source.id}/import`,
        {
          method: "POST",
          body: JSON.stringify({ ...options, cursor }),
        },
      );
      for (const key of Object.keys(totals) as Array<keyof typeof totals>)
        totals[key] += result[key];
      if (result.issues.length) {
        const remaining = MAX_ISSUES - issues.value.length;
        if (remaining > 0)
          issues.value.push(...result.issues.slice(0, remaining));
        if (result.issues.length > Math.max(0, remaining))
          omittedIssues.value += result.issues.length - Math.max(0, remaining);
      }
      cursor = result.nextCursor ?? undefined;
      if (!cursor) complete.value = true;
    } while (cursor && !stopping.value && !disposed);
  } catch (e) {
    error.value = errorText(e);
  } finally {
    busy.value = false;
    await Promise.all(
      ["sources", "files", "system-status"].map((key) =>
        queryClient.invalidateQueries({ queryKey: [key] }),
      ),
    );
  }
}
function close(value: boolean) {
  if (!value && !busy.value) emit("close");
}
</script>
<template>
  <Sheet :open="open" @update:open="close"
    ><SheetContent
      :busy="busy"
      class="flex w-full flex-col overflow-hidden p-0 sm:max-w-xl"
    >
      <div class="shrink-0 px-6 pt-6 pr-12">
        <SheetTitle>{{ t("import.title") }}</SheetTitle
        ><SheetDescription>{{ source.name }}</SheetDescription>
      </div>
      <form class="flex min-h-0 flex-1 flex-col" @submit.prevent="start">
        <div class="editor-body">
          <p class="subtle">{{ t("import.description") }}</p>
          <label class="field"
            >{{ t("import.scope")
            }}<Input
              v-model="scope"
              :disabled="busy"
              aria-describedby="import-scope-hint"
          /></label>
          <p id="import-scope-hint" class="subtle">
            {{ t("import.scopeHint") }}
          </p>
          <label class="field"
            >{{ t("ui.publicPrefix")
            }}<Input
              v-model="publicPrefix"
              :disabled="busy"
              :aria-invalid="!!prefixError"
              aria-describedby="import-prefix-hint"
              required
              @blur="blurPrefix"
          /></label>
          <p id="import-prefix-hint" class="subtle">
            {{ t("ui.publicPrefixHint") }}
          </p>
          <p v-if="prefixError" class="text-sm text-destructive">
            {{ prefixError }}
          </p>
          <label class="field">
            {{ t("import.stripDirectories") }}
            <Input
              v-model="stripDirectories"
              type="number"
              min="0"
              step="1"
              required
              :disabled="busy"
              aria-describedby="import-strip-hint"
            />
          </label>
          <p id="import-strip-hint" class="subtle">
            {{ t("import.stripHint") }}
          </p>
          <fieldset :disabled="busy">
            <legend class="mb-2 text-sm">{{ t("ui.allowedFormats") }}</legend>
            <label
              v-for="mime in importMimeTypes"
              :key="mime"
              class="mr-4 inline-flex gap-2 text-sm"
              ><input v-model="types" type="checkbox" :value="mime" />{{
                mime.replace("image/", "")
              }}</label
            >
          </fieldset>
          <OrganizationPicker v-model="tagIds" kind="tags" :disabled="busy" />
          <OrganizationPicker
            v-model="collectionIds"
            kind="collections"
            :disabled="busy"
          />
          <p class="subtle">{{ t("organization.importHint") }}</p>
          <p class="text-sm">{{ t("import.takeover") }}</p>
          <p class="subtle">{{ t("import.restart") }}</p>
          <div
            v-if="started"
            aria-live="polite"
            class="space-y-3 border-t pt-4"
          >
            <p class="text-sm font-medium">{{ statusHeading }}</p>
            <dl class="grid grid-cols-3 gap-2 text-center">
              <div class="rounded-md border bg-muted/30 px-3 py-2">
                <dt class="text-xs text-muted-foreground">
                  {{ t("import.succeeded") }}
                </dt>
                <dd class="mt-0.5 text-base font-semibold tabular-nums">
                  {{ totals.imported }}
                </dd>
              </div>
              <div class="rounded-md border bg-muted/30 px-3 py-2">
                <dt class="text-xs text-muted-foreground">
                  {{ t("import.existing") }}
                </dt>
                <dd class="mt-0.5 text-base font-semibold tabular-nums">
                  {{ totals.existing }}
                </dd>
              </div>
              <div class="rounded-md border bg-muted/30 px-3 py-2">
                <dt class="text-xs text-muted-foreground">
                  {{ t("import.unimported") }}
                </dt>
                <dd
                  class="mt-0.5 text-base font-semibold tabular-nums"
                  :class="
                    unimportedTotal > 0 && 'text-amber-600 dark:text-amber-400'
                  "
                >
                  {{ unimportedTotal }}
                </dd>
              </div>
            </dl>
          </div>
          <div v-if="issues.length" class="space-y-2">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <p class="text-sm font-medium">
                {{ t("import.issuesTitle") }}
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                @click="exportIssuesCsv"
                >{{ t("import.exportCsv") }}</Button
              >
            </div>
            <div
              v-if="categoryFilters.length > 2"
              class="flex flex-wrap gap-1.5"
            >
              <button
                v-for="pill in categoryFilters"
                :key="pill.key"
                type="button"
                class="rounded-md border px-2 py-1 text-xs transition-colors"
                :class="
                  activeFilter === pill.key
                    ? 'border-primary bg-primary/10 font-medium text-primary'
                    : 'text-muted-foreground hover:bg-muted'
                "
                :aria-pressed="activeFilter === pill.key"
                @click="activeFilter = pill.key"
              >
                {{ pill.label }}
              </button>
            </div>
            <div class="max-h-52 overflow-y-auto rounded-md border">
              <table class="w-full text-left text-sm">
                <thead class="sticky top-0 border-b bg-muted">
                  <tr>
                    <th scope="col" class="px-3 py-1.5 font-medium">
                      {{ t("import.issuePath") }}
                    </th>
                    <th scope="col" class="px-3 py-1.5 font-medium">
                      {{ t("import.issueReason") }}
                    </th>
                  </tr>
                </thead>
                <tbody class="divide-y">
                  <tr v-for="(item, n) in filteredIssues" :key="n">
                    <td class="px-3 py-1.5 break-all">{{ item.logicalKey }}</td>
                    <td class="px-3 py-1.5 text-muted-foreground">
                      {{ issueReason(item.code) }}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p v-if="omittedIssues > 0" class="subtle">
              {{ t("import.issuesTruncated", { limit: MAX_ISSUES }) }}
            </p>
          </div>
          <p v-if="error" role="alert" class="error-box">{{ error }}</p>
        </div>
        <div class="editor-footer">
          <Button
            v-if="busy"
            type="button"
            variant="outline"
            :disabled="stopping"
            @click="stopping = true"
            >{{ stopping ? t("import.stopping") : t("import.stop") }}</Button
          >
          <Button
            v-else
            type="button"
            variant="outline"
            @click="emit('close')"
            >{{ t("ui.close") }}</Button
          >
          <Button
            type="submit"
            :disabled="busy || !types.length"
            :loading="busy"
            >{{ t("import.start") }}</Button
          >
        </div>
      </form>
    </SheetContent></Sheet
  >
</template>
