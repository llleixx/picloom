import { Type as T } from "@sinclair/typebox";
import type { ParamsSchema } from "@picloom/package-rules";
import type { Contract } from "./contract";
import { str, int, bool, nullable, opt, choices, page, ok } from "./common";
import {
  config,
  expectedVersion,
  pluginInput,
  pluginState,
} from "./administration-schemas";

const source = T.Union([
  T.Object(
    { type: T.Literal("plugin"), pluginId: str, version: str },
    { additionalProperties: false },
  ),
  T.Object(
    { type: T.Literal("preset"), presetId: str, configVersion: int },
    { additionalProperties: false },
  ),
]);
const params = T.Record(str, T.Union([str, T.Number(), bool]), {
  maxProperties: 64,
});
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
  paramsSchema: T.Unsafe<ParamsSchema>({
    type: "object",
    additionalProperties: true,
  }),
  defaultParams: params,
  defaultLocale: str,
  messages: T.Record(str, T.Record(str, str)),
});
const fields = {
  name,
  enabled: bool,
  allowMembers: bool,
  dailyLimit: nullable(T.Integer({ minimum: 1, maximum: 1000000 })),
  enabledParams: T.Array(str, { uniqueItems: true }),
  defaultParams: params,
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
      expiresAt: int,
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
    body: T.Object({ pipelineId: str, stepId: str, name }),
    status: 201,
    response: preset,
  },
  createProcessingRun: {
    ...write,
    path: runs,
    summary: ["Process existing images", "处理已有图片"],
    description:
      "Use a new requestId for each operation. Transform runs render the first image for approval. External calls require confirmedExternal. Personal tokens also need files:organize for organization or files:upload and files:delete for transformation.",
    body: T.Object(
      {
        fileIds: ids,
        source,
        params: opt(params),
        requestId: T.String({ minLength: 1, maxLength: 128 }),
        confirmedExternal: opt(bool),
        approvedRunId: opt(str),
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
    produces: "image/*",
    response: T.String({ format: "binary" }),
  },
  confirmProcessingRun: {
    ...write,
    path: "/api/processing-runs/{id}/confirm",
    summary: ["Apply a previewed transformation", "确认应用预览结果"],
    body: T.Object({}, { additionalProperties: false }),
  },
  cancelProcessingRun: {
    ...write,
    path: "/api/processing-runs/{id}/cancel",
    summary: ["Cancel pending processing", "取消待处理项目"],
    body: T.Object({}, { additionalProperties: false }),
  },
  retryProcessingRun: {
    ...write,
    path: "/api/processing-runs/{id}/retry",
    summary: ["Retry selected failed items", "重试选定的失败项目"],
    body: T.Object({ itemIds: ids, confirmedExternal: opt(bool) }),
  },
} as const satisfies Record<string, Contract>;
