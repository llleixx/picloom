import { readFile, readdir, rename } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  DeclarationError,
  type PluginManifest,
  type Stage,
} from "@picloom/package-rules";
import { validatePluginManifest } from "@picloom/package-rules/validate";
import { PluginManager } from "./manager";
import {
  extractPackageArchive,
  PackageStageManager,
} from "../infra/package-staging";
import { AppError, Conflict, requireValue } from "../core/errors";
import type { Persistence } from "../persistence/port";
import type { PackageInspection, PackageView } from "../../shared/config";

type Installed = {
  manifest: PluginManifest;
  directory: string;
  error: string | null;
};

function supportedStages(manifest: PluginManifest): Stage[] | undefined {
  return manifest.kind === "processor"
    ? (Object.keys(manifest.stages) as Stage[])
    : undefined;
}

export class PluginPackages {
  private installed = new Map<string, Installed>();
  private staging: PackageStageManager<PluginManifest>;
  readonly root: string;

  constructor(
    root: string,
    private plugins: PluginManager,
    private db: Persistence,
  ) {
    this.root = resolve(root);
    this.staging = new PackageStageManager(this.root, {
      stageLimit: "PLUGIN_STAGE_LIMIT",
      confirmationRequired: "PLUGIN_CONFIRMATION_REQUIRED",
      stageExpired: "PLUGIN_STAGE_EXPIRED",
      invalid: "PLUGIN_PACKAGE_INVALID",
    });
  }

  private key(m: Pick<PluginManifest, "id" | "version">): string {
    return `${m.id}@${m.version}`;
  }

