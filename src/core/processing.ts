import { basename, join } from "node:path";
import type { Metadata, Parameters, PostSavePlugin } from "../plugins/api";
import type {
  ProcessingOption,
  ProcessingRun,
  ProcessingRunInput,
  ProcessingSource,
} from "../../shared/processing";
import type { ProcessingResult } from "../../shared/api";
import type { Settings } from "../config";
import { publicPath } from "../infra/files";
import type { TemporarySpace } from "../infra/temporary-space";
import {
  entity,
  type ItemRecord,
  type RunHeader,
  type RunRecord,
  type FileRecord,
  type Instance,
  type Persistence,
  type Repositories,
  type Task,
} from "../persistence/port";
import type { PluginManager } from "../plugins/manager";
import { hash, verifyCredential, type Identity } from "./auth";
import { AppError, Conflict, requireValue } from "./errors";
import {
  changed,
  managesProcessing,
  ProcessingPresets,
  validateParams,
} from "./processing-presets";
import { stable } from "./stable-json";

const previewLifetime = 15 * 60 * 1000;
const expired = () =>
  new AppError("PREVIEW_EXPIRED", "Generate a new preview", 409);
const denied = () =>
  new AppError("FORBIDDEN", "Processing is not authorized", 403);
type Artifact = { path: string; metadata: Metadata };
export type ManualInvocation = {
  kind: RunRecord["kind"];
  params: Parameters;
  preview: boolean;
  stepId: string;
} & (
  | {
      stage: {
        record: Instance;
        runtime: PostSavePlugin;
        release(): Promise<void>;
      };
      artifact?: undefined;
    }
  | { artifact: Artifact; stage?: undefined }
);

function sourceOf(run: RunRecord): ProcessingSource {
  return run.preset_id
    ? {
        type: "preset",
        presetId: run.preset_id,
        configVersion: run.preset_version!,
      }
    : { type: "plugin", pluginId: run.plugin_id, version: run.plugin_version };
}
function runStatus(
  items: Pick<ItemRecord, "status">[],
): ProcessingRun["status"] {
  const states = new Set(items.map((i) => i.status));
  if (states.has("running")) return "running";
  if (states.has("pending")) return "pending";
  if (states.has("preview")) return "preview";
  if (states.has("expired"))
    return states.has("success") || states.has("failed")
      ? "partial"
      : "expired";
  if (states.has("failed")) return states.has("success") ? "partial" : "failed";
  if (states.has("cancelled"))
    return states.has("success") ? "partial" : "cancelled";
  if (states.size === 1 && states.has("skipped")) return "skipped";
  return "success";
}
function runSummary(run: RunHeader, items: Pick<ItemRecord, "status">[]) {
  return {
    id: run.id,
    name: run.name,
    pluginId: run.plugin_id,
    version: run.plugin_version,
    kind: run.kind,
    external: run.external,
    createdAt: run.created_at,
    confirmed: run.confirmed_at !== null,
    status: runStatus(items),
  };
}
function requirePreview(
  item: ItemRecord | undefined,
): asserts item is ItemRecord & {
  preview_json: NonNullable<ItemRecord["preview_json"]>;
  preview_name: string;
} {
  if (item?.error === "PROCESSING_CHANGED") throw changed();
  if (
    !item?.preview_json ||
    !item.preview_name ||
    item.status !== "preview" ||
    Date.now() >= (item.expires_at ?? 0)
  )
    throw expired();
}
function availableTo(
  actor: Identity,
  file: FileRecord | null,
  kind: RunRecord["kind"],
) {
  if (!file) return false;
  if (managesProcessing(actor)) return true;
  if (file.owner_id !== actor.user.id) return false;
  const profiles = actor.credential.allowed_profile_ids;
  return (
    kind !== "transform" ||
    !profiles ||
    (!!file.upload_profile_id && profiles.includes(file.upload_profile_id))
  );
}
async function checkFile(
  r: Repositories,
  actor: Identity,
  item: ItemRecord,
  kind: RunRecord["kind"],
  plugins: PluginManager,
) {
  const file = await r.file(item.file_id);
  if (!file || !availableTo(actor, file, kind)) return "NOT_FOUND";
  if (
    file.id !== item.current_file_id ||
    file.owner_id !== item.owner_id ||
    publicPath(file.public_prefix, file.logical_key) !== item.source_path ||
    file.status !== "ready"
  )
    return "PROCESSING_CHANGED";
  if (kind === "organize" && !file.owner_id) return "PLUGIN_UNSUPPORTED";
  const replicas = await r.replicas(file.id);
  if (
    !replicas.some(
      (x) =>
        x.status === "ready" &&
        plugins.isReady(x.storage_instance_id, "storage"),
    )
  )
    return "REPAIR_SOURCE_MISSING";
  if (replicas.some((x) => x.status !== "ready" && x.status !== "deleted"))
    return "BUSY";
  if (
    (await r.tasks(file.id)).some(
      (t) =>
        t.kind === "action" &&
        t.status !== "success" &&
        t.status !== "cancelled" &&
        t.manual_item_id !== item.id,
    )
  )
    return "BUSY";
  return null;
}
function unresolved(item: ItemRecord, code: string, cancelled = false) {
  item.status = cancelled
    ? "cancelled"
    : code === "PLUGIN_UNSUPPORTED"
      ? "skipped"
      : "failed";
  item.error = cancelled ? null : code;
}

