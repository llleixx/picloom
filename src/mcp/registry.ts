import { upgradeTools } from "./tools/upgrade";
import { diagnosticTools } from "./tools/diagnostics";
import { processingTools } from "./tools/processing";
import { extensionTools } from "./tools/extensions";
import { uploadTools } from "./tools/uploads";
import { libraryTools } from "./tools/library";
import type { Tool, Api } from "./tool";

export const tools: readonly Tool[] = [
  ...libraryTools,
  ...upgradeTools,
  ...diagnosticTools,
  ...processingTools,
  ...extensionTools,
  ...uploadTools,
].sort((a, b) => a.name.localeCompare(b.name, "en"));

export function available(tool: Tool, can: Api["can"]) {
  return tool.visible ? tool.visible(can) : tool.operations.every(can);
}
