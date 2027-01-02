import { authorized, operationFor } from "./http/contracts";
import {
  bootstrap,
  initializeUploadDefaults,
  type Application,
} from "./bootstrap";
import { settings, type Settings } from "./config";
import { handler } from "./http/app";
import { resolveRequestOrigin } from "./http/origin";
import { InvalidSession } from "./core/auth";
import { InFlight } from "./core/concurrency";
import { AppError, requestError } from "./core/errors";
import { retainStream, workLock } from "./infra/files";
import { Backups, type BackupSnapshot } from "./infra/backup";
import { runtimeKeys } from "../shared/runtime-settings";

function warnOverriddenEnvironment(
  base: Settings,
  active: Settings,
  overrides: Partial<Settings>,
) {
  const variables: string[] = [];
  for (const key of [
    "origin",
    "imageOrigin",
    "trustedProxies",
    "hotlinkEnabled",
    "hotlinkAllowedHosts",
    "hotlinkAllowEmpty",
    "imageCacheMaxAge",
    "cacheBytes",
    "cacheTtlMs",
    ...runtimeKeys,
  ] as const) {
    const name =
      key === "origin"
        ? "PUBLIC_ORIGIN"
        : key.replace(/[A-Z]/g, "_$&").toUpperCase();
    // Compose supplies empty defaults even when the operator set no value.
    if (overrides[key] !== undefined || !process.env[name]?.trim()) continue;
    const initial = base[key],
      current = active[key];
    const changed =
      Array.isArray(initial) && Array.isArray(current)
        ? new Set(initial).symmetricDifference(new Set(current)).size > 0
        : initial !== current;
    if (changed) variables.push(name);
  }
  if (variables.length)
    console.warn(
      JSON.stringify({
        level: "warn",
        event: "site_settings_override_env",
        variables,
        message:
          "Saved settings in DATA_DIR/site-settings.json override these environment variables. Use Web Settings or PUT /api/settings to change them.",
      }),
    );
}

