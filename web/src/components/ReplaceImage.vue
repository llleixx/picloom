<script setup lang="ts">
import { computed, onBeforeUnmount, ref, useTemplateRef, watch } from "vue";
import { onBeforeRouteLeave, onBeforeRouteUpdate } from "vue-router";
import { useQuery } from "@tanstack/vue-query";
import { listUploadProfiles } from "@/lib/library-api";
import type { FileView } from "../../../shared/api";
import { errorText, session, messageText } from "@/lib/api";
import {
  dismissUpload,
  enqueue,
  isPendingUpload,
  uploads,
} from "@/lib/uploads";
import { t } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
const props = defineProps<{ file: FileView }>();
const emit = defineEmits<{ replaced: [id: string] }>();
const open = ref(false),
  selected = ref(props.file.uploadProfileId ?? ""),
  target = ref<string>(),
  batch = ref("");
const input = useTemplateRef<HTMLInputElement>("input");
function reset() {
  if (input.value) input.value.value = "";
  selected.value = props.file.uploadProfileId ?? "";
  target.value = undefined;
  clearBatch();
}
watch(open, reset, { flush: "sync" });
watch(
  () => props.file.id,
  () => {
    open.value = false;
  },
  { flush: "sync" },
);
function choose() {
  clearBatch();
  target.value = input.value?.files?.length ? props.file.id : undefined;
}
const profiles = useQuery({
  queryKey: computed(() => ["profiles", session.value?.user.id ?? "guest"]),
  queryFn: ({ signal }) => listUploadProfiles(signal),
  enabled: open,
});
const profile = computed(() =>
  profiles.data.value?.find((p) => p.id === selected.value && p.available),
);
const item = computed(() =>
  uploads.find((item) => item.batchId === batch.value),
);
const busy = computed(() => !!item.value && isPendingUpload(item.value));
// A replacement belongs to this detail view and has no global queue entry.
onBeforeRouteUpdate(() => !busy.value);
onBeforeRouteLeave(() => !busy.value);
function clearBatch() {
  const previous = item.value;
  batch.value = "";
  if (previous) void dismissUpload(previous);
}
onBeforeUnmount(clearBatch);
watch(
  () => item.value?.result,
  (result) => {
    if (result && open.value && target.value === props.file.id) {
      open.value = false;
      emit("replaced", result.id);
    }
  },
);
const canReplace = computed(
  () =>
    open.value &&
    target.value === props.file.id &&
    !props.file.backgroundPending &&
    !!profile.value &&
    !busy.value,
);
function submit() {
  const file = input.value?.files?.[0];
  if (canReplace.value && file && profile.value) {
    clearBatch();
    batch.value = enqueue([file], profile.value, props.file.id);
  }
}
</script>
<template>
  <Button
    variant="outline"
    size="sm"
    :disabled="file.backgroundPending"
    @click="open = true"
    >{{ t("images.replace") }}</Button
  >
  <Dialog
    :open="open"
    @update:open="
      (value) => {
        if (!busy) open = value;
      }
    "
  >
    <DialogContent :busy="busy">
      <DialogTitle>{{ t("images.replace") }}</DialogTitle>
      <DialogDescription>{{ t("images.replaceHint") }}</DialogDescription>
      <label class="field"
        >{{ t("ui.uploadProfile") }}
        <select v-model="selected" class="native-select" :disabled="busy">
          <option value="" disabled>{{ t("ui.selectAProfile") }}</option>
          <option
            v-for="p in profiles.data.value"
            :key="p.id"
            :value="p.id"
            :disabled="!p.available"
          >
            {{ p.name }}
          </option>
        </select>
      </label>
      <input
        ref="input"
        type="file"
        accept="image/*"
        :aria-label="t('ui.chooseFiles')"
        :disabled="busy"
        @change="choose"
      />
      <p v-if="profiles.error.value" class="error-box">
        {{ errorText(profiles.error.value) }}
      </p>
      <p v-if="item?.error" class="error-box">
        {{ messageText(item.error) }} {{ t("images.replaceFailure") }}
      </p>
      <p v-if="busy" class="subtle">
        {{ t("images.replacing") }} {{ item?.progress }}%
      </p>
      <div class="flex justify-end gap-2">
        <Button variant="outline" :disabled="busy" @click="open = false">{{
          t("ui.cancel")
        }}</Button>
        <Button :loading="busy" :disabled="!canReplace" @click="submit">{{
          t("images.replace")
        }}</Button>
      </div>
    </DialogContent>
  </Dialog>
</template>
