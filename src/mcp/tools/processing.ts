import { Type as T } from "@sinclair/typebox";
import { opt } from "../../../shared/contracts/common";
import { processing } from "../../../shared/contracts/processing";
import type {
  ProcessingRun,
  ProcessingSource,
} from "../../../shared/processing";
import { AppError } from "../../core/errors";
import { page, pageSchema, paging, result, tool } from "../tool";

const closed = { additionalProperties: false };
const id = T.String({ minLength: 1, maxLength: 128 });
const runId = T.Object({ id }, closed);
const option = processing.listProcessingOptions.response.items;
const submit = processing.createProcessingRun.body.properties;
// Keep the public union without the HTTP validator's custom discriminator keyword.
const source = T.Unsafe<ProcessingSource>({
  type: "object",
  oneOf: submit.source.oneOf,
});
const optionSummary = T.Pick(option, [
  "name",
  "pluginId",
  "version",
  "kind",
  "external",
]);
const run = processing.getProcessingRun.response;
const runResult = T.Object({
  ...T.Pick(run, ["id", "status", "kind", "confirmed", "external", "preview"])
    .properties,
  items: T.Array(
    T.Pick(run.properties.items.items, [
      "id",
      "fileId",
      "status",
      "currentFileId",
      "resultFileId",
      "error",
    ]),
  ),
});

function projectRun({
  id,
  status,
  kind,
  confirmed,
  external,
  preview,
  items,
}: ProcessingRun) {
  return {
    id,
    status,
    kind,
    confirmed,
    external,
    preview,
    items: items.map(
      ({ id, fileId, status, currentFileId, resultFileId, error }) => ({
        id,
        fileId,
        status,
        currentFileId,
        resultFileId,
        error,
      }),
    ),
  };
}

function matchesSource(a: ProcessingSource, b: ProcessingSource) {
  return a.type === "plugin"
    ? b.type === "plugin" &&
        a.pluginId === b.pluginId &&
        a.version === b.version
    : b.type === "preset" &&
        a.presetId === b.presetId &&
        a.configVersion === b.configVersion;
}

