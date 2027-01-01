import { Type as T } from "@sinclair/typebox";
import {
  PREVIEW_MINUTES,
  PROCESSING_PARAM_JSON_LIMIT,
  PROCESSING_PARAM_LIMIT,
} from "../processing";
import type { Contract } from "./contract";
import {
  str,
  int,
  bool,
  nullable,
  opt,
  choices,
  discriminatedUnion,
  paramsSchemaFields,
  page,
  ok,
} from "./common";
import {
  config,
  expectedVersion,
  pluginInput,
  pluginState,
} from "./administration-schemas";

const source = discriminatedUnion(
  "type",
  T.Object(
    { type: T.Literal("plugin"), pluginId: str, version: str },
    { additionalProperties: false },
  ),
  T.Object(
    { type: T.Literal("preset"), presetId: str, configVersion: int },
    { additionalProperties: false },
  ),
);
const paramLimits = `At most ${PROCESSING_PARAM_LIMIT} keys and ${PROCESSING_PARAM_JSON_LIMIT} UTF-16 code units after JSON serialization.`;
const params = (description: string) =>
  T.Record(str, T.Union([str, T.Number(), bool]), {
    maxProperties: PROCESSING_PARAM_LIMIT,
    description: description + " " + paramLimits,
  });
const confirmedExternal = opt(
  T.Boolean({
    description:
      "If external is true, obtain consent to send image data and incur possible charges. Send true on each submission and retry, including approved batches.",
  }),
);
const kind = choices(["transform", "organize"]);
const ids = T.Array(T.String({ minLength: 1, maxLength: 128 }), {
  minItems: 1,
  maxItems: 100,
  uniqueItems: true,
});
const name = T.String({ minLength: 1, maxLength: 100 });
const option = T.Object({
  source,
  name: str,
  pluginId: str,
  version: str,
  kind,
  external: bool,
  paramsSchema: T.Object({
    ...paramsSchemaFields,
    additionalProperties: T.Literal(false),
  }),
  defaultParams: params(
    "Only defaults for the parameters exposed by this option are visible.",
  ),
  defaultLocale: str,
  messages: T.Record(str, T.Record(str, str)),
});
const fields = {
  name,
  enabled: bool,
  allowMembers: bool,
  dailyLimit: T.Union([T.Integer({ minimum: 1, maximum: 1000000 }), T.Null()], {
    description:
      "Calls per member per UTC day, including previews. Null means unlimited. An external preset with allowMembers set to true requires a positive integer.",
  }),
  enabledParams: T.Array(str, {
    uniqueItems: true,
    description: "Parameter keys that callers may override.",
  }),
  defaultParams: params(
    "Preset defaults may include fixed values for keys outside enabledParams.",
  ),
};
const preset = T.Object({
  id: str,
  configVersion: int,
  ...fields,
  plugin: T.Object({ key: str, ...pluginState }),
});
const presetInput = {
  ...fields,
  plugin: T.Object({ key: opt(str), ...pluginInput }),
};
const item = T.Object({
  id: str,
  fileId: str,
  resultFileId: nullable(str),
  currentFileId: nullable(str),
  status: choices([
    "waiting",
    "pending",
    "running",
    "preview",
    "success",
    "skipped",
    "failed",
    "cancelled",
    "expired",
  ]),
  error: nullable(str),
  details: opt(config),
  organization: opt(
    T.Object({ tagIds: opt(T.Array(str)), collectionIds: opt(T.Array(str)) }),
  ),
});
const header = {
  id: str,
  name: str,
  pluginId: str,
  version: str,
  kind,
  external: bool,
  createdAt: int,
  status: choices([
    "pending",
    "running",
    "preview",
    "success",
    "skipped",
    "partial",
    "failed",
    "cancelled",
    "expired",
  ]),
  confirmed: bool,
};
const summary = T.Object({
  ...header,
  itemCount: int,
  matchedItems: opt(
    T.Array(T.Pick(item, ["id", "status"]), {
      description:
        "Items matching the fileId filter in their original run order. Omitted without a fileId filter.",
    }),
  ),
});
const run = T.Object({
  ...header,
  items: T.Array(item),
  preview: opt(
    T.Object({
      width: int,
      height: int,
      byteSize: int,
      mimeType: str,
      expiresAt: T.Integer({
        description: `Unix time in milliseconds, ${PREVIEW_MINUTES} minutes after preview generation. A restart can invalidate the preview sooner.`,
      }),
    }),
  ),
});
const access = [
  ["files:read", "files:process"],
  ["site:files", "site:processing"],
] as const;
const admin = [["site:configuration"]] as const;
const presets = "/api/processing-presets",
  runs = "/api/processing-runs";
