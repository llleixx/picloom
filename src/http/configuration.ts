import type { Route } from "./contracts";
import { taskFailure } from "../core/errors";
import type { Identity } from "../core/auth";
import type { Application } from "../bootstrap";
import { AppError, requireValue } from "../core/errors";
import type { Config } from "../plugins/api";
import type {
  SecretEdit,
  GroupView,
  OperationsView,
} from "../../shared/config";
const json = (value: unknown, status = 200) =>
  Response.json(value, { status, headers: { "cache-control": "no-store" } });
function strings(body: Record<string, unknown>, keys: string[]) {
  for (const key of keys)
    if (typeof body[key] !== "string")
      throw new AppError("INVALID_INPUT", "字段无效：" + key);
}
export async function configurationRequest(
  app: Application,
  auth: Identity,
  op: Route,
  body: () => Promise<Record<string, unknown>>,
  query = new URLSearchParams(),
): Promise<Response | null> {
  const { id, version, ticket, jobId } = op.params;
  switch (op.id) {
    case "listPlugins": {
      const all = await app.packages.list();
      return json(
        query.get("status") === "loaded"
          ? all.filter((p) => p.status === "loaded")
          : all,
      );
    }
    case "installPlugin": {
      const b = await body();
      strings(b, ["ticket"]);
      return json(
        await app.packages.install(
          b.ticket as string,
          b.confirmTrusted === true,
        ),
        op.status,
      );
    }
    case "cancelPluginInspection":
      await app.packages.cancel(ticket!);
      return json({ ok: true });
    case "reloadPlugin":
      return json(await app.packages.reload(id!, version!));
    case "uninstallPlugin":
      await app.packages.uninstall(id!, version!);
      return json({ ok: true });
    case "listPluginConfigurations":
      return json(await app.configuration.pluginUsages(id!));
    case "previewPluginUpgrade":
      return json(
        await app.plugins.previewUpgrade(id!, (await body()).version as string),
      );
    case "revealPluginSecret":
      return json({
        value: await app.plugins.revealSecret(
          id!,
          (await body()).path as string,
        ),
      });
    case "previewSourceCleanup":
      return json(await app.cleanups.preview(id!));
    case "startSourceCleanup": {
      const value = await body();
      return json(
        await app.cleanups.submit(
          id!,
          value.mode as "delete" | "detach" | undefined,
          value.includeLast !== false,
        ),
        op.status,
      );
    }
    case "getLatestSourceCleanup":
      return json(await app.cleanups.latest(id!));
    case "retrySourceCleanup":
      return json(await app.cleanups.retry(id!, jobId!), op.status);
    case "getSourceCleanup": {
      const limit = Number(query.get("limit") ?? 25),
        offset = Number(query.get("offset") ?? 0);
      if (
        !Number.isInteger(limit) ||
        limit < 1 ||
        limit > 100 ||
        !Number.isInteger(offset) ||
        offset < 0
      )
        throw new AppError("INVALID_INPUT", "Invalid pagination");
      return json(await app.cleanups.detail(id!, jobId!, limit, offset));
    }
    case "listStorageSources":
      return json(await app.plugins.storageViews());
    case "getStorageSource":
    case "reinitializeStorageSource":
    case "deleteStorageSource":
    case "createStorageSource":
    case "updateStorageSource": {
      if (id && (await app.db.read((r) => r.instance(id)))?.kind !== "storage")
        throw new AppError("NOT_FOUND", "存储源不存在", 404);
      if (op.id === "reinitializeStorageSource")
        return json(await app.plugins.reinitialize(id!));
      if (op.id === "getStorageSource")
        return json(await app.plugins.view(id!));
      if (op.id === "deleteStorageSource") {
        await app.plugins.remove(id!);
        return json({ ok: true });
      }
      const b = await body();
      const definition = app.plugins
        .manifestsView()
        .find(
          (d) =>
            d.manifest.id === b.pluginId && d.manifest.version === b.version,
        );
      if (definition?.manifest.kind !== "storage")
        throw new AppError("INVALID_INPUT", "这里只能创建存储源");
      const value = await app.plugins.save({
        id,
        pluginId: b.pluginId as string,
        version: b.version as string,
        name: b.name as string,
        config: b.config as Config,
        secretEdits: b.secretEdits as Record<string, SecretEdit> | undefined,
        maxStorageBytes: b.maxStorageBytes as number | null | undefined,
        expectedVersion: b.expectedVersion as number | undefined,
        upgrade: b.upgrade as
          import("../../shared/config").UpgradeIntent | undefined,
      });
      return json(await app.plugins.view(value.id), op.status);
    }
    case "listStorageGroups":
      return json(await app.configuration.groups());
    case "getStorageGroup":
      return json(await app.configuration.group(id!));
    case "createStorageGroup":
    case "updateStorageGroup":
      return json(
        await app.configuration.saveGroup(
          (await body()) as unknown as GroupView,
          id,
        ),
        op.status,
      );
    case "deleteStorageGroup":
      await app.configuration.deleteGroup(id!);
      return json({ ok: true });
    case "getUploadProfile":
      return json(await app.configuration.profileEditor(id!));
    case "createUploadProfile":
    case "updateUploadProfile":
      return json(
        await app.configuration.saveProfileEditor(
          (await body()) as unknown as import("../../shared/config").ProfileEditor,
          id,
        ),
        op.status,
      );
    case "deleteUploadProfile":
      await app.configuration.deleteProfile(id!);
      return json({ ok: true });
    case "listPipelines":
      return json(await app.configuration.pipelines());
    case "getPipeline":
      return json(await app.configuration.pipeline(id!));
    case "duplicatePipeline":
      return json(await app.configuration.duplicatePipeline(id!), op.status);
    case "createPipeline":
    case "updatePipeline":
      return json(
        await app.configuration.savePipeline(
          (await body()) as unknown as import("../../shared/config").PipelineInput,
          id,
        ),
        op.status,
      );
    case "deletePipeline":
      await app.configuration.deletePipeline(id!);
      return json({ ok: true });
    case "retryTask":
      await app.files.tasks.retry(id!, auth);
      return json({ ok: true });
    case "getFileOperations": {
      const id = op.params.id!;
      const data: OperationsView = await app.db.read(async (r) => {
        const file = requireValue(await r.file(id));
        const replicas = await r.replicas(id),
          tasks = await r.tasks(id);
        return {
          replicas: await Promise.all(
            replicas.map(async (x) => {
              const instance = await r.instance(x.storage_instance_id);
              return {
                id: x.id,
                instanceId: x.storage_instance_id,
                instanceDeleted: !instance,
                name: instance?.name ?? x.storage_instance_id,
                status: x.status,
              };
            }),
          ),
          tasks: await Promise.all(
            tasks.map(async (t) => {
              const failure = taskFailure(t.last_error);
              return {
                id: t.id,
                kind: t.kind,
                status: t.status,
                attempts: t.attempts,
                replicaId: t.replica_id,
                retryError:
                  t.status === "failed"
                    ? await app.files.tasks.retryError(r, t, file)
                    : null,
                error: failure.code,
                failedStep: failure.step,
                pipelineId: t.pipeline_id,
              };
            }),
          ),
        };
      });
      return json(data);
    }
    default:
      return null;
  }
}