export class Processing {
  readonly presets: ProcessingPresets;
  constructor(
    private db: Persistence,
    private plugins: PluginManager,
    private config: Settings,
    private temporary: TemporarySpace,
  ) {
    this.presets = new ProcessingPresets(db, plugins);
  }
  private path(name: string) {
    if (!/^[a-f0-9-]{36}$/.test(name)) throw expired();
    return join(this.config.root, "temp", name);
  }
  private async actor(r: Repositories, run: RunRecord, item: ItemRecord) {
    const credential = requireValue(
      await r.processingCredential(item.credential_kind, item.credential_id),
    );
    const actor = await verifyCredential(
      r,
      item.credential_kind,
      credential.token_hash,
    );
    if (
      actor.user.id !== run.actor_id ||
      (run.site_wide && !managesProcessing(actor))
    )
      throw denied();
    return actor;
  }
  private async validate(r: Repositories, actor: Identity, run: RunRecord) {
    const { option, preset } = await this.presets.resolve(
      r,
      actor,
      sourceOf(run),
    );
    if (
      option.pluginId !== run.plugin_id ||
      option.version !== run.plugin_version ||
      option.kind !== run.kind ||
      option.external !== run.external
    )
      throw changed();
    return preset;
  }
  private async owned(r: Repositories, actor: Identity, id: string) {
    const run = requireValue(await r.run(id));
    if (
      run.actor_id !== actor.user.id ||
      (run.site_wide && !managesProcessing(actor))
    )
      throw new AppError("NOT_FOUND", "Run not found", 404);
    return run;
  }
  private async view(
    r: Repositories,
    run: RunRecord,
    actor: Identity,
  ): Promise<ProcessingRun> {
    const items = await r.processingItems(run.id);
    const first = items[0];
    const admin = managesProcessing(actor);
    const result: ProcessingRun = {
      ...runSummary(run, items),
      items: items.map((i) => ({
        id: i.id,
        fileId: i.file_id,
        resultFileId: i.result_file_id,
        currentFileId: i.current_file_id,
        status: i.status,
        error: i.error,
        ...(admin && i.details_json ? { details: i.details_json } : {}),
        ...(i.organization_json
          ? {
              organization: {
                ...(i.organization_json.tagIds
                  ? { tagIds: [...i.organization_json.tagIds] }
                  : {}),
                ...(i.organization_json.collectionIds
                  ? { collectionIds: [...i.organization_json.collectionIds] }
                  : {}),
              },
            }
          : {}),
      })),
    };
    if (first?.status === "preview" && first.preview_json) {
      const { width, height, byteSize, mimeType } = first.preview_json;
      result.preview = {
        width,
        height,
        byteSize,
        mimeType,
        expiresAt: first.expires_at!,
      };
    }
    return result;
  }
  get(actor: Identity, id: string) {
    return this.db.read(async (r) =>
      this.view(r, await this.owned(r, actor, id), actor),
    );
  }
  list(
    actor: Identity,
    fileId: string | undefined,
    limit: number,
    offset: number,
  ) {
    return this.db.read(async (r) => {
      const { items, total } = await r.runs(
        actor.user.id,
        fileId,
        limit,
        offset,
        managesProcessing(actor),
      );
      return {
        items: items.map((run) => ({
          ...runSummary(run, run.statuses),
          itemCount: run.statuses.length,
          ...(fileId !== undefined
            ? {
                matchedItems: run.statuses
                  .filter((item) => item.current_file_id === fileId)
                  .map(({ id, status }) => ({ id, status })),
              }
            : {}),
        })),
        total,
      };
    });
  }
  private async enqueue(r: Repositories, item: ItemRecord, actor: Identity) {
    item.credential_kind = actor.kind;
    item.credential_id = actor.credential.id;
    item.status = "pending";
    item.error = null;
    await r.saveProcessingItem(item);
    await r.insertTask({
      ...entity(),
      id: item.id,
      kind: "action",
      manual_item_id: item.id,
      pipeline_id: null,
      file_id: item.file_id,
      replica_id: null,
      attempts: 0,
      status: "pending",
      next_run_at: Date.now(),
      last_error: null,
    });
  }
  private async approval(
    r: Repositories,
    actor: Identity,
    input: ProcessingRunInput,
    option: ProcessingOption,
    paramsHash: string,
  ) {
    if (!input.approvedRunId)
      return option.kind === "organize" ? Date.now() : null;
    const first = await this.owned(r, actor, input.approvedRunId);
    if (
      first.kind !== "transform" ||
      first.confirmed_at === null ||
      Date.now() - first.confirmed_at >= previewLifetime ||
      stable(sourceOf(first)) !== stable(input.source) ||
      first.params_hash !== paramsHash
    )
      throw changed();
    return first.confirmed_at;
  }
  async create(identity: Identity, input: ProcessingRunInput) {
    const digest = hash(stable(input));
    return this.db.transaction(async (r) => {
      const actor = await verifyCredential(r, identity.kind, identity.hash);
      const previous = await r.runForRequest(actor.user.id, input.requestId);
      if (previous) {
        if (previous.request_hash !== digest)
          throw new Conflict("Request ID already used");
        return this.view(r, await this.owned(r, actor, previous.id), actor);
      }
      const { option, preset } = await this.presets.resolve(
        r,
        actor,
        input.source,
      );
      if (option.external && !input.confirmedExternal)
        throw new AppError("INVALID_INPUT", "Confirm external processing");
      validateParams(option.paramsSchema, input.params ?? {});
      const params = { ...preset?.params_json, ...input.params };
      if (
        Object.keys(params).length > 64 ||
        JSON.stringify(params).length > 8192
      )
        throw new AppError("INVALID_PARAMS", "Too many processing parameters");
      const paramsHash = hash(stable(params));
      const run: RunRecord = {
        ...entity(),
        actor_id: actor.user.id,
        site_wide: managesProcessing(actor),
        request_id: input.requestId,
        request_hash: digest,
        name: option.name,
        plugin_id: option.pluginId,
        plugin_version: option.version,
        preset_id: preset?.id ?? null,
        preset_version: preset?.config_version ?? null,
        kind: option.kind,
        external: option.external,
        params_json: params,
        params_hash: paramsHash,
        confirmed_at: await this.approval(r, actor, input, option, paramsHash),
      };
      await r.insertRun(run);
      for (const [position, fileId] of input.fileIds.entries()) {
        const file = await r.file(fileId);
        const visible = availableTo(actor, file, run.kind);
        const item: ItemRecord = {
          ...entity(),
          run_id: run.id,
          credential_kind: actor.kind,
          credential_id: actor.credential.id,
          position,
          file_id: fileId,
          owner_id: visible ? file!.owner_id : null,
          current_file_id: visible ? fileId : null,
          source_path: visible
            ? publicPath(file!.public_prefix, file!.logical_key)
            : null,
          result_file_id: null,
          status: "waiting",
          error: null,
          details_json: null,
          organization_json: null,
          preview_name: null,
          preview_json: null,
          expires_at: null,
        };
        const problem = visible
          ? await checkFile(r, actor, item, run.kind, this.plugins)
          : "NOT_FOUND";
        if (problem) {
          if (
            (run.confirmed_at === null && position === 0) ||
            input.fileIds.length === 1
          ) {
            if (problem === "NOT_FOUND")
              throw new AppError("NOT_FOUND", "Image not available", 404);
            if (problem !== "PLUGIN_UNSUPPORTED")
              throw new AppError(
                problem,
                "Image not ready for processing",
                409,
              );
          }
          unresolved(item, problem);
        }
        await r.insertProcessingItem(item);
        if (!problem && (position === 0 || run.confirmed_at !== null)) {
          await this.enqueue(r, item, actor);
        }
      }
      return this.view(r, run, actor);
    });
  }
  async preview(actor: Identity, id: string) {
    const artifact = await this.db.read(async (r) => {
      const run = await this.owned(r, actor, id);
      await this.validate(r, actor, run);
      const item = (await r.processingItems(run.id))[0];
      requirePreview(item);
      if (await checkFile(r, actor, item, run.kind, this.plugins))
        throw changed();
      return { name: item.preview_name, mimeType: item.preview_json.mimeType };
    });
    const file = Bun.file(this.path(artifact.name));
    if (!(await file.exists())) throw expired();
    return { file, mimeType: artifact.mimeType };
  }
  async confirm(identity: Identity, id: string) {
    return this.db.transaction(async (r) => {
      const actor = await verifyCredential(r, identity.kind, identity.hash);
      const run = await this.owned(r, actor, id);
      if (run.confirmed_at !== null) return this.view(r, run, actor);
      await this.validate(r, actor, run);
      const items = await r.processingItems(id),
        first = items[0];
      requirePreview(first);
      for (const item of items) {
        if (item.status !== "preview" && item.status !== "waiting") continue;
        const problem = await checkFile(r, actor, item, run.kind, this.plugins);
        if (problem) {
          if (item === first) throw changed();
          unresolved(item, problem);
          await r.saveProcessingItem(item);
        } else await this.enqueue(r, item, actor);
      }
      run.confirmed_at = Date.now();
      await r.confirmRun(run.id, run.confirmed_at);
      return this.view(r, run, actor);
    });
  }
  async cancel(identity: Identity, id: string) {
    const { view, paths } = await this.db.transaction(async (r) => {
      const actor = await verifyCredential(r, identity.kind, identity.hash);
      const run = await this.owned(r, actor, id),
        paths: string[] = [];
      for (const item of await r.processingItems(id)) {
        if (!["waiting", "pending", "preview"].includes(item.status)) continue;
        if (item.status === "pending") await r.removeManualTask(item.id);
        item.status = "cancelled";
        await this.releasePreview(r, item, paths);
      }
      return { view: await this.view(r, run, actor), paths };
    });
    for (const path of paths) await this.temporary.remove(path);
    return view;
  }
  async retry(
    identity: Identity,
    id: string,
    ids: string[],
    confirmedExternal?: boolean,
  ) {
    return this.db.transaction(async (r) => {
      const actor = await verifyCredential(r, identity.kind, identity.hash);
      const run = await this.owned(r, actor, id);
      if (run.external && !confirmedExternal)
        throw new AppError("INVALID_INPUT", "Confirm external processing");
      await this.validate(r, actor, run);
      for (const itemId of ids) {
        const item = requireValue(await r.processingItem(itemId));
        if (
          item.run_id !== id ||
          item.status !== "failed" ||
          (run.confirmed_at === null && item.position !== 0)
        )
          throw new Conflict("Item cannot be retried");
        if (item.preview_name && Date.now() >= item.expires_at!)
          throw expired();
        const problem = await checkFile(r, actor, item, run.kind, this.plugins);
        if (problem) throw new AppError(problem, "Image not ready", 409);
        await this.enqueue(r, item, actor);
      }
      return this.view(r, run, actor);
    });
  }
  async claim(r: Repositories, task: Task) {
    const item = requireValue(await r.processingItem(task.manual_item_id!));
    if (item.status !== "pending") throw new Conflict();
    item.status = "running";
    await r.saveProcessingItem(item);
  }
  private async runningItem(r: Repositories, itemId: string, file: FileRecord) {
    const item = requireValue(await r.processingItem(itemId));
    const run = requireValue(await r.run(item.run_id));
    const actor = await this.actor(r, run, item);
    const preset = await this.validate(r, actor, run);
    if (
      item.file_id !== file.id ||
      item.status !== "running" ||
      (await checkFile(r, actor, item, run.kind, this.plugins))
    )
      throw changed();
    return { item, run, preset, actor };
  }
  async beforeInvoke(itemId: string, file: FileRecord) {
    await this.db.transaction(async (r) => {
      const { actor, preset, run } = await this.runningItem(r, itemId, file);
      if (managesProcessing(actor)) return;
      if (!preset?.daily_limit) {
        if (run.external) throw denied();
        return;
      }
      if (
        !(await r.countProcessingCall(
          actor.user.id,
          preset.id,
          new Date().toISOString().slice(0, 10),
          preset.daily_limit,
        ))
      )
        throw new AppError(
          "PROCESSING_LIMIT",
          "Daily processing limit reached",
          429,
        );
    });
  }
  async start(itemId: string, file: FileRecord): Promise<ManualInvocation> {
    const { item, run, preset, instanceVersion } = await this.db.read(
      async (r) => {
        const { item, run, preset } = await this.runningItem(r, itemId, file);
        return {
          item,
          run,
          preset,
          instanceVersion: preset
            ? requireValue(await r.instance(preset.plugin_instance_id))
                .config_version
            : undefined,
        };
      },
    );
    const common = {
      stepId: item.id,
      params: Object.freeze({ ...run.params_json }),
      kind: run.kind,
      preview: run.confirmed_at === null,
    };
    if (item.preview_json && run.confirmed_at !== null) {
      const metadata = item.preview_json,
        path = this.path(item.preview_name!);
      if (!(await Bun.file(path).exists())) throw expired();
      return { ...common, artifact: { path, metadata } };
    }
    const stage = preset
      ? this.plugins.acquire(preset.plugin_instance_id, "post_save")
      : await this.plugins.acquireDirect(run.plugin_id, run.plugin_version);
    if (preset && stage.record.config_version !== instanceVersion) {
      await stage.release();
      throw changed();
    }
    return { ...common, stage };
  }
  async finish(
    r: Repositories,
    task: Task,
    file: FileRecord,
    result: ProcessingResult | undefined,
    options: { replacementId?: string; preview?: Artifact },
  ) {
    const { item, run } = await this.runningItem(r, task.manual_item_id!, file);
    item.details_json = result?.details ?? item.details_json;
    item.organization_json = result?.organization ?? null;
    item.result_file_id = options.replacementId ?? file.id;
    item.preview_name = null;
    item.preview_json = null;
    item.expires_at = null;
    if (options.preview) {
      const { metadata, path } = options.preview;
      if (
        !metadata.width ||
        !metadata.height ||
        !metadata.byteSize ||
        !metadata.mimeType
      )
        throw new AppError("INVALID_IMAGE", "Missing preview metadata");
      item.preview_name = basename(path);
      item.preview_json = {
        width: metadata.width,
        height: metadata.height,
        byteSize: metadata.byteSize,
        mimeType: metadata.mimeType,
      };
      item.expires_at = Date.now() + previewLifetime;
      item.status = "preview";
      item.result_file_id = null;
    } else
      item.status =
        options.replacementId || result?.organization || result?.details
          ? "success"
          : "skipped";
    await r.saveProcessingItem(item);
    await r.removeManualTask(task.id);
    if (run.confirmed_at === null && item.status !== "preview")
      await this.stopWaiting(r, run.id);
  }
  private async stopWaiting(r: Repositories, runId: string) {
    for (const next of await r.processingItems(runId)) {
      if (next.status !== "waiting") continue;
      next.status = "cancelled";
      await r.saveProcessingItem(next);
    }
  }
  async fail(r: Repositories, task: Task, code: string, cancelled: boolean) {
    const item = requireValue(await r.processingItem(task.manual_item_id!));
    unresolved(item, code, cancelled);
    await r.saveProcessingItem(item);
    await r.removeManualTask(task.id);
    if (!item.position && item.status !== "failed")
      await this.stopWaiting(r, item.run_id);
  }
  private async releasePreview(
    r: Repositories,
    item: ItemRecord,
    paths: string[],
  ) {
    const name = item.preview_name;
    item.preview_name = null;
    item.preview_json = null;
    item.expires_at = null;
    await r.saveProcessingItem(item);
    if (name && !(await r.temporaryInUse(name))) paths.push(this.path(name));
  }
  async expire(recover = false) {
    const expiredPaths = await this.db.transaction(async (r) => {
      const expiredPaths: string[] = [];
      for (const item of await r.processingPreviews()) {
        if (item.status === "pending" || item.status === "running") continue;
        if (item.status === "preview" || item.status === "failed") {
          if (
            !recover &&
            item.current_file_id === item.file_id &&
            Date.now() < item.expires_at! &&
            item.error !== "PREVIEW_EXPIRED" &&
            item.error !== "PROCESSING_CHANGED"
          )
            continue;
          item.status = "expired";
          await this.stopWaiting(r, item.run_id);
        }
        await this.releasePreview(r, item, expiredPaths);
      }
      return expiredPaths;
    });
    for (const path of expiredPaths) await this.temporary.remove(path);
  }
  async recover() {
    await this.db.transaction(async (r) => {
      for (const task of await r.activeManualTasks()) {
        if (task.status !== "running") continue;
        const item = requireValue(await r.processingItem(task.manual_item_id!));
        const run = requireValue(await r.run(item.run_id));
        if (
          run.external ||
          item.preview_json ||
          task.attempts >= this.config.retryLimit
        )
          await this.fail(r, task, "PROCESSING_INTERRUPTED", false);
        else {
          item.status = "pending";
          await r.saveProcessingItem(item);
          await r.saveTask(
            { ...task, status: "pending", next_run_at: Date.now() },
            "running",
          );
        }
      }
    });
    await this.expire(true);
    return this.db.read(async (r) =>
      (await r.processingPreviews()).map((i) => i.preview_name!),
    );
  }
}