const write = { method: "POST", access, status: 202, response: run } as const;
export const processing = {
  listProcessingOptions: {
    method: "GET",
    path: "/api/processing-options",
    access,
    summary: ["List available processing options", "列出可用处理操作"],
    description:
      "Copy the selected option's source into createProcessingRun. Build params from paramsSchema.properties and defaultParams. An empty list means no option is available to this caller.",
    response: T.Array(option),
  },
  listProcessingPresets: {
    method: "GET",
    path: presets,
    access: admin,
    summary: ["List processing presets", "查询处理预设"],
    response: T.Array(preset),
  },
  getProcessingPreset: {
    method: "GET",
    path: "/api/processing-presets/{id}",
    access: admin,
    summary: ["Get processing preset", "读取处理预设"],
    response: preset,
  },
  createProcessingPreset: {
    method: "POST",
    path: presets,
    access: admin,
    summary: ["Create processing preset", "创建处理预设"],
    body: T.Object(presetInput),
    status: 201,
    response: preset,
  },
  updateProcessingPreset: {
    method: "PUT",
    path: "/api/processing-presets/{id}",
    access: admin,
    summary: ["Update processing preset", "更新处理预设"],
    body: T.Object({ ...presetInput, expectedVersion }),
    validation: "versioned",
    response: preset,
  },
  deleteProcessingPreset: {
    method: "DELETE",
    path: "/api/processing-presets/{id}",
    access: admin,
    summary: ["Remove processing preset", "删除处理预设"],
    response: ok,
  },
  cloneProcessingStep: {
    method: "POST",
    path: "/api/processing-presets/from-step",
    access: admin,
    summary: [
      "Copy a post-save step to a disabled preset",
      "将保存后步骤复制为停用的预设",
    ],
    description:
      "Copy the plugin configuration, including stored secrets, into an independent preset. The copy is disabled with member access and parameter overrides off. The response reports secretPresence without secret values.",
    body: T.Object({
      pipelineId: str,
      stepId: T.String({
        description:
          "Use steps[].key from getPipeline for a saved post_save step that supports manual processing.",
      }),
      name,
    }),
    status: 201,
    response: preset,
  },
  createProcessingRun: {
    ...write,
    path: runs,
    summary: ["Process existing images", "处理已有图片"],
    description:
      "Select a source from GET /api/processing-options. Organization starts immediately. A transform processes the first image as a sample. If it produces a replacement, review the preview and confirm it. A valid approvedRunId skips this review and authorizes permanent replacement. Poll getProcessingRun and check each item's status and error. Personal tokens also need files:organize for organization or files:upload and files:delete for transformation.",
    conflict: "ProcessingSubmission",
    body: T.Object(
      {
        fileIds: ids,
        source,
        params: opt(
          params(
            "Override preset defaults using the selected option's paramsSchema.properties. Unknown or unexposed keys return INVALID_PARAMS. Limits apply both to these overrides and after merging all defaults.",
          ),
        ),
        requestId: T.String({
          minLength: 1,
          maxLength: 128,
          description:
            "Choose a new ID per run. Resending the same body and ID as the same user returns the original run without repeating work. A different body with the same ID returns 409 CONFLICT.",
        }),
        confirmedExternal,
        approvedRunId: opt(
          T.String({
            description: `For transforms only. Reuse your confirmed run ID within ${PREVIEW_MINUTES} minutes of the original confirmation. The source, including its version, and the parameters after merging defaults must match. This skips preview and confirmation. Any replacement output permanently overwrites the original at the same public URL. Later batches do not extend the window.`,
          }),
        ),
      },
      { additionalProperties: false },
    ),
  },
  listProcessingRuns: {
    method: "GET",
    path: runs,
    access,
    summary: ["List manual processing runs", "查询手动处理记录"],
    query: T.Object({
      fileId: opt(str),
      limit: page.limit,
      offset: page.offset,
    }),
    response: T.Object({ items: T.Array(summary), total: int }),
  },
  getProcessingRun: {
    method: "GET",
    path: "/api/processing-runs/{id}",
    access,
    summary: ["Get processing results", "读取处理进度与结果"],
    response: run,
  },
  previewProcessingRun: {
    method: "GET",
    path: "/api/processing-runs/{id}/preview",
    access,
    summary: ["Read private processing preview", "查看私有处理预览"],
    description:
      "Wait for status preview and fetch the sample before preview.expiresAt.",
    conflict: "ProcessingPreview",
    produces: "image/*",
    response: T.String({ format: "binary" }),
  },
  confirmProcessingRun: {
    ...write,
    path: "/api/processing-runs/{id}/confirm",
    summary: ["Apply a previewed transformation", "确认应用预览结果"],
    description:
      "Queue the preview bytes for publication and process the remaining eligible images. Replacements are permanent and preserve public URLs. The sample needs no further plugin call. Confirming an already confirmed run returns its current state.",
    conflict: "ProcessingPreview",
    body: T.Object({}, { additionalProperties: false }),
  },
  cancelProcessingRun: {
    ...write,
    path: "/api/processing-runs/{id}/cancel",
    summary: ["Cancel pending processing", "取消待处理项目"],
    description:
      "Discard the preview and cancel waiting and pending items. Running items may finish and completed changes remain in place.",
    body: T.Object({}, { additionalProperties: false }),
  },
  retryProcessingRun: {
    ...write,
    path: "/api/processing-runs/{id}/retry",
    summary: ["Retry selected failed items", "重试选定的失败项目"],
    description:
      "Send failed items[].id values from this run. Before confirmation only the failed sample can be retried. After confirmation a transform can replace originals directly, reusing a retained sample until it expires. Check external results before retrying to avoid duplicate charges.",
    conflict: "ProcessingRetry",
    body: T.Object({ itemIds: ids, confirmedExternal }),
  },
} as const satisfies Record<string, Contract>;
