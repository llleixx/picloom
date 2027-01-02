import { Type as T, type Static } from "@sinclair/typebox";
import type { ApiOutput } from "../../../shared/api-contract";
import { account } from "../../../shared/contracts/account";
import { administration } from "../../../shared/contracts/administration";
import {
  bool,
  int,
  nullable,
  opt,
  str,
} from "../../../shared/contracts/common";
import { AppError, requireValue, taskCode } from "../../core/errors";
import { result, tool } from "../tool";

const closed = { additionalProperties: false };
const byId = T.Object(
  { id: T.String({ minLength: 1, maxLength: 128 }) },
  closed,
);
const status = account.getStatus.response;
const statistics = account.getStatistics.response;
const profile = administration.getUploadProfile.response;
const pluginStatus = T.Pick(profile.properties.path, [
  "pluginId",
  "version",
  "ready",
  "errorCode",
]);

function boundaries(days: number, timeZone: string) {
  try {
    const today = Temporal.Instant.fromEpochMilliseconds(Date.now())
      .toZonedDateTimeISO(timeZone)
      .toPlainDate();
    // Convert each local midnight independently. The UTC offset can change during the range.
    return Array.from(
      { length: days + 1 },
      (_, i) =>
        today.add({ days: i - days + 1 }).toZonedDateTime(timeZone)
          .epochMilliseconds,
    );
  } catch (e) {
    if (!(e instanceof RangeError)) throw e;
    throw new AppError("INVALID_INPUT", "Invalid time zone", 400, [
      {
        path: "/timeZone",
        message: "Use an IANA time zone such as Asia/Shanghai.",
      },
    ]);
  }
}

function plugin({
  pluginId,
  version,
  ready,
  errorCode,
}: Static<typeof pluginStatus>) {
  return { pluginId, version, ready, errorCode };
}
function storageSummary(
  group: ApiOutput<"getStorageGroup">,
  sources: ApiOutput<"listStorageSources">,
) {
  const byId = new Map(sources.map((s) => [s.id, s]));
  const members = group.members.map(({ instanceId }) => {
    const source = requireValue(byId.get(instanceId));
    const { id, name, usedStorageBytes, maxStorageBytes, maxFileBytes } =
      source;
    const remainingBytes =
      maxStorageBytes == null
        ? null
        : Math.max(0, maxStorageBytes - usedStorageBytes);
    return {
      id,
      name,
      ...plugin(source),
      usedStorageBytes,
      maxStorageBytes,
      remainingBytes,
      maxFileBytes,
    };
  });
  return {
    id: group.id,
    name: group.name,
    replicaCount: group.replicaCount,
    availableCount: members.filter(
      (m) => m.ready && m.remainingBytes !== 0 && m.maxFileBytes !== 0,
    ).length,
    members,
  };
}

