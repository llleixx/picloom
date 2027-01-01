import type { Static } from "@sinclair/typebox";
import type { processing } from "./contracts/processing";

export type ProcessingOption = Static<
  typeof processing.listProcessingOptions.response
>[number];
export type ProcessingSource = ProcessingOption["source"];
export type ProcessingPreset = Static<
  typeof processing.getProcessingPreset.response
>;
export type ProcessingPresetInput = Static<
  typeof processing.createProcessingPreset.body
> & { expectedVersion?: number };
export type ProcessingRun = Static<typeof processing.getProcessingRun.response>;
export type ProcessingItem = ProcessingRun["items"][number];
export type ProcessingRunInput = Static<
  typeof processing.createProcessingRun.body
>;