export async function startRuntime(
  overrides: Partial<Settings> = {},
  options: {
    initialPassword?: string;
    initialUsername?: string;
    log?: (message: string) => void;
    sweep?: boolean;
  } = {},
) {
  const base = settings(overrides);
  const unlock = await workLock(base.root);
  let app!: Application;
  try {
    app = await bootstrap(base, {}, { lock: false });
    warnOverriddenEnvironment(base, app.config, overrides);
    if (!(await app.db.read((r) => r.userCount())))
      await initializeUploadDefaults(app);
    const password = await app.auth.initializeOnStartup(
      options.initialPassword ?? process.env.INITIAL_OWNER_PASSWORD,
      options.initialUsername ?? process.env.INITIAL_OWNER_USERNAME,
    );
    if (password) {
      const [owner] = await app.db.read((r) => r.owners());
      (options.log ?? console.info)(
        `Initial Owner: ${owner!.username}\nInitial password: ${password}\nSave this password; it is shown only once.`,
      );
    }
  } catch (e) {
    await (app as Application | undefined)?.close();
    await unlock();
    throw e;
  }
  const active = new InFlight();
  let serve = handler(app, active),
    maintenance = false,
    stopped = false;
  const maintenanceFlight = new InFlight();
  const backups = new Backups(base.root, base.databaseUrl);
  const jobs = [
    {
      run: () => app.cleanups.tick(),
      event: "source_cleanup_failed",
      running: false,
    },
    {
      run: () => app.packages.cleanup(),
      event: "plugin_stage_cleanup_failed",
      running: false,
    },
    {
      run: () => app.files.tasks.dispatch(),
      event: "task_dispatch_failed",
      running: false,
    },
    {
      run: () => app.files.tasks.cleanupPending(),
      event: "task_cleanup_failed",
      running: false,
    },
    {
      run: () => app.files.processing.expire(),
      event: "processing_expire_failed",
      running: false,
    },
    {
      run: () => app.files.temporary.clean(),
      event: "temp_cleanup_failed",
      running: false,
    },
    {
      run: () => app.uploads.cleanup(),
      event: "upload_cleanup_failed",
      running: false,
    },
    {
      run: () => app.files.cache.clean(false),
      event: "cache_cleanup_failed",
      running: false,
    },
  ];
  const timer =
    options.sweep === false
      ? undefined
      : setInterval(() => {
          if (maintenance || stopped) return;
          for (const job of jobs) {
            if (job.running) continue;
            job.running = true;
            const leave = active.enter("requests");
            void job
              .run()
              .catch(() => console.error(JSON.stringify({ event: job.event })))
              .finally(() => {
                job.running = false;
                leave();
              });
          }
        }, 2000);
  const json = (data: unknown, status = 200) =>
    Response.json(data, { status, headers: { "cache-control": "no-store" } });
  async function exclusive<T>(
    operation: (snapshot: BackupSnapshot) => Promise<T>,
    rollback?: () => Promise<void>,
  ) {
    if (maintenance || stopped)
      throw new AppError("MAINTENANCE", "Maintenance in progress", 503);
    maintenance = true;
    const finish = maintenanceFlight.enter("maintenance");
    let closed = false;
    try {
      // Existing uploads need the task executor to reach their first stored copy.
      await active.drain();
      await app.files.tasks.pause();
      await app.files.tasks.drain();
      const sources = await app.db.read((r) => r.instances());
      const snapshot: BackupSnapshot = {
        root: base.root,
        encryptionKey: base.encryptionKey,
        localSources: sources.flatMap((s) => {
          const directory = app.plugins.localDirectory(s);
          return directory ? [directory] : [];
        }),
      };
      await app.close();
      closed = true;
      return await operation(snapshot);
    } finally {
      try {
        if (closed) {
          try {
            app = await bootstrap(base, {}, { lock: false });
          } catch (e) {
            if (rollback) {
              await rollback();
              app = await bootstrap(base, {}, { lock: false });
              serve = handler(app, active);
              maintenance = false;
            }
            throw e;
          }
          serve = handler(app, active);
        }
        if (stopped) await app.files.tasks.pause();
        else app.files.tasks.resume();
        maintenance = false;
      } catch (e) {
        // Keep the gate closed if reopening fails; do not serve a closed database.
        console.error(JSON.stringify({ event: "maintenance_reopen_failed" }));
        throw e;
      } finally {
        finish();
      }
    }
  }
  async function backupRequest(req: Request, path: string, requestId: string) {
    if (
      app.config.origin &&
      req.headers.has("origin") &&
      req.headers.get("origin") !== app.config.origin
    )
      throw new AppError("ORIGIN", "Origin not allowed", 403);
    const op = operationFor(req.method, path);
    return authorized(app.auth, req, op, requestId, async () => {
      const id = op.params.id!;
      if (op.id === "listBackups") return json(await backups.list());
      if (op.id === "createBackup")
        return json(
          await exclusive((snapshot) => backups.create(snapshot)),
          201,
        );
      if (op.id === "uploadBackup") return json(await backups.upload(req), 201);
      if (op.id === "deleteBackup") {
        await backups.delete(id);
        return json({ ok: true });
      }
      if (op.id === "downloadBackup") {
        const path = backups.path(id);
        if (!(await Bun.file(path).exists()))
          throw new AppError("NOT_FOUND", "Backup not found", 404);
        return new Response(Bun.file(path), {
          headers: {
            "content-type": "application/gzip",
            "cache-control": "no-store",
            "content-disposition": `attachment; filename="picloom-${id}"`,
          },
        });
      }
      if (op.id === "restoreBackup") {
        if (req.headers.get("x-confirm-restore") !== "restore")
          throw new AppError("INVALID_INPUT", "Restore confirmation required");
        let rollback: (() => Promise<void>) | undefined;
        await exclusive(
          async () => {
            const { DeliveryConfiguration } =
              await import("./core/delivery-settings");
            const restored = await backups.restore(
              id,
              base.encryptionKey,
              async (root) => {
                await new DeliveryConfiguration(
                  { ...base, root },
                  () => {},
                ).load();
              },
            );
            rollback = restored.rollback;
          },
          base.databaseUrl
            ? undefined
            : async () => {
                await rollback?.();
              },
        );
        return json({ ok: true });
      }
      throw new AppError("NOT_FOUND", "Not found", 404);
    });
  }
  return {
    get app() {
      return app;
    },
    async fetch(req: Request, client = "127.0.0.1"): Promise<Response> {
      const requestId = crypto.randomUUID();
      let release: (() => void) | undefined;
      try {
        if (maintenance || stopped)
          throw new AppError("MAINTENANCE", "Maintenance in progress", 503);
        const path = new URL(req.url).pathname;
        const backup =
          path === "/api/system/backups" ||
          path.startsWith("/api/system/backups/");
        const exclusiveRequest =
          backup &&
          req.method === "POST" &&
          (path === "/api/system/backups" || path.endsWith("/restore"));
        if (!exclusiveRequest) release = active.enter("requests");
        const result = backup
          ? await backupRequest(req, path, requestId)
          : await serve(req, client);
        if (release && result.body) {
          const done = release;
          release = undefined;
          return new Response(
            retainStream(result.body, async () => done(), req.signal),
            result,
          );
        }
        return result;
      } catch (e) {
        const error = requestError(
          e,
          "BACKUP_FAILED",
          "Backup operation failed",
        );
        const response = json(
          {
            error: {
              code: error.code,
              message: error.message,
              requestId,
              details: error.details,
            },
          },
          error.status,
        );
        if (error instanceof InvalidSession)
          response.headers.set(
            "set-cookie",
            app.auth.cookie("", true, resolveRequestOrigin(req)),
          );
        return response;
      } finally {
        release?.();
      }
    },
    async close() {
      stopped = true;
      clearInterval(timer);
      await maintenanceFlight.drain();
      await active.drain();
      await app.files.tasks.pause();
      await app.close();
      await unlock();
    },
  };
}
