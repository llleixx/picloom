import type { FileContext, Metadata } from "@picloom/plugin-sdk";
import type { OrganizationUpdate } from "../../shared/organization";
import { parseOrganizationUpdate, type Organization } from "./organization";
import type { Processing } from "./processing";
import { verifySiteAccess, type Identity } from "./auth";
import { messageText } from "../../shared/config";
import { pluginErrorCode } from "./errors";
import type { TemporarySpace } from "../infra/temporary-space";
import { isPluginError } from "@picloom/plugin-sdk";
import type { ProcessingResult } from "../../shared/api";
import { assertJson, pipelineData } from "./pipeline-data";
import { basename, join } from "node:path";
import { processorOutputs } from "./processor-output";
import { identify } from "../infra/images";
import { checkStorageCapacity } from "./storage-capacity";
import { replaceFile } from "./file-replacement";
import type {
  Persistence,
  Repositories,
  Task,
  FileRecord,
  Replica,
} from "../persistence/port";
import { entity } from "../persistence/port";
import { createStructuredLogger, type PluginManager } from "../plugins/manager";
import { type Context } from "../plugins/api";
import type { Settings } from "../config";
import { AppError, Conflict, detailedError, requireValue } from "./errors";
import { InFlight, Mutex } from "./concurrency";
import { fileInput, scopedInput, publicPath } from "../infra/files";
import type { ImageCache } from "./cache";
const terminal = (t: Task) =>
  ["success", "failed", "cancelled"].includes(t.status);