export const processingTools = [
  tool({
    name: "list_processing_options",
    description:
      "List available transforms and organizers. Pass an exact source from the list to see its public parameter schema and defaults. External options send images off-site and may incur charges.",
    zh: "查询可用的转换与归类选项，传入所选来源可查看公开参数和默认值。外部处理会发送图片，可能产生费用。",
    readOnly: true,
    operations: ["listProcessingOptions"],
    input: T.Object({ ...paging, source: opt(source) }, closed),
    output: pageSchema(
      T.Object({
        ...optionSummary.properties,
        source,
        paramsSchema: opt(option.properties.paramsSchema),
        defaultParams: opt(option.properties.defaultParams),
        defaultLocale: opt(option.properties.defaultLocale),
        messages: opt(option.properties.messages),
      }),
    ),
    async run(api, { source, limit = 10, offset = 0 }) {
      const { data } = await api.call("listProcessingOptions", {});
      if (source) {
        const selected = data.find((o) => matchesSource(source, o.source));
        if (!selected)
          throw new AppError(
            "PROCESSING_CHANGED",
            "Refresh processing options",
            409,
          );
        return result(page([selected], 0, 1));
      }
      const items = data
        .slice(offset, offset + limit)
        .map(({ source, name, pluginId, version, kind, external }) => ({
          source,
          name,
          pluginId,
          version,
          kind,
          external,
        }));
      return result(page(items, offset, data.length));
    },
  }),
  tool({
    name: "start_processing",
    description:
      "Submit existing images with a source from list_processing_options. Use one requestId per batch and replay only identical submissions. Organization starts immediately. Transforms normally preview the first image. External processing sends images off-site and may incur charges.",
    zh: "以唯一请求 ID 提交图片，重复提交需保持参数一致。归类立即执行，转换通常先生成样图。外部处理会发送图片，可能产生费用。",
    readOnly: false,
    operations: ["createProcessingRun"],
    input: T.Object(
      {
        fileIds: submit.fileIds,
        source,
        requestId: submit.requestId,
        params: submit.params,
        approvedRunId: submit.approvedRunId,
      },
      closed,
    ),
    output: T.Object({
      ...runResult.properties,
      requestId: opt(
        T.String({
          description:
            "Server audit ID. Keep the original input requestId for replay.",
        }),
      ),
      next: opt(T.String()),
    }),
    async run(api, input) {
      const { data } = await api.call("createProcessingRun", {
        body: { ...input, confirmedExternal: true },
      });
      const submitted = projectRun(data);
      const failed = submitted.items.filter(
        (item) => item.status === "failed",
      ).length;
      if (!failed) return result(submitted);
      const allFailed = failed === submitted.items.length;
      return {
        partial: true,
        isError: allFailed,
        data: allFailed
          ? {
              ...submitted,
              next: "Inspect each error with get_processing_run. Retry eligible failures with retry_processing_items using items[].id.",
            }
          : submitted,
      };
    },
  }),
  tool({
    name: "list_processing_runs",
    description:
      "Find your own manual processing runs, optionally by current file ID. Check history before resubmitting a lost request.",
    zh: "分页查找本人发起的手动处理记录，可按当前图片 ID 筛选。",
    readOnly: true,
    operations: ["listProcessingRuns"],
    input: T.Object({ ...paging, fileId: opt(id) }, closed),
    output: pageSchema(
      processing.listProcessingRuns.response.properties.items.items,
    ),
    async run(api, { fileId, limit = 10, offset = 0 }) {
      const { data } = await api.call("listProcessingRuns", {
        query: { fileId, limit, offset },
      });
      return result(page(data.items, offset, data.total));
    },
  }),
  tool({
    name: "get_processing_run",
    description:
      "Check run status, failures and currentFileId for subsequent lookups. Set preview=true to fetch a private sample only when status is preview.",
    zh: "查询处理进度、逐项错误及当前图片 ID。指定 preview 后，仅在样图就绪时附上私有预览。",
    readOnly: true,
    operations: ["getProcessingRun", "previewProcessingRun"],
    input: T.Object({ id, preview: opt(T.Boolean()) }, closed),
    output: runResult,
    async run(api, { id, preview }) {
      const { data } = await api.call("getProcessingRun", { params: { id } });
      const image =
        preview && data.status === "preview"
          ? await api.image("previewProcessingRun", { params: { id } })
          : undefined;
      return result(projectRun(data), image);
    },
  }),
  tool({
    name: "confirm_processing",
    description:
      "Apply a previewed transform to the batch. Replacements permanently change originals but preserve public URLs. Poll get_processing_run for outcomes.",
    zh: "应用整批转换，永久替换符合条件的原图并保留公开链接。请继续查询任务结果。",
    readOnly: false,
    operations: ["confirmProcessingRun"],
    input: runId,
    output: runResult,
    async run(api, { id }) {
      const { data } = await api.call("confirmProcessingRun", {
        params: { id },
        body: {},
      });
      return result(projectRun(data));
    },
  }),
  tool({
    name: "cancel_processing",
    description:
      "Discard the sample and cancel queued items. Running work may finish. Completed changes remain.",
    zh: "放弃预览并取消排队项目。运行中的项目可能完成，已完成的更改会保留。",
    readOnly: false,
    operations: ["cancelProcessingRun"],
    input: runId,
    output: runResult,
    async run(api, { id }) {
      const { data } = await api.call("cancelProcessingRun", {
        params: { id },
        body: {},
      });
      return result(projectRun(data));
    },
  }),
  tool({
    name: "retry_processing_items",
    description:
      "Resubmit failed items by items[].id, not file ID. Before confirmation only a failed sample is eligible. External retries send image data off-site and may incur further charges. Check status first.",
    zh: "按失败处理项 ID 重试。确认前仅能重试失败的样图。外部重试会发送图片，可能再次计费。",
    readOnly: false,
    operations: ["retryProcessingRun"],
    input: T.Object(
      { id, itemIds: processing.retryProcessingRun.body.properties.itemIds },
      closed,
    ),
    output: runResult,
    async run(api, { id, itemIds }) {
      const { data } = await api.call("retryProcessingRun", {
        params: { id },
        body: { itemIds, confirmedExternal: true },
      });
      return result(projectRun(data));
    },
  }),
];
