<script setup lang="ts">
import OrganizationPicker from "./OrganizationPicker.vue";
import { ref, reactive, onBeforeUnmount } from "vue";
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
import type { InstanceView } from "../../../shared/config";
const props = defineProps<{ source: InstanceView }>();
const emit = defineEmits<{ close: [] }>();
const open = ref(true),
  busy = ref(false),
  stopping = ref(false),
  complete = ref(false),
  error = ref("");
const scope = ref(""),
  publicPrefix = ref("/i/"),
  stripDirectories = ref(0),
  types = ref<string[]>([...importMimeTypes]);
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
const issues = ref<ImportResult["issues"]>([]);
const omittedIssues = ref(0);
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
    ...issues.value.map((item) =>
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
  busy.value = true;
  stopping.value = false;
  complete.value = false;
  error.value = "";
  issues.value = [];
  omittedIssues.value = 0;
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
            }}<Input v-model="publicPrefix" :disabled="busy" required
          /></label>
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
          <div aria-live="polite" class="space-y-2 border-t pt-4">
            <p>{{ t("import.counts", totals) }}</p>
            <p v-if="complete" class="text-sm">{{ t("import.complete") }}</p>
            <p v-else-if="stopping && !busy" class="text-sm">
              {{ t("import.stopped") }}
            </p>
          </div>
          <div v-if="issues.length" class="space-y-2">
            <div class="flex items-center justify-between gap-2">
              <p class="text-sm font-medium">
                {{
                  t("import.issuesTitle", {
                    count: issues.length + omittedIssues,
                  })
                }}
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                @click="exportIssuesCsv"
                >{{ t("import.exportCsv") }}</Button
              >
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
                  <tr v-for="(item, n) in issues" :key="n">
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