const dispositionRank = { pass: 0, block: 1, delete: 2 } as const;
export class TaskExecutor {
  private stopping = false;
  private paused = false;
  private dispatchRequested = false;
  private dispatching?: Promise<string[]>;
  private mutex = new Mutex();
  private cleanupMutex = new Mutex();
  private cleaning = new Set<string>();
  private running = new Map<
    string,
    { fileId: string; kind: Task["kind"]; promise: Promise<void> }
  >();
  private waiters = new Map<string, Set<(error?: unknown) => void>>();
  private controllers = new Map<
    string,
    { fileId: string; kind: Task["kind"]; controller: AbortController }
  >();
  constructor(
    private db: Persistence,
    private plugins: PluginManager,
    private config: Settings,
    private flight: InFlight,
    private cache: ImageCache,
    private temporary: TemporarySpace,
    private organization: Organization,
    private processing: Processing,
    private download: (
      file: FileRecord,
      path: string,
      signal: AbortSignal,
    ) => Promise<void>,
    private beforeDelete?: () => Promise<void>,
    private writeFaults: {
      beforeWrite?(): Promise<void>;
      afterWrite?(): Promise<void>;
    } = {},
  ) {}
  private notify(fileId: string, error?: unknown) {
    for (const wake of this.waiters.get(fileId) ?? []) wake(error);
  }
  async waitForFirstWrite(fileId: string, signal: AbortSignal) {
    let dispatch = true;
    for (;;) {
      // Subscribe before reading state so a committed result cannot be missed.
      let wake!: (error?: unknown) => void;
      const changed = new Promise<unknown>((resolve) => {
        wake = resolve;
      });
      const listeners = this.waiters.get(fileId) ?? new Set();
      listeners.add(wake);
      this.waiters.set(fileId, listeners);
      const abort = () => wake(signal.reason);
      signal.addEventListener("abort", abort, { once: true });
      try {
        signal.throwIfAborted();
        if (this.stopping)
          throw new AppError("UNAVAILABLE", "Service stopping", 503);
        if (dispatch) {
          dispatch = false;
          void this.dispatch().catch(wake);
        }
        const state = await this.db.read(async (r) => ({
          file: requireValue(await r.file(fileId)),
          replicas: await r.replicas(fileId),
          tasks: await r.tasks(fileId),
        }));
        if (state.file.status !== "preparing")
          throw new Conflict("Upload is no longer preparing");
        if (state.replicas.some((replica) => replica.status === "ready"))
          return;
        const unfinished = state.tasks.some(
          (task) =>
            task.kind === "write" &&
            (task.status === "running" ||
              (task.status === "pending" && task.attempts === 0)),
        );
        if (!unfinished)
          throw new AppError("UPLOAD_FAILED", "All storage writes failed", 502);
        const error = await changed;
        if (error) throw error;
      } finally {
        signal.removeEventListener("abort", abort);
        listeners.delete(wake);
        if (!listeners.size) this.waiters.delete(fileId);
      }
    }
  }
  cancel(fileId: string) {
    this.notify(fileId);
    for (const item of this.controllers.values())
      if (item.fileId === fileId && item.kind !== "delete")
        item.controller.abort();
  }
  private context(signal: AbortSignal): Context {
    const requestId = crypto.randomUUID();
    return {
      signal,
      requestId,
      log: createStructuredLogger({ requestId }),
    };
  }
  // Share admission with dispatch and recovery, including tasks admitted before DB claim.
  async manage<T>(fileId: string, operation: (r: Repositories) => Promise<T>) {
    return this.cleanupMutex.run(() =>
      this.mutex.run(async () => {
        if ([...this.running.values()].some((task) => task.fileId === fileId))
          throw new AppError(
            "BUSY",
            "File has a running task; retry later",
            409,
          );
        return this.db.transaction(async (r) => {
          const file = requireValue(await r.file(fileId));
          if (
            file.status === "preparing" ||
            (await r.replicas(fileId)).some(
              (replica) => replica.status === "writing",
            ) ||
            (await r.tasks(fileId)).some((task) => task.status === "running")
          )
            throw new AppError(
              "BUSY",
              "File has a running operation; retry later",
              409,
            );
          return operation(r);
        });
      }),
    );
  }
  async detach(
    fileId: string,
    replicaId?: string,
    includeLast = true,
    identity?: Identity,
  ) {
    const whole = await this.manage(fileId, async (r) => {
      if (identity) await verifySiteAccess(r, identity, "site:files");
      const file = requireValue(await r.file(fileId));
      const replicas = await r.replicas(fileId);
      const target = replicaId
        ? requireValue(await r.replica(replicaId))
        : undefined;
      if (target && target.file_id !== fileId)
        throw new AppError("NOT_FOUND", "Replica not found", 404);
      if (target?.status === "deleted") return false;
      const whole =
        !target ||
        !replicas.some(
          (replica) => replica.id !== target.id && replica.status === "ready",
        );
      if (whole && target && !includeLast)
        throw new AppError("LAST_REPLICA", "No other available replica", 409);
      for (const task of await r.tasks(fileId)) {
        if (
          (!whole && task.replica_id !== replicaId) ||
          !["pending", "failed"].includes(task.status)
        )
          continue;
        await this.cancelPending(r, task);
      }
      for (const replica of replicas) {
        if (
          (!whole && replica.id !== replicaId) ||
          replica.status === "deleted"
        )
          continue;
        replica.status = "deleted";
        await r.saveReplica(replica);
      }
      if (whole && file.status !== "deleted") {
        const previous = file.status;
        file.status = "deleted";
        file.last_error = null;
        await r.saveFile(file, previous);
      }
      return whole;
    });
    if (whole) {
      await this.cleanupMutex.run(() => this.removeDeleted(fileId));
    }
    return { whole };
  }
  async terminateReplica(
    fileId: string,
    replicaId: string,
    identity?: Identity,
  ) {
    const deleted = await this.cleanupMutex.run(() =>
      this.mutex.run(() =>
        this.db.transaction(async (r) => {
          if (identity) await verifySiteAccess(r, identity, "site:files");
          const replica = requireValue(await r.replica(replicaId));
          if (replica.file_id !== fileId)
            throw new AppError("NOT_FOUND", "Replica not found", 404);
          if (!["delete_failed", "deleted"].includes(replica.status))
            throw new Conflict(
              "Only deletion-failed replicas can be marked as deleted",
            );
          const tasks = (await r.tasks(fileId)).filter(
            (t) => t.replica_id === replicaId,
          );
          if (tasks.some((t) => t.status === "running"))
            throw new Conflict("Replica has a running task");
          for (const task of tasks) {
            if (task.status !== "pending") continue;
            task.status = "cancelled";
            task.next_run_at = null;
            await r.saveTask(task, "pending");
          }
          if (replica.status !== "deleted") {
            replica.status = "deleted";
            await r.saveReplica(replica);
          }
          return this.finishDeletion(r, fileId);
        }),
      ),
    );
    if (deleted) await this.cleanupMutex.run(() => this.removeDeleted(fileId));
  }
  async retryError(
    r: Repositories,
    task: Task,
    file: FileRecord,
  ): Promise<string | null> {
    if (
      task.status !== "failed" ||
      (task.kind === "delete"
        ? !["ready", "blocked", "failed", "deleting", "delete_failed"].includes(
            file.status,
          )
        : task.kind === "write"
          ? !["ready", "blocked"].includes(file.status)
          : file.status !== "ready")
    )
      return "CONFLICT";
    const replica = task.replica_id ? await r.replica(task.replica_id) : null;
    if (
      task.kind !== "action" &&
      (!replica ||
        replica.status !==
          (task.kind === "write" ? "write_failed" : "delete_failed"))
    )
      return "CONFLICT";
    if (
      replica &&
      !this.plugins.isReady(replica.storage_instance_id, "storage")
    )
      return "INSTANCE_UNAVAILABLE";
    if (
      task.kind === "action" &&
      (!task.pipeline_id || !(await r.pipeline(task.pipeline_id)))
    )
      return "PIPELINE_MISSING";
    if (task.kind !== "delete") {
      const hasTemp =
        !!file.temp_path &&
        (await Bun.file(
          join(this.config.root, "temp", file.temp_path),
        ).exists());
      const hasReplica = (await r.replicas(file.id)).some(
        (x) =>
          x.status === "ready" &&
          this.plugins.isReady(x.storage_instance_id, "storage"),
      );
      if (!hasTemp && !hasReplica) return "REPAIR_SOURCE_MISSING";
    }
    return null;
  }
  async retry(id: string, identity?: Identity) {
    await this.cleanupMutex.run(() =>
      this.mutex.run(async () => {
        await this.db.transaction(async (r) => {
          if (identity) await verifySiteAccess(r, identity, "site:operations");
          const task = requireValue(await r.task(id));
          const file = requireValue(await r.file(task.file_id));
          const problem = await this.retryError(r, task, file);
          if (problem)
            throw new AppError(problem, "Task cannot be retried", 409);
          task.status = "pending";
          task.manual_retry = true;
          task.next_run_at = Date.now();
          task.last_error = null;
          await r.saveTask(task, "failed");
          if (task.kind === "delete" && file.status === "delete_failed") {
            file.status = "deleting";
            file.last_error = null;
            await r.saveFile(file, "delete_failed");
          }
        });
      }),
    );
  }
  private async removeDeleted(fileId: string) {
    if (!(await this.db.read((r) => r.file(fileId)))) return;
    await this.releaseTemporary(fileId);
    await this.flight.wait(fileId);
    await this.cache.remove(fileId);
    await this.db.transaction((r) => r.deleteFile(fileId));
  }
  private async releaseTemporary(fileId: string) {
    const file = requireValue(await this.db.read((r) => r.file(fileId)));
    if (!file.temp_path || file.status === "preparing") return;
    const needsSource = (tasks: Task[]) =>
      tasks.some(
        (task) =>
          task.kind !== "delete" &&
          ["pending", "running"].includes(task.status),
      );
    if (needsSource(await this.db.read((r) => r.tasks(fileId)))) return;
    await this.flight.wait(fileId);
    const released = await this.db.transaction(async (r) => {
      const current = requireValue(await r.file(fileId));
      if (!current.temp_path || needsSource(await r.tasks(fileId))) return;
      const name = current.temp_path;
      current.temp_path = null;
      await r.saveFile(current, current.status);
      if (!(await r.temporaryInUse(name))) return name;
    });
    if (released)
      await this.temporary.remove(join(this.config.root, "temp", released));
  }
  private async cancelPending(r: Repositories, task: Task) {
    if (task.manual_item_id)
      return this.processing.fail(r, task, "FILE_DELETING", true);
    task.status = "cancelled";
    task.next_run_at = null;
    await r.saveTask(task);
  }
  private async cleanup(file: FileRecord) {
    if (["failed", "deleting"].includes(file.status)) {
      this.cancel(file.id);
      await this.flight.wait(file.id);
      await this.db.transaction(async (r) => {
        const current = requireValue(await r.file(file.id));
        if (!["failed", "deleting"].includes(current.status)) return;
        if (current.status === "failed") {
          current.status = "deleting";
          current.last_error = null;
          await r.saveFile(current, "failed");
        }
        const replicas = await r.replicas(file.id),
          tasks = await r.tasks(file.id);
        for (const task of tasks) {
          if (
            task.kind !== "delete" &&
            (!terminal(task) ||
              (task.kind === "write" && task.status === "failed"))
          ) {
            await this.cancelPending(r, task);
          }
        }
        for (const replica of replicas) {
          if (replica.status === "deleted") continue;
          if (replica.status === "pending") {
            replica.status = "deleted";
            await r.saveReplica(replica);
            continue;
          }
          // A terminal deletion task is a stop, not permission to start a new retry budget.
          if (
            tasks.some(
              (t) => t.replica_id === replica.id && t.kind === "delete",
            )
          )
            continue;
          replica.status = "delete_pending";
          await r.saveReplica(replica);
          await r.insertTask({
            ...entity(),
            kind: "delete",
            file_id: file.id,
            replica_id: replica.id,
            pipeline_id: null,
            status: "pending",
            attempts: 0,
            next_run_at: Date.now(),
            last_error: null,
          });
        }
      });
    }
    await this.releaseTemporary(file.id);
    const deleted = await this.db.transaction((r) =>
      this.finishDeletion(r, file.id),
    );
    if (deleted) await this.removeDeleted(file.id);
  }
  private async finishDeletion(r: Repositories, fileId: string) {
    const current = requireValue(await r.file(fileId));
    if (current.status === "deleted") return true;
    if (!["deleting", "delete_failed"].includes(current.status)) return false;
    const tasks = await r.tasks(fileId);
    if (tasks.some((t) => !terminal(t))) return false;
    const unresolved = (await r.replicas(fileId)).some(
      (x) => x.status !== "deleted",
    );
    const status = unresolved ? "delete_failed" : "deleted";
    const error = unresolved ? "DELETE_FAILED" : null;
    if (current.status === status && current.last_error === error) return false;
    const previous = current.status;
    current.status = status;
    current.last_error = error;
    await r.saveFile(current, previous);
    return !unresolved;
  }
  private async claim(id: string) {
    return this.db.transaction(async (r) => {
      const task = await r.task(id);
      if (!task) return null;
      if (task.status !== "pending" || task.next_run_at! > Date.now())
        return null;
      const file = requireValue(await r.file(task.file_id));
      if (
        task.kind === "delete"
          ? !["ready", "blocked", "failed", "deleting"].includes(file.status)
          : task.kind === "write"
            ? !(
                ["ready", "blocked"].includes(file.status) ||
                (file.status === "preparing" && task.attempts === 0)
              )
            : file.status !== "ready"
      )
        return null;
      const replica = task.replica_id
        ? requireValue(await r.replica(task.replica_id))
        : null;
      if (replica?.status === "deleted") return null;
      if (task.manual_item_id) await this.processing.claim(r, task);
      task.status = "running";
      task.attempts++;
      await r.saveTask(task, "pending");
      if (replica && task.kind !== "action") {
        replica.status = task.kind === "write" ? "writing" : "deleting";
        await r.saveReplica(replica);
      }
      return { task, file, replica };
    });
  }
  private pipelineSteps(pipelineId: string | null) {
    return this.db.read(async (r) => {
      const pipeline = pipelineId ? await r.pipeline(pipelineId) : null;
      if (!pipeline || pipeline.kind !== "post_save")
        throw new AppError(
          "PIPELINE_MISSING",
          "Post-save pipeline was deleted",
        );
      return r.steps(pipeline.id);
    });
  }
  private async run({
    task,
    file,
    replica,
  }: {
    task: Task;
    file: FileRecord;
    replica: Replica | null;
  }) {
    if (task.kind === "delete") await this.flight.wait(file.id);
    const id = task.id,
      controller = new AbortController(),
      end = this.flight.enter(file.id);
    this.controllers.set(id, { fileId: file.id, kind: task.kind, controller });
    const timeout = setTimeout(
      () => controller.abort(new Error("Task timed out")),
      120_000,
    );
    let repairPath: string | undefined;
    const sourcePath = async () => {
      if (file.temp_path) {
        const path = join(this.config.root, "temp", file.temp_path);
        if (await Bun.file(path).exists()) return path;
      }
      if (repairPath) return repairPath;
      const hasSource = await this.db.read(async (r) =>
        (await r.replicas(file.id)).some((x) => x.status === "ready"),
      );
      if (!hasSource)
        throw new AppError(
          "REPAIR_SOURCE_MISSING",
          "No source is available for repair",
          409,
        );
      repairPath = this.temporary.create(file.byte_size ?? 0);
      await this.download(file, repairPath, controller.signal);
      return repairPath;
    };
    let lease: ReturnType<PluginManager["acquire"]> | undefined;
    let activeStep: { id: string; name: string } | undefined;
    let decision: "pass" | "block" | "delete" = "pass";
    const results: ProcessingResult[] = [];
    let organizationUpdate: OrganizationUpdate = {};
    let draft: ReturnType<Organization["stageManualChanges"]> | undefined;
    let preview: { path: string; metadata: Metadata } | undefined;
    const finishAction = async (
      r: Repositories,
      current: FileRecord,
      replacement?: FileRecord,
    ) => {
      if (task.manual_item_id) {
        const result = results[0];
        const accepted =
          result?.organization && draft
            ? {
                ...result,
                organization: await draft.commit(r, result.organization),
              }
            : result;
        await this.processing.finish(r, task, current, accepted, {
          replacementId: replacement?.id,
          preview,
        });
        if (!replacement) return;
        replacement.processing_results_json = current.processing_results_json;
      } else {
        if (decision !== "delete")
          await this.organization.write(
            r,
            current.id,
            current.owner_id,
            organizationUpdate,
            { ignoreMissing: true },
          );
        const target = replacement ?? current;
        target.processing_results_json = results.length ? results : null;
      }
      if (replacement) {
        await replaceFile(
          r,
          this.organization,
          current,
          replacement,
          decision === "block" ? "blocked" : "ready",
        );
      } else {
        if (decision !== "pass")
          current.status = decision === "block" ? "blocked" : "deleting";
        await r.saveFile(current, "ready");
      }
    };
    const owned = new Set<string>();
    let replacement: FileRecord | undefined;
    let writeCompleted = false;
    try {
      if (this.stopping) controller.abort();
      controller.signal.throwIfAborted();
      const ctx = this.context(controller.signal);
      if (task.kind === "action") {
        let record: FileContext = {
          id: file.id,
          createdAt: file.created_at,
          origin: { kind: file.origin_kind, userId: file.origin_user_id },
          ownerId: file.owner_id,
          organization: await this.db.read((r) =>
            this.organization.read(r, file.id),
          ),
        };
        const manual = task.manual_item_id
          ? await this.processing.start(task.manual_item_id, file)
          : undefined;
        const steps = manual
          ? manual.stage
            ? [{ id: manual.stepId, stage: manual.stage }]
            : []
          : await this.pipelineSteps(task.pipeline_id);
        let path = manual?.artifact?.path;
        let metadata: Metadata = manual?.artifact?.metadata ?? {
          mimeType: file.mime_type,
          byteSize: file.byte_size,
          width: file.width,
          height: file.height,
        };
        let replaced = !!manual?.artifact;
        const data = pipelineData();
        for (const step of steps) {
          activeStep = { id: step.id, name: step.id };
          const stage =
            "stage" in step
              ? step.stage
              : this.plugins.acquire(step.plugin_instance_id, "post_save");
          try {
            controller.signal.throwIfAborted();
            if (
              (await this.db.read((r) => r.file(file.id)))?.status !== "ready"
            )
              throw new AppError(
                "FILE_DELETING",
                "File is no longer available",
              );
            const definition = this.plugins.definition(stage.record);
            activeStep.name = messageText(
              definition,
              definition.defaultLocale,
              "package.name",
            );
            if (path === undefined) {
              path = await sourcePath();
              metadata = await identify(
                path,
                this.config.maxPixels,
                controller.signal,
              );
            }
            const scope = scopedInput(
              fileInput(path, metadata),
              controller.signal,
            );
            const outputs = processorOutputs(
              this.temporary,
              owned,
              this.config.maxUploadBytes,
              controller.signal,
            );
            let active = true;
            if (manual)
              draft = this.organization.stageManualChanges(
                record,
                manual.kind,
                controller.signal,
                () => active,
              );
            const catalog =
              draft?.catalog ??
              this.organization.scope(
                file.owner_id,
                controller.signal,
                () => active,
              );
            try {
              if (manual) {
                await this.processing.beforeInvoke(manual.stepId, file);
                controller.signal.throwIfAborted();
              }
              const result = await stage.runtime.process(
                {
                  operationId: manual?.stepId ?? `${id}:${step.id}`,
                  ...(manual ? { manual: { params: manual.params } } : {}),
                  record: structuredClone(record),
                  publicPath: publicPath(file.public_prefix, file.logical_key),
                  url:
                    this.config.imageOrigin +
                    publicPath(file.public_prefix, file.logical_key),
                  file: scope.file,
                  writeOutput: outputs.writeOutput,
                  limits: {
                    maxDimension: this.config.maxDimension,
                    maxPixels: this.config.maxPixels,
                  },
                  currentDisposition: decision,
                  previousResults: structuredClone(results),
                },
                { ...ctx, data, organization: catalog },
              );
              active = false;
              controller.signal.throwIfAborted();
              if (
                !result ||
                typeof result !== "object" ||
                Array.isArray(result) ||
                !["pass", "replace", "block", "delete"].includes(
                  result.status,
                ) ||
                (manual &&
                  ((result.status !== "pass" && result.status !== "replace") ||
                    (manual.kind === "transform" && "organization" in result) ||
                    (manual.kind === "organize" &&
                      result.status === "replace"))) ||
                Object.keys(result).some(
                  (key) =>
                    !["status", "output", "organization", "details"].includes(
                      key,
                    ),
                ) ||
                (result.status === "replace"
                  ? !result.output
                  : "output" in result)
              )
                throw new AppError("PLUGIN_RESULT", "Invalid Post-save result");
              let nextPath = path,
                nextMetadata = metadata;
              if (result.status === "replace") {
                nextPath = await outputs.accept(result.output);
                nextMetadata = await identify(
                  nextPath,
                  this.config.maxPixels,
                  controller.signal,
                );
                if (
                  nextMetadata.width! > this.config.maxDimension ||
                  nextMetadata.height! > this.config.maxDimension
                )
                  throw new AppError(
                    "INVALID_PARAMS",
                    "Output exceeds dimension limit",
                  );
              }
              let next: Awaited<ReturnType<Organization["applyUpdate"]>>;
              let completed: ProcessingResult;
              try {
                if (result.details !== undefined) {
                  if (
                    !result.details ||
                    typeof result.details !== "object" ||
                    Array.isArray(result.details)
                  )
                    throw new Error();
                  assertJson(result.details);
                }
                next = manual
                  ? {
                      organization: record.organization,
                      update:
                        result.organization === undefined
                          ? {}
                          : parseOrganizationUpdate(result.organization),
                    }
                  : await this.organization.applyUpdate(
                      file.owner_id,
                      record.organization,
                      result.organization,
                    );
                completed = {
                  stepId: step.id,
                  pluginId: stage.record.plugin_id,
                  pluginVersion: stage.record.plugin_version,
                  completedAt: Date.now(),
                  status: result.status,
                  ...(result.organization !== undefined
                    ? { organization: next.update }
                    : {}),
                  ...(result.details !== undefined
                    ? { details: JSON.parse(JSON.stringify(result.details)) }
                    : {}),
                };
                if (
                  Buffer.byteLength(JSON.stringify([...results, completed])) >
                  64 * 1024
                )
                  throw new Error();
              } catch {
                throw new AppError(
                  "PROCESSING_RESULT_INVALID",
                  "Invalid organization or processing results; results must total at most 64 KiB",
                );
              }
              // Content, organization and disposition are accepted together.
              results.push(completed);
              path = nextPath;
              metadata = nextMetadata;
              replaced ||= result.status === "replace";
              record = { ...record, organization: next.organization };
              organizationUpdate = { ...organizationUpdate, ...next.update };
              if (result.status === "block" || result.status === "delete") {
                if (dispositionRank[result.status] > dispositionRank[decision])
                  decision = result.status;
              }
            } finally {
              active = false;
              await outputs.close();
              await scope.close();
            }
          } finally {
            await stage.release();
          }
        }
        activeStep = undefined;
        controller.signal.throwIfAborted();
        if (replaced && manual?.preview) {
          preview = { path: path!, metadata };
        } else if (replaced && decision !== "delete") {
          const nextId = crypto.randomUUID();
          const next: FileRecord = {
            ...file,
            ...entity(),
            id: nextId,
            logical_key: `.replacements/${nextId}`,
            storage_key: `.picloom-replacement/${nextId}`,
            mime_type: metadata.mimeType,
            byte_size: metadata.byteSize,
            width: metadata.width,
            height: metadata.height,
            temp_path: basename(path!),
            status: "preparing",
            processing_results_json: null,
            last_error: null,
          };
          await this.db.transaction(async (r) => {
            if ((await r.file(file.id))?.status !== "ready")
              throw new AppError(
                "FILE_DELETING",
                "File is no longer available",
              );
            const targets = (await r.replicas(file.id)).filter(
              (replica) => replica.status !== "deleted",
            );
            if (!targets.length)
              throw new AppError(
                "STORAGE_TARGET_MISSING",
                "No managed storage target remains",
              );
            for (const target of targets) {
              const targetInstance = requireValue(
                await r.instance(target.storage_instance_id),
              );
              const maxFileBytes = this.plugins.maxFileBytes(targetInstance);
              if (
                maxFileBytes !== undefined &&
                (next.byte_size ?? 0) > maxFileBytes
              )
                throw detailedError(
                  "STORAGE_FILE_TOO_LARGE",
                  `Replacement (${next.byte_size ?? 0} B) exceeds storage source limit (${maxFileBytes} B)`,
                  413,
                  { size: next.byte_size ?? 0, limit: maxFileBytes },
                );
              await checkStorageCapacity(
                r,
                target.storage_instance_id,
                next.byte_size ?? 0,
              );
            }
            await r.insertFile(next);
            for (const target of targets) {
              const replica: Replica = {
                ...entity(),
                file_id: next.id,
                storage_instance_id: target.storage_instance_id,
                status: "pending",
                locator_json: null,
              };
              await r.insertReplica(replica);
              await r.insertTask({
                ...entity(),
                kind: "write",
                file_id: next.id,
                replica_id: replica.id,
                pipeline_id: null,
                status: "pending",
                attempts: 0,
                next_run_at: Date.now(),
                last_error: null,
              });
            }
          });
          replacement = next;
          owned.delete(path!);
          await this.waitForFirstWrite(next.id, controller.signal);
        }
      } else {
        lease = this.plugins.acquire(replica!.storage_instance_id, "storage");
        const storage = lease.runtime as import("../plugins/api").StoragePlugin;
        if (task.kind === "write") {
          const maxFileBytes = this.plugins.maxFileBytes(lease.record);
          const actualBytes =
            file.byte_size ?? Bun.file(await sourcePath()).size;
          if (maxFileBytes !== undefined && actualBytes > maxFileBytes)
            throw detailedError(
              "STORAGE_FILE_TOO_LARGE",
              `File size (${actualBytes} B) exceeds storage source limit (${maxFileBytes} B)`,
              413,
              { size: actualBytes, limit: maxFileBytes },
            );
          const path = await sourcePath();
          // Source preparation may have outlived a concurrent deletion.
          const current = requireValue(
            await this.db.read((r) => r.file(file.id)),
          );
          if (!["preparing", "ready", "blocked"].includes(current.status))
            throw new AppError(
              "FILE_DELETING",
              "File no longer accepts writes",
              409,
            );
          const scope = scopedInput(
            fileInput(path, {
              mimeType: file.mime_type,
              byteSize: file.byte_size,
              width: file.width,
              height: file.height,
            }),
            controller.signal,
          );
          try {
            if (file.status === "preparing")
              await this.writeFaults.beforeWrite?.();
            controller.signal.throwIfAborted();
            const result = await storage.write(
              {
                operationId: id,
                fileId: file.id,
                storageKey: file.storage_key,
                file: scope.file,
              },
              ctx,
            );
            replica!.locator_json = result.locator ?? null;
            writeCompleted = true;
          } finally {
            await scope.close();
          }
          if (file.status === "preparing")
            await this.writeFaults.afterWrite?.();
          replica!.status = "ready";
        } else {
          await this.beforeDelete?.();
          try {
            await storage.delete(
              {
                operationId: id,
                storageKey: file.storage_key,
                locator: replica!.locator_json,
              },
              ctx,
            );
          } catch (error) {
            if (!isPluginError(error) || error.code !== "NOT_FOUND")
              throw error;
          }
          replica!.status = "deleted";
        }
      }
      // Cancellation cannot undo a confirmed write. Publication is checked separately.
      if (!writeCompleted) controller.signal.throwIfAborted();
      await this.db.transaction(async (r) => {
        const current = requireValue(await r.task(id));
        if (current.status !== "running") throw new Conflict();
        if (task.kind === "action") {
          const currentFile = requireValue(await r.file(file.id));
          if (currentFile.status !== "ready")
            throw new AppError("FILE_DELETING", "File is no longer available");
          if (replacement) {
            const next = requireValue(await r.file(replacement.id));
            if (
              next.status !== "preparing" ||
              !(await r.replicas(next.id)).some(
                (replica) => replica.status === "ready",
              )
            )
              throw new Conflict("Replacement is no longer available");
            await finishAction(r, currentFile, next);
            await r.moveUploadSession(file.id, next.id);
            current.file_id = next.id;
          } else {
            await finishAction(r, currentFile);
          }
        }
        if (task.manual_item_id) return;
        current.status = "success";
        current.last_error = null;
        current.next_run_at = null;
        if (replica) await r.saveReplica(replica);
        await r.saveTask(current, "running");
      });
      if (preview) owned.delete(preview.path);
      if (decision === "delete" || replacement) this.cancel(file.id);
    } catch (error) {
      if (replacement) {
        this.cancel(replacement.id);
        await this.db.transaction(async (r) => {
          const next = await r.file(replacement!.id);
          if (next?.status !== "preparing") return;
          next.status = "failed";
          await r.saveFile(next, "preparing");
        });
      }
      await this.db.transaction(async (r) => {
        const t = requireValue(await r.task(id)),
          f = requireValue(await r.file(file.id));
        if (t.status !== "running") return;
        // Input cleanup or persistence may fail after storage has confirmed success.
        // Keep that result atomic with task completion; it must never become a retry.
        if (writeCompleted && replica) {
          replica.status = "ready";
          t.status = "success";
          t.next_run_at = null;
          t.last_error = null;
          await r.saveReplica(replica);
          await r.saveTask(t, "running");
          return;
        }
        const cancelled = t.kind === "action" && f.status === "deleting";
        const code =
          error instanceof AppError
            ? error.code
            : isPluginError(error)
              ? pluginErrorCode(error.code)
              : t.kind === "delete"
                ? "DELETE_FAILED"
                : t.kind === "write"
                  ? "WRITE_FAILED"
                  : "ACTION_FAILED";
        if (t.manual_item_id)
          return this.processing.fail(r, t, code, cancelled);
        // Never overwrite a concurrent user deletion. Keep completed decisions even
        // when a later plugin throws, times out or returns an invalid result.
        if (t.kind === "action" && f.status === "ready" && results.length) {
          await finishAction(r, f);
        }
        if (replica) {
          replica.status =
            t.kind === "write" ? "write_failed" : "delete_failed";
          await r.saveReplica(replica);
        }
        const retryable =
          (t.kind !== "action" || decision === "pass") &&
          !(
            error instanceof AppError &&
            [
              "TOO_LARGE",
              "STORAGE_FILE_TOO_LARGE",
              "TEMP_MISSING",
              "REPAIR_SOURCE_MISSING",
              "PIPELINE_MISSING",
              "PROCESSING_RESULT_INVALID",
              "PLUGIN_RESULT",
            ].includes(error.code)
          ) &&
          (!isPluginError(error) || error.retryable);
        t.status = cancelled
          ? "cancelled"
          : !t.manual_retry && retryable && t.attempts < this.config.retryLimit
            ? "pending"
            : "failed";
        t.next_run_at =
          t.status === "pending" ? Date.now() + 1000 * 2 ** t.attempts : null;
        t.last_error = cancelled ? null : code;
        if (t.last_error && activeStep) {
          const failure = { code: t.last_error, step: activeStep };
          t.last_error = JSON.stringify(failure);
          console.error(
            JSON.stringify({
              event: "pipeline_failed",
              taskId: id,
              fileId: file.id,
              ...failure,
            }),
          );
        }
        await r.saveTask(t, "running");
      });
      if (decision === "delete") this.cancel(file.id);
    } finally {
      clearTimeout(timeout);
      try {
        await lease?.release();
      } finally {
        try {
          for (const path of owned) await this.temporary.remove(path);
          if (repairPath) await this.temporary.remove(repairPath);
        } finally {
          this.controllers.delete(id);
          end();
          this.notify(file.id);
        }
      }
    }
  }
  // Concurrent completion notifications share one admission loop.
  dispatch(): Promise<string[]> {
    if (this.paused || this.stopping) return Promise.resolve([]);
    this.dispatchRequested = true;
    if (!this.dispatching) {
      this.dispatching = (async () => {
        const started: string[] = [];
        do {
          this.dispatchRequested = false;
          started.push(...(await this.dispatchOnce()));
        } while (this.dispatchRequested && !this.paused && !this.stopping);
        return started;
      })().finally(() => {
        this.dispatching = undefined;
        if (this.dispatchRequested) this.refill();
      });
    }
    return this.dispatching;
  }
  private refill() {
    void this.dispatch().catch(() => {
      console.error(JSON.stringify({ event: "task_dispatch_failed" }));
    });
  }
  private executionFailed(task: Task) {
    this.notify(
      task.file_id,
      new AppError("UPLOAD_FAILED", "Task execution failed", 500),
    );
    console.error(
      JSON.stringify({ event: "task_execution_failed", taskId: task.id }),
    );
  }
  private concurrency(kind: Task["kind"]) {
    return kind === "write"
      ? this.config.writeConcurrency
      : kind === "action"
        ? this.config.postSaveConcurrency
        : this.config.deleteConcurrency;
  }
  private runningCount(kind: Task["kind"]) {
    return [...this.running.values()].filter((task) => task.kind === kind)
      .length;
  }
  // The lock protects admission only; plugin work runs outside it.
  private async dispatchOnce() {
    return this.mutex.run(async () => {
      if (this.paused || this.stopping) return [];
      const started: string[] = [];
      for (const kind of ["write", "action", "delete"] as const) {
        // Bound each pass so fast completions cannot keep it on one queue.
        const capacity = this.concurrency(kind) - this.runningCount(kind);
        for (let slot = 0; slot < capacity; slot++) {
          if (this.paused || this.stopping) return started;
          if (this.runningCount(kind) >= this.concurrency(kind)) break;
          const [task] = await this.db.read((r) =>
            r.dueTasks(Date.now(), {
              kind,
              limit: 1,
              excludedFiles: [...this.cleaning],
              excludedTasks: [...this.running.keys()],
              activeWriteFiles: [...this.running.values()]
                .filter((task) => task.kind === "write")
                .map((task) => task.fileId),
            }),
          );
          if (this.paused || this.stopping) return started;
          if (!task || this.runningCount(kind) >= this.concurrency(kind)) break;
          let state;
          try {
            state = await this.claim(task.id);
          } catch {
            this.executionFailed(task);
            // Leave this queue for the next external dispatch, not an immediate retry.
            break;
          }
          if (!state) continue;
          let completed = false;
          const promise = Promise.resolve()
            .then(() => this.run(state))
            .then(() => {
              completed = true;
            })
            .catch(() => this.executionFailed(task))
            .finally(() => {
              this.running.delete(task.id);
              // Unexpected persistence failures must not trigger their own immediate retry.
              if (completed) this.refill();
            });
          this.running.set(task.id, { fileId: task.file_id, kind, promise });
          started.push(task.id);
        }
      }
      return started;
    });
  }
  async pause() {
    this.paused = true;
    await this.mutex.run(async () => {});
    await this.dispatching;
  }
  resume() {
    if (this.stopping) return;
    this.paused = false;
    this.refill();
  }
  async cleanupPending() {
    await this.cleanupMutex.run(async () => {
      if (this.stopping) return;
      const candidates = await this.db.read((r) => r.filesNeedingCleanup());
      for (const file of candidates) {
        const admitted = await this.mutex.run(async () => {
          if (this.stopping) return false;
          if (
            [...this.running.values()].some((task) => task.fileId === file.id)
          ) {
            if (file.status === "failed" || file.status === "deleting")
              this.cancel(file.id);
            return false;
          }
          this.cleaning.add(file.id);
          return true;
        });
        if (!admitted) continue;
        try {
          await this.cleanup(
            requireValue(await this.db.read((r) => r.file(file.id))),
          );
        } catch {
          console.error(
            JSON.stringify({ event: "recovery_pending", fileId: file.id }),
          );
        } finally {
          this.cleaning.delete(file.id);
        }
      }
    });
  }
  async drain() {
    while (this.dispatching || this.running.size) {
      await this.dispatching;
      await Promise.all([...this.running.values()].map((task) => task.promise));
    }
  }
  // Explicit sweeps wait for runnable work; startup recovery does not execute it.
  async sweep() {
    for (;;) {
      const inFlight = this.running.size > 0 || !!this.dispatching;
      await this.cleanupPending();
      const started = await this.dispatch();
      await this.drain();
      // A completed write/action may have made deletion or temporary cleanup eligible.
      if (!inFlight && !started.length) break;
    }
  }
  async close() {
    this.stopping = true;
    for (const fileId of this.waiters.keys())
      this.notify(fileId, new AppError("UNAVAILABLE", "Service stopping", 503));
    await this.pause();
    for (const item of this.controllers.values()) item.controller.abort();
    await this.drain();
    await this.cleanupMutex.run(async () => {});
  }
}