  async start() {
    await this.staging.cleanTransientDirectories();
    for (const entry of await readdir(this.root, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
      const directory = join(this.root, entry.name);
      if (!(await Bun.file(join(directory, "plugin.json")).exists())) continue;
      let manifest: PluginManifest;
      try {
        manifest = validatePluginManifest(
          JSON.parse(await readFile(join(directory, "plugin.json"), "utf8")),
          { allowBuiltin: false },
        );
      } catch {
        console.error(JSON.stringify({ event: "plugin_manifest_invalid" }));
        continue;
      }
      const key = this.key(manifest);
      if (this.installed.has(key)) {
        throw new Conflict("插件目录中存在重复版本");
      }
      const record: Installed = { manifest, directory, error: null };
      this.installed.set(key, record);
      await this.load(record);
    }
  }

  private async load(record: Installed) {
    try {
      await this.plugins.loadPackage(record.directory);
      record.error = null;
    } catch (error) {
      record.error =
        error instanceof DeclarationError
          ? error.message
          : error instanceof AppError && error.code === "PLUGIN_VERSION"
            ? error.message
            : "PLUGIN_LOAD_FAILED";
    }
  }

  async list(): Promise<PackageView[]> {
    const instances = await this.db.read((r) => r.instances());
    const views = new Map<string, PackageView>();
    const refsFor = (id: string, version: string) =>
      instances
        .filter((i) => i.plugin_id === id && i.plugin_version === version)
        .map(({ id: instanceId, name }) => ({ id: instanceId, name }));

    for (const { manifest, source } of this.plugins.manifestsView()) {
      const refs = refsFor(manifest.id, manifest.version);
      views.set(this.key(manifest), {
        id: manifest.id,
        version: manifest.version,
        kind: manifest.kind,
        author: manifest.author,
        defaultLocale: manifest.defaultLocale,
        messages: structuredClone(manifest.messages),
        supportedStages: supportedStages(manifest),
        manifest: structuredClone(manifest),
        source,
        status: "loaded",
        error: null,
        instances: refs,
        canUninstall: source === "external" && !refs.length,
      });
    }

    for (const record of this.installed.values()) {
      if (!record.error) continue;
      const m = record.manifest;
      const refs = refsFor(m.id, m.version);
      views.set(this.key(m), {
        id: m.id,
        version: m.version,
        kind: m.kind,
        author: m.author,
        defaultLocale: m.defaultLocale,
        messages: structuredClone(m.messages),
        supportedStages: supportedStages(m),
        manifest: structuredClone(m),
        source: "external",
        status: "failed",
        error: record.error,
        instances: refs,
        canUninstall: !refs.length,
      });
    }

    return [...views.values()];
  }

  async cleanup() {
    await this.staging.periodicCleanup((fn) => this.plugins.exclusive(fn));
  }

  async inspect(bytes: Uint8Array): Promise<PackageInspection<PluginManifest>> {
    return this.plugins.exclusive(async () => {
      const files = extractPackageArchive(bytes, "PLUGIN_PACKAGE_INVALID");
      const rawBytes = files.get("plugin.json");
      if (!rawBytes || rawBytes.byteLength > 256 * 1024) {
        throw new AppError(
          "PLUGIN_PACKAGE_INVALID",
          "插件清单无效，包根目录必须包含 plugin.json",
        );
      }
      let manifest: PluginManifest;
      try {
        const parsed = JSON.parse(new TextDecoder().decode(rawBytes)) as Record<
          string,
          unknown
        >;
        if (
          parsed &&
          typeof parsed === "object" &&
          "apiVersion" in parsed &&
          parsed.apiVersion !== 1
        ) {
          throw new AppError("PLUGIN_VERSION", "Incompatible API version");
        }
        manifest = validatePluginManifest(parsed, { allowBuiltin: false });
      } catch (error) {
        if (error instanceof AppError) throw error;
        throw new AppError(
          "PLUGIN_PACKAGE_INVALID",
          error instanceof DeclarationError
            ? error.message
            : "插件清单无效，包根目录必须包含有效 plugin.json",
        );
      }
      if (!files.has(manifest.entry)) {
        throw new AppError("PLUGIN_PACKAGE_INVALID", "插件入口文件不存在");
      }
      for (const workerPath of Object.values(manifest.workers ?? {})) {
        if (!files.has(workerPath)) {
          throw new AppError(
            "PLUGIN_PACKAGE_INVALID",
            `插件 Worker 文件不存在：${workerPath}`,
          );
        }
      }
      if (
        (await this.list()).some((p) => this.key(p) === this.key(manifest))
      ) {
        throw new Conflict("该插件版本已安装，不支持覆盖或升级");
      }
      return this.staging.stage(files, manifest);
    });
  }

  async cancel(ticket: string) {
    return this.plugins.exclusive(() => this.staging.cancel(ticket));
  }

  async install(ticket: string, confirmed: boolean): Promise<PackageView> {
    return this.plugins.exclusive(async () => {
      const { key, manifest, directory } = await this.staging.commit(
        ticket,
        confirmed,
        async (k) => (await this.list()).some((p) => this.key(p) === k),
      );
      const record: Installed = { manifest, directory, error: null };
      this.installed.set(key, record);
      await this.load(record);
      return requireValue((await this.list()).find((p) => this.key(p) === key));
    });
  }

  async reload(id: string, version: string): Promise<PackageView> {
    return this.plugins.exclusive(async () => {
      const record = requireValue(this.installed.get(`${id}@${version}`));
      if (!record.error) throw new Conflict("插件已加载，无需重试");
      await this.load(record);
      if (!record.error) {
        await this.plugins.initializePackageInstances(id, version);
      }
      return requireValue(
        (await this.list()).find((p) => p.id === id && p.version === version),
      );
    });
  }

  async uninstall(id: string, version: string) {
    return this.plugins.exclusive(async () => {
      await this.plugins.assertPackageUnused(id, version);
      const key = `${id}@${version}`;
      const record = requireValue(this.installed.get(key));
      const removed = join(this.root, ".removed-" + crypto.randomUUID());
      await rename(record.directory, removed);
      this.plugins.forgetPackage(id, version);
      this.installed.delete(key);
      await this.staging.removeDirectory(removed);
    });
  }

  async close() {
    await this.staging.close();
  }
}