export const diagnosticTools = [
  tool({
    name: "get_site_status",
    description:
      "Check Picloom's current storage usage, queues and recent failures. Use a failed fileId with get_image_operations to inspect the cause.",
    zh: "查看当前容量、任务队列和近期失败记录，按图片 ID 继续查询后台作业。",
    readOnly: true,
    operations: ["getStatus"],
    input: T.Object({}, closed),
    output: T.Object({
      ...T.Pick(status, [
        "database",
        "checkedAt",
        "uptimeSeconds",
        "readyFiles",
        "originalBytes",
        "pendingTasks",
        "runningTasks",
        "failedTasks",
        "local",
      ]).properties,
      failures: T.Array(
        T.Pick(status.properties.failures.items, [
          "fileId",
          "kind",
          "error",
          "updatedAt",
        ]),
      ),
    }),
    async run(api) {
      const { data: s } = await api.call("getStatus", {});
      return result({
        database: s.database,
        checkedAt: s.checkedAt,
        uptimeSeconds: s.uptimeSeconds,
        readyFiles: s.readyFiles,
        originalBytes: s.originalBytes,
        local: s.local,
        pendingTasks: s.pendingTasks,
        runningTasks: s.runningTasks,
        failedTasks: s.failedTasks,
        failures: s.failures.map(({ fileId, kind, error, updatedAt }) => ({
          fileId,
          kind,
          error,
          updatedAt,
        })),
      });
    },
  }),
  tool({
    name: "get_site_statistics",
    description:
      "Show daily uploads, imports and current storage for 7, 30 or 90 calendar days including today. Dates use the requested time zone (default UTC). Boundaries are Unix ms, end exclusive.",
    zh: "按指定时区查询含今天在内的近 7、30 或 90 天上传、导入趋势和当前存储用量，默认使用 UTC。",
    readOnly: true,
    operations: ["getStatistics"],
    input: T.Object(
      {
        days: opt(T.Integer({ enum: [7, 30, 90], default: 7 })),
        timeZone: opt(
          T.String({
            minLength: 1,
            maxLength: 128,
            default: "UTC",
            description: "IANA time zone, e.g. America/New_York.",
          }),
        ),
      },
      closed,
    ),
    output: T.Object({
      ...T.Omit(statistics, ["formats"]).properties,
      timeZone: str,
      from: int,
      before: int,
    }),
    async run(api, { days = 7, timeZone = "UTC" }) {
      const boundary = boundaries(days, timeZone);
      const { data } = await api.call("getStatistics", { query: { boundary } });
      return result({
        timeZone,
        from: boundary[0],
        before: boundary[days],
        days: data.days,
        checkedAt: data.checkedAt,
        readyFiles: data.readyFiles,
        originalBytes: data.originalBytes,
        attentionFiles: data.attentionFiles,
        unknownBytes: data.unknownBytes,
        trend: data.trend,
        storage: data.storage,
      });
    },
  }),
  tool({
    name: "get_image_operations",
    description:
      "Inspect an image's replicas and background tasks, failed steps and error codes. Use list_processing_runs for manual jobs.",
    zh: "按图片 ID 查看副本、后台任务、失败步骤和错误码。手动处理记录单独查询。",
    readOnly: true,
    operations: ["getFileOperations"],
    input: byId,
    output: administration.getFileOperations.response,
    async run(api, { id }) {
      const { data } = await api.call("getFileOperations", { params: { id } });
      return result({
        replicas: data.replicas,
        tasks: data.tasks.map(
          ({
            id,
            kind,
            status,
            attempts,
            replicaId,
            pipelineId,
            failedStep,
            error,
            retryError,
          }) => ({
            id,
            kind,
            status,
            attempts,
            replicaId,
            pipelineId,
            failedStep: failedStep && {
              id: failedStep.id,
              name: failedStep.name,
            },
            error: taskCode(error),
            retryError: taskCode(retryError),
          }),
        ),
      });
    },
  }),
  tool({
    name: "diagnose_upload_profile",
    description:
      "Inspect an upload profile's path plugin, linked storage capacity, required replicas and pipeline steps. Current availability does not guarantee space for a particular file. No probe writes.",
    zh: "定位上传配置不可用的原因，检查路径插件、关联存储源容量、副本数和处理链，不执行试写。",
    readOnly: true,
    operations: [
      "listUploadProfiles",
      "getUploadProfile",
      "getStorageGroup",
      "listStorageSources",
      "getPipeline",
    ],
    input: byId,
    output: T.Object({
      id: str,
      name: str,
      enabled: bool,
      available: bool,
      reasonCode: nullable(str),
      path: pluginStatus,
      storage: T.Object({
        id: str,
        name: str,
        replicaCount: int,
        availableCount: int,
        members: T.Array(
          T.Object({
            id: str,
            name: str,
            ...pluginStatus.properties,
            usedStorageBytes: int,
            maxStorageBytes: nullable(int),
            remainingBytes: nullable(int),
            maxFileBytes: opt(int),
          }),
        ),
      }),
      pipelines: T.Array(
        T.Object({
          id: str,
          name: str,
          kind: str,
          steps: T.Array(T.Object({ key: str, ...pluginStatus.properties })),
        }),
      ),
    }),
    async run(api, { id }) {
      const { data: p } = await api.call("getUploadProfile", {
        params: { id },
      });
      const { data: profiles } = await api.call("listUploadProfiles", {});
      const availability = requireValue(
        profiles.find((item) => item.id === id),
      );
      if (!("available" in availability))
        throw new AppError("FORBIDDEN", "Profile unavailable", 403);
      const { data: group } = await api.call("getStorageGroup", {
        params: { id: p.storageGroupId },
      });
      const { data: sources } = await api.call("listStorageSources", {});
      const pipelines = [];
      for (const pipelineId of [p.uploadPipelineId, p.postSavePipelineId]) {
        if (!pipelineId) continue;
        const { data } = await api.call("getPipeline", {
          params: { id: pipelineId },
        });
        pipelines.push({
          id: data.id,
          name: data.name,
          kind: data.kind,
          steps: data.steps.map((step) => ({ key: step.key, ...plugin(step) })),
        });
      }
      return result({
        id: p.id,
        name: p.name,
        enabled: p.enabled,
        available: availability.available,
        reasonCode: availability.reasonCode ?? null,
        path: plugin(p.path),
        storage: storageSummary(group, sources),
        pipelines,
      });
    },
  }),
];
