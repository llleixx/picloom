<script setup lang="ts">
import { t } from "@/lib/i18n";
import type { useDraftGuard } from "@/lib/draft-guard";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";

defineProps<{ leave: ReturnType<typeof useDraftGuard>["leave"] }>();
</script>
<template>
  <Dialog
    :open="leave.isRevealed"
    @update:open="
      (open) => {
        if (!open) leave.cancel();
      }
    "
  >
    <DialogContent>
      <DialogTitle>{{ t("settings.unsaved") }}</DialogTitle>
      <DialogDescription>{{ t("settings.leaveHint") }}</DialogDescription>
      <DialogFooter>
        <Button variant="outline" @click="leave.cancel()">{{
          t("settings.stay")
        }}</Button>
        <Button variant="destructive" @click="leave.confirm()">{{
          t("settings.discard")
        }}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
