import { realpathSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join, parse, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { sharp } from "../infra/images";
import {
  assetPath,
  initialConfig,
  DeclarationError,
  equalJson,
  pointer,
  readPointer,
  sanitizePlainMessage,
  sensitivePaths,
  writePointer,
  type Config,
  type ConfigSchema,
  type Json,
  type ParamsSchema,
  type PluginManifest,
  type Schema,
  type Stage,
} from "@picloom/package-rules";
import {
  compileSchema,
  schemaErrors,
  validatePluginManifest,
} from "@picloom/package-rules/validate";
import {
  isPluginError,
  normalizePluginErrorCode,
  PluginError,
  type DefinedPlugin,
  type InstanceServices,
  type LogLevel,
  type PackageResources,
  type PluginKind,
  type PluginModule,
  type Runtime,
  type Runtimes,
  type StageModule,
  type StoragePlugin,
} from "@picloom/plugin-sdk";
import { AppError, Conflict, requireValue } from "../core/errors";
import { Mutex } from "../core/concurrency";
import { Secrets } from "../infra/secrets";
import { contained, safePath } from "../infra/files";
import type { Persistence, Instance } from "../persistence/port";
import { entity } from "../persistence/port";
import type {
  InitError,
  InstanceView,
  PluginConfiguration,
  SecretEdit,
  UpgradeIntent,
  UpgradePreview,
} from "../../shared/config";

export interface LoadedPlugin {
  manifest: PluginManifest;
  module: PluginModule;
  source: "builtin" | "external";
  packageRoot?: string;
}

export interface ResolvedDescriptor {
  id: string;
  version: string;
  kind: PluginKind;
  packageRoot?: string;
  configSchemaVersion: number;
  configSchema: ConfigSchema;
  paramsSchema?: ParamsSchema;
  cacheable?: boolean;
  maxFileBytes?: number;
  localDirectory?: { configPath: string };
  createInstance: StageModule<Runtime>["createInstance"];
  validateConfig?: StageModule<Runtime>["validateConfig"];
  migrateConfig?: StageModule<Runtime>["migrateConfig"];
}

interface Slot {
  record: Instance;
  runtime: Runtime;
  workers: Set<Worker>;
  refs: number;
  retired: boolean;
  disposed: boolean;
}

function freeze<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

function split(
  value: Config,
  schema: Schema,
): { config: Config; secrets: Config } {
  const config: Config = {},
    secrets: Config = {};
  const props = schema.properties ?? {};
  for (const [key, val] of Object.entries(value)) {
    const rule = props[key] ?? {};
    if (rule["x-sensitive"] === true) secrets[key] = val;
    else if (
      rule.type === "object" &&
      val &&
      typeof val === "object" &&
      !Array.isArray(val)
    ) {
      const nested = split(val as Config, rule);
      config[key] = nested.config;
      if (Object.keys(nested.secrets).length) secrets[key] = nested.secrets;
    } else if (sensitivePaths(rule).includes("")) secrets[key] = val;
    else config[key] = val;
  }
  return { config, secrets };
}

export function mergeConfig(a: Config, b: Config): Config {
  const out = structuredClone(a);
  for (const [k, v] of Object.entries(b)) {
    if (
      v &&
      typeof v === "object" &&
      !Array.isArray(v) &&
      out[k] &&
      typeof out[k] === "object" &&
      !Array.isArray(out[k])
    )
      out[k] = mergeConfig(out[k] as Config, v as Config);
    else out[k] = structuredClone(v);
  }
  return out;
}

export function createStructuredLogger(base: Record<string, Json>) {
  return (level: LogLevel, event: string, fields?: Record<string, Json>) => {
    const safeLevel: LogLevel =
      level === "warn" || level === "error" ? level : "info";
    const safeFields: Record<string, Json> = {};
    if (fields && typeof fields === "object" && !Array.isArray(fields)) {
      let count = 0;
      for (const [key, val] of Object.entries(fields)) {
        if (count >= 16) break;
        if (!key || key in base || key === "level" || key === "event") continue;
        safeFields[key.slice(0, 64)] = val;
        count++;
      }
    }
    const payload = JSON.stringify({
      level: safeLevel,
      event: String(event).slice(0, 120),
      ...base,
      ...safeFields,
    });
    if (safeLevel === "error") console.error(payload);
    else if (safeLevel === "warn") console.warn(payload);
    else console.info(payload);
  };
}

function resolveContainedSync(packageRoot: string, relPath: string): string {
  if (!assetPath(relPath)) {
    throw new PluginError(
      "INVALID_INPUT",
      `Invalid package asset path: ${relPath}`,
    );
  }
  const candidate = contained(packageRoot, relPath);
  let realRoot: string;
  let realTarget: string;
  try {
    realRoot = realpathSync(packageRoot);
    realTarget = realpathSync(candidate);
    if (!statSync(realTarget).isFile()) {
      throw new PluginError(
        "NOT_FOUND",
        `Package asset is not a file: ${relPath}`,
      );
    }
  } catch (error) {
    if (isPluginError(error)) throw error;
    throw new PluginError("NOT_FOUND", `Package asset not found: ${relPath}`);
  }
  if (realTarget !== realRoot && !realTarget.startsWith(realRoot + sep)) {
    throw new PluginError(
      "INVALID_INPUT",
      `Package asset escapes root: ${relPath}`,
    );
  }
  return realTarget;
}

function assertStageModule(
  mod: unknown,
  location: string,
): asserts mod is StageModule<Runtime> {
  if (!mod || typeof mod !== "object") {
    throw new DeclarationError(`${location}: Missing runtime module`);
  }
  const m = mod as Record<string, unknown>;
  if (typeof m.createInstance !== "function") {
    throw new DeclarationError(
      `${location}: createInstance must be a function`,
    );
  }
  if (
    m.validateConfig !== undefined &&
    typeof m.validateConfig !== "function"
  ) {
    throw new DeclarationError(
      `${location}: validateConfig must be a function`,
    );
  }
  if (m.migrateConfig !== undefined && typeof m.migrateConfig !== "function") {
    throw new DeclarationError(`${location}: migrateConfig must be a function`);
  }
}

function assertDirectoryRoot(config: Config, configPath: string): string {
  const value = readPointer(config, configPath);
  if (typeof value !== "string" || !value.trim()) {
    throw new Error("Local directory must be a non-empty string");
  }
  const resolved = resolve(value);
  if (resolved !== value || resolved === parse(resolved).root) {
    throw new Error(
      "Local directory must be a normalized non-root absolute path",
    );
  }
  return resolved;
}

export class PluginManager {
  private definitions = new Map<string, LoadedPlugin>();
  private builtins = new Map<string, string>();
  private slots = new Map<string, Slot>();
  private retired = new Set<Slot>();
  private mutex = new Mutex();

  constructor(
    private db: Persistence,
    private secrets: Secrets,
    private dataRoot: string,
  ) {}

  register(
    plugin: {
      readonly manifest: PluginManifest | DefinedPlugin["manifest"];
      readonly module: PluginModule;
    },
    options: { source?: "builtin" | "external"; packageRoot?: string } = {},
  ) {
    const source = options.source ?? "builtin";
    if (
      !plugin ||
      typeof plugin !== "object" ||
      !plugin.manifest ||
      !plugin.module
    ) {
      throw new DeclarationError(
        "/: Expected plugin created with definePlugin()",
      );
    }
    const manifest = validatePluginManifest(structuredClone(plugin.manifest), {
      allowBuiltin: source === "builtin",
    });
    const mod = plugin.module;
    if (manifest.kind === "processor") {
      if (!("stages" in mod) || !mod.stages || typeof mod.stages !== "object") {
        throw new DeclarationError("/stages: Missing processor stage modules");
      }
      const manifestStages = Object.keys(manifest.stages ?? {}) as Stage[];
      const moduleStages = Object.keys(mod.stages) as Stage[];
      if (
        manifestStages.length !== moduleStages.length ||
        manifestStages.some((stage) => !moduleStages.includes(stage))
      ) {
        throw new DeclarationError(
          "/stages: Stage modules do not match manifest",
        );
      }
      for (const stage of manifestStages) {
        assertStageModule(mod.stages[stage], `/stages/${stage}`);
      }
    } else {
      assertStageModule(mod, "");
    }

    const key = `${manifest.id}@${manifest.version}`;
    if (this.definitions.has(key)) {
      throw new Conflict("Plugin version already loaded");
    }
    if (source === "builtin" && this.builtins.has(manifest.id)) {
      throw new Conflict("Built-in plugin already loaded");
    }
    this.definitions.set(key, {
      manifest,
      module: mod,
      source,
      packageRoot: options.packageRoot
        ? resolve(options.packageRoot)
        : undefined,
    });
    if (source === "builtin") {
      this.builtins.set(manifest.id, manifest.version);
    }
  }

  async loadPackage(directory: string): Promise<PluginManifest> {
    const raw = JSON.parse(
      await readFile(join(directory, "plugin.json"), "utf8"),
    ) as Record<string, unknown>;
    if (
      raw &&
      typeof raw === "object" &&
      "apiVersion" in raw &&
      raw.apiVersion !== 1
    ) {
      throw new AppError("PLUGIN_VERSION", "Incompatible API version");
    }
    const manifest = validatePluginManifest(raw, { allowBuiltin: false });
    const entry = await safePath(directory, manifest.entry);
    if (!(await Bun.file(entry).exists())) {
      throw new AppError("PLUGIN_INVALID", "Plugin entry file does not exist");
    }
    for (const workerPath of Object.values(manifest.workers ?? {})) {
      const resolvedWorker = await safePath(directory, workerPath);
      if (!(await Bun.file(resolvedWorker).exists())) {
        throw new AppError(
          "PLUGIN_INVALID",
          `Missing worker file: ${workerPath}`,
        );
      }
    }
    const imported = await import(
      pathToFileURL(entry).href + "?load=" + crypto.randomUUID()
    );
    const exported = imported.default as DefinedPlugin | undefined;
    if (
      !exported ||
      typeof exported !== "object" ||
      !exported.manifest ||
      !exported.module ||
      exported.manifest.id !== manifest.id ||
      exported.manifest.version !== manifest.version ||
      exported.manifest.kind !== manifest.kind
    ) {
      throw new AppError("PLUGIN_INVALID", "Manifest does not match module");
    }
    this.register(
      { manifest, module: exported.module },
      { source: "external", packageRoot: directory },
    );
    return manifest;
  }

  exclusive<T>(work: () => Promise<T>) {
    return this.mutex.run(work);
  }

  async initializePackageInstances(id: string, version: string) {
    for (const instance of await this.db.read((r) => r.instances()))
      if (instance.plugin_id === id && instance.plugin_version === version)
        await this.initialize(instance);
  }

  isBuiltin(id: string, version: string) {
    return this.builtins.get(id) === version;
  }

  async assertPackageUnused(id: string, version: string) {
    if (this.isBuiltin(id, version))
      throw new AppError("PLUGIN_BUILTIN", "内置插件不可卸载", 409);
    const instances = (await this.db.read((r) => r.instances())).filter(
      (i) => i.plugin_id === id && i.plugin_version === version,
    );
    if (instances.length)
      throw new Conflict(
        "请先处理并删除插件实例：" +
          instances
            .slice(0, 5)
            .map((i) => i.name)
            .join("、"),
      );
    if (
      [...this.slots.values(), ...this.retired].some(
        (s) =>
          s.record.plugin_id === id &&
          s.record.plugin_version === version &&
          s.refs > 0,
      )
    )
      throw new Conflict("插件仍有在途调用或文件流");
  }

  forgetPackage(id: string, version: string) {
    if (this.isBuiltin(id, version))
      throw new AppError("PLUGIN_BUILTIN", "内置插件不可卸载", 409);
    this.definitions.delete(id + "@" + version);
  }

  loaded(record: Pick<Instance, "plugin_id" | "plugin_version">): LoadedPlugin {
    return requireValue(
      this.definitions.get(record.plugin_id + "@" + record.plugin_version),
      "Plugin is not loaded",
    );
  }

  definition(
    record: Pick<Instance, "plugin_id" | "plugin_version">,
  ): PluginManifest {
    return this.loaded(record).manifest;
  }

  maxFileBytes(
    record: Pick<Instance, "plugin_id" | "plugin_version" | "kind">,
  ): number | undefined {
    if (record.kind !== "storage") return undefined;
    const item = this.definitions.get(
      record.plugin_id + "@" + record.plugin_version,
    );
    return item?.manifest.kind === "storage"
      ? item.manifest.maxFileBytes
      : undefined;
  }

  canImport(
    record: Instance,
    runtime: Runtime | undefined,
  ): runtime is StoragePlugin & Required<Pick<StoragePlugin, "listFiles">> {
    return (
      record.kind === "storage" &&
      !!runtime &&
      "listFiles" in runtime &&
      typeof runtime.listFiles === "function"
    );
  }

  descriptor(
    record: Pick<Instance, "plugin_id" | "plugin_version" | "stage">,
  ): ResolvedDescriptor {
    const item = this.loaded(record);
    const { manifest, module: mod, packageRoot } = item;
    if (manifest.kind !== "processor") {
      if (record.stage) {
        throw new AppError("CONFIG_INVALID", "Unexpected stage");
      }
      const stageMod = mod as StageModule<Runtime>;
      return {
        id: manifest.id,
        version: manifest.version,
        kind: manifest.kind,
        packageRoot,
        configSchemaVersion: manifest.configSchemaVersion,
        configSchema: manifest.configSchema,
        maxFileBytes:
          manifest.kind === "storage" ? manifest.maxFileBytes : undefined,
        localDirectory:
          manifest.kind === "storage" ? manifest.localDirectory : undefined,
        createInstance: stageMod.createInstance,
        validateConfig: stageMod.validateConfig,
        migrateConfig: stageMod.migrateConfig,
      };
    }
    const stageKey = record.stage;
    const stageManifest = stageKey ? manifest.stages?.[stageKey] : undefined;
    const procMod = mod as PluginModule<"processor">;
    const stageMod = stageKey ? procMod.stages[stageKey] : undefined;
    if (!stageManifest || !stageMod) {
      throw new AppError("CONFIG_INVALID", "Unsupported processor stage");
    }
    return {
      id: manifest.id,
      version: manifest.version,
      kind: manifest.kind,
      packageRoot,
      configSchemaVersion: stageManifest.configSchemaVersion,
      configSchema: stageManifest.configSchema,
      paramsSchema: stageManifest.paramsSchema,
      cacheable: stageManifest.cacheable,
      createInstance:
        stageMod.createInstance as StageModule<Runtime>["createInstance"],
      validateConfig: stageMod.validateConfig,
      migrateConfig: stageMod.migrateConfig,
    };
  }

  localDirectory(
    record: Instance,
  ): { id: string; root: string; configPath: string } | null {
    if (record.kind !== "storage") return null;
    const loaded = this.loaded(record);
    if (loaded.manifest.kind !== "storage" || !loaded.manifest.localDirectory) {
      return null;
    }
    const configPath = loaded.manifest.localDirectory.configPath;
    return {
      id: record.id,
      root: assertDirectoryRoot(record.config_json, configPath),
      configPath,
    };
  }

  private packageResources(
    packageRoot: string | undefined,
    workers: Set<Worker>,
  ): PackageResources {
    const requireRoot = () => {
      if (!packageRoot) {
        throw new PluginError(
          "NOT_FOUND",
          "Plugin package root is unavailable",
        );
      }
      return packageRoot;
    };
    return {
      async resolveAsset(path) {
        return resolveContainedSync(requireRoot(), path);
      },
      async readAsset(path) {
        const root = requireRoot();
        if (!assetPath(path)) {
          throw new PluginError(
            "INVALID_INPUT",
            `Invalid package asset path: ${path}`,
          );
        }
        const full = await safePath(root, path);
        const file = Bun.file(full);
        if (!(await file.exists())) {
          throw new PluginError(
            "NOT_FOUND",
            `Package asset not found: ${path}`,
          );
        }
        return file.bytes();
      },
      async openAsset(path) {
        const root = requireRoot();
        if (!assetPath(path)) {
          throw new PluginError(
            "INVALID_INPUT",
            `Invalid package asset path: ${path}`,
          );
        }
        const full = await safePath(root, path);
        const file = Bun.file(full);
        if (!(await file.exists())) {
          throw new PluginError(
            "NOT_FOUND",
            `Package asset not found: ${path}`,
          );
        }
        return file.stream();
      },
      createWorker(entry) {
        const full = resolveContainedSync(requireRoot(), entry);
        const worker = new Worker(pathToFileURL(full).href);
        workers.add(worker);
        worker.addEventListener?.("close", () => {
          workers.delete(worker);
        });
        return worker;
      },
    };
  }

  private services(
    record: Pick<Instance, "id" | "secrets_encrypted">,
    packageRoot: string | undefined,
    workers: Set<Worker>,
  ): InstanceServices {
    return {
      images: { sharp },
      package: this.packageResources(packageRoot, workers),
      log: createStructuredLogger({ instanceId: record.id }),
      readSecrets: async () =>
        freeze(this.secrets.decrypt(record.secrets_encrypted, record.id)),
    };
  }

  private terminateWorkers(workers: Set<Worker>) {
    for (const worker of workers) {
      try {
        void worker.terminate();
      } catch {
        /* Ignore already-terminated workers */
      }
    }
    workers.clear();
  }

  private async dispose(slot: Slot) {
    if (slot.retired && slot.refs === 0 && !slot.disposed) {
      slot.disposed = true;
      try {
        await slot.runtime.dispose?.();
      } catch {
        console.error(
          JSON.stringify({
            event: "plugin_dispose_failed",
            instanceId: slot.record.id,
          }),
        );
      } finally {
        this.terminateWorkers(slot.workers);
        this.retired.delete(slot);
      }
    }
  }

  async retire(id: string) {
    const slot = this.slots.get(id);
    if (slot) {
      this.slots.delete(id);
      slot.retired = true;
      this.retired.add(slot);
      await this.dispose(slot);
    }
  }

  private async createSlot(record: Instance): Promise<Slot> {
    const workers = new Set<Worker>();
    try {
      const def = this.descriptor(record);
      if (record.config_schema_version !== def.configSchemaVersion)
        throw new Error("Incompatible config");
      const runtime = await def.createInstance({
        id: record.id,
        config: freeze(structuredClone(record.config_json)),
        services: this.services(record, def.packageRoot, workers),
      });
      const required = {
        path: ["generate"],
        storage: ["write", "read", "delete"],
        processor: ["process"],
      }[record.kind];
      if (
        required.some(
          (k) =>
            typeof (runtime as unknown as Record<string, unknown>)[k] !==
            "function",
        )
      ) {
        await runtime.dispose?.();
        throw new Error("Missing method");
      }
      return {
        record,
        runtime,
        workers,
        refs: 0,
        retired: false,
        disposed: false,
      };
    } catch (error) {
      this.terminateWorkers(workers);
      throw error;
    }
  }
  async directConfiguration(pluginId: string, version: string) {
    const def = this.descriptor({
      plugin_id: pluginId,
      plugin_version: version,
      stage: "post_save",
    });
    if (sensitivePaths(def.configSchema).length)
      throw new AppError(
        "CONFIG_INVALID",
        "A preset is required for sensitive configuration",
      );
    const prepared = await this.prepare({
      pluginId,
      version,
      stage: "post_save",
      name: "Manual processing",
      config: initialConfig(def.configSchema),
    });
    return prepared.record;
  }
  async acquireDirect(pluginId: string, version: string) {
    return this.exclusive(async () => {
      const record = await this.directConfiguration(pluginId, version);
      const slot = await this.createSlot(record);
      this.slots.set(record.id, slot);
      const lease = this.acquire(record.id, "post_save");
      await this.retire(record.id);
      return lease;
    });
  }
  private async initialize(record: Instance) {
    try {
      this.slots.set(record.id, await this.createSlot(record));
      await this.db.transaction((x) => x.initError(record.id, null));
      return true;
    } catch (error) {
      const initErr: InitError = isPluginError(error)
        ? {
            code: normalizePluginErrorCode(error.code),
            ...(sanitizePlainMessage(error.message, 240)
              ? { message: sanitizePlainMessage(error.message, 240) }
              : {}),
          }
        : { code: "FAILED" };
      await this.db.transaction((x) => x.initError(record.id, initErr));
      return false;
    }
  }

  async start() {
    for (const record of await this.db.read((x) => x.instances()))
      await this.initialize(record);
  }

  private async migrateConfiguration(
    old: Instance,
    target: ResolvedDescriptor,
    config: Config,
  ): Promise<Config> {
    try {
      const migrated = target.migrateConfig
        ? await target.migrateConfig({
            from: {
              pluginVersion: old.plugin_version,
              configSchemaVersion: old.config_schema_version,
            },
            apiVersion: 1,
            config,
          })
        : config;
      if (!migrated || typeof migrated !== "object" || Array.isArray(migrated))
        throw new Error();
      return JSON.parse(JSON.stringify(migrated));
    } catch {
      throw new AppError(
        "PLUGIN_MIGRATION_FAILED",
        "Configuration migration failed",
        400,
      );
    }
  }

  private upgradeTarget(old: Instance, version: string) {
    if (
      this.isBuiltin(old.plugin_id, old.plugin_version) ||
      this.isBuiltin(old.plugin_id, version)
    )
      throw new AppError(
        "PLUGIN_UPGRADE_UNSUPPORTED",
        "Built-in plugins are updated with the server",
        400,
      );
    const target = this.descriptor({ ...old, plugin_version: version });
    if (target.kind !== old.kind || version === old.plugin_version)
      throw new AppError(
        "CONFIG_INVALID",
        "Choose a different version of the same plugin",
      );
    return target;
  }

  async previewUpgrade(id: string, version: string): Promise<UpgradePreview> {
    const old = requireValue(await this.db.read((r) => r.instance(id)));
    const target = this.upgradeTarget(old, version);
    const full = structuredClone(old.config_json);
    const secrets = this.secrets.decrypt(old.secrets_encrypted, id);
    for (const path of sensitivePaths(this.descriptor(old).configSchema))
      writePointer(full, path, readPointer(secrets, path));
    const migrated = await this.migrateConfiguration(old, target, full);
    if (target.localDirectory) {
      const value = readPointer(migrated, target.localDirectory.configPath);
      if (typeof value === "string" && value.trim())
        writePointer(
          migrated,
          target.localDirectory.configPath,
          resolve(this.dataRoot, value.trim()),
        );
    }
    const validate = compileSchema(target.configSchema, "plugin");
    validate(migrated);
    const fields = schemaErrors(validate.errors);
    const parts = split(migrated, target.configSchema);
    const secretEdits: Record<string, SecretEdit> = {};
    for (const path of sensitivePaths(target.configSchema)) {
      const value = readPointer(parts.secrets, path);
      secretEdits[path] =
        value === undefined
          ? { action: "clear" }
          : { action: "replace", value };
    }
    return {
      fields,
      configuration: {
        key: id,
        pluginId: old.plugin_id,
        version,
        config: parts.config,
        secretEdits,
        upgrade: {
          fromVersion: old.plugin_version,
          configVersion: old.config_version,
        },
      },
    };
  }

  async prepareCopy(id: string) {
    const old = requireValue(await this.db.read((r) => r.instance(id)));
    const secrets = this.secrets.decrypt(old.secrets_encrypted, id);
    return this.prepare({
      stage: old.stage ?? undefined,
      pluginId: old.plugin_id,
      version: old.plugin_version,
      name: old.name,
      config: structuredClone(old.config_json),
      secretEdits: Object.fromEntries(
        sensitivePaths(this.descriptor(old).configSchema).flatMap((path) => {
          const value = readPointer(secrets, path);
          return value === undefined
            ? []
            : [[path, { action: "replace" as const, value }]];
        }),
      ),
    });
  }

  async prepare(input: {
    id?: string;
    stage?: Stage;
    pluginId: string;
    version: string;
    name: string;
    config: Config;
    maxStorageBytes?: number | null;
    expectedVersion?: number;
    secretEdits?: Record<string, SecretEdit>;
    upgrade?: UpgradeIntent;
  }) {
    const old = input.id
      ? requireValue(await this.db.read((x) => x.instance(input.id!)))
      : null;
    if (
      old &&
      (input.expectedVersion !== old.config_version ||
        old.plugin_id !== input.pluginId ||
        (old.plugin_version !== input.version && !input.upgrade) ||
        old.stage !== (input.stage ?? null))
    )
      throw new Conflict();
    const def = this.descriptor({
      plugin_id: input.pluginId,
      plugin_version: input.version,
      stage: input.stage ?? null,
    });
    if (input.upgrade) {
      if (
        !old ||
        old.plugin_version === input.version ||
        input.upgrade.fromVersion !== old.plugin_version ||
        input.upgrade.configVersion !== old.config_version
      )
        throw new Conflict();
      this.upgradeTarget(old, input.version);
    }
    const full = structuredClone(input.config);
    const previous = old
      ? this.secrets.decrypt(old.secrets_encrypted, old.id)
      : {};
    const paths = sensitivePaths(def.configSchema);
    if (Object.keys(input.secretEdits ?? {}).some((p) => !paths.includes(p)))
      throw new AppError("CONFIG_INVALID", "Unknown sensitive field");
    for (const path of paths) {
      writePointer(full, path, undefined);
      const edit = input.secretEdits?.[path] ?? { action: "preserve" };
      if (!edit || !["preserve", "replace", "clear"].includes(edit.action))
        throw new AppError(
          "CONFIG_INVALID",
          "Invalid sensitive field operation",
        );
      const value =
        edit.action === "replace"
          ? edit.value
          : edit.action === "preserve"
            ? readPointer(previous, path)
            : undefined;
      writePointer(full, path, value);
    }
    if (!input.name?.trim() || input.name.length > 100)
      throw new AppError("CONFIG_INVALID", "实例名称须为 1–100 字符");
    if (def.localDirectory) {
      const value = readPointer(full, def.localDirectory.configPath);
      if (typeof value === "string" && value.trim())
        writePointer(
          full,
          def.localDirectory.configPath,
          resolve(this.dataRoot, value.trim()),
        );
    }
    const validate = compileSchema(def.configSchema, "plugin");
    if (!validate(full))
      throw new AppError(
        "CONFIG_INVALID",
        "Configuration does not match plugin schema",
        400,
        schemaErrors(validate.errors),
      );
    if (def.localDirectory) {
      try {
        assertDirectoryRoot(full, def.localDirectory.configPath);
      } catch {
        throw new AppError(
          "CONFIG_INVALID",
          "Local directory must be a non-empty path",
        );
      }
    }
    if (def.validateConfig) {
      const errors = await def.validateConfig(freeze(structuredClone(full)));
      if (errors.length)
        throw new AppError(
          "CONFIG_INVALID",
          "Plugin rejected configuration",
          400,
          errors.map((e) => ({
            path: e.path ?? "",
            message:
              (typeof e.message === "string" &&
                sanitizePlainMessage(e.message)) ||
              "Field does not meet plugin requirements.",
          })),
        );
    }
    const parts = split(full, def.configSchema);
    if (old) {
      const previousFull = mergeConfig(old.config_json, previous);
      const check = (rule: Schema, path: string) => {
        if (
          rule["x-immutable"] &&
          (!input.upgrade || readPointer(previousFull, path) !== undefined) &&
          !equalJson(readPointer(previousFull, path), readPointer(full, path))
        )
          throw new AppError(
            "NEW_INSTANCE_REQUIRED",
            "存储目标变化需要创建新实例",
          );
        for (const [key, child] of Object.entries(
          (rule.properties ?? {}) as Record<string, Schema>,
        ))
          check(child, path + "/" + pointer(key));
      };
      check(def.configSchema, "");
      if (input.upgrade) check(this.descriptor(old).configSchema, "");
    }
    const maxStorageBytes =
      input.maxStorageBytes === undefined
        ? (old?.max_storage_bytes ?? null)
        : input.maxStorageBytes;
    if (
      maxStorageBytes !== null &&
      (def.kind !== "storage" ||
        !Number.isSafeInteger(maxStorageBytes) ||
        maxStorageBytes <= 0)
    )
      throw new AppError(
        "CONFIG_INVALID",
        "Storage capacity must be a positive integer",
      );
    const record: Instance = {
      ...(old ?? entity()),
      max_storage_bytes: maxStorageBytes,
      plugin_id: def.id,
      plugin_version: def.version,
      kind: def.kind,
      stage: input.stage ?? null,
      name: input.name,
      config_json: parts.config,
      config_version: (old?.config_version ?? 0) + 1,
      config_schema_version: def.configSchemaVersion,
      secrets_encrypted: null,
      init_error_json: null,
      updated_at: Date.now(),
    };
    record.secrets_encrypted = this.secrets.encrypt(parts.secrets, record.id);

    return { record, old };
  }

  async persistPrepared(
    x: import("../persistence/port").Repositories,
    prepared: Awaited<ReturnType<PluginManager["prepare"]>>,
  ) {
    const { record, old } = prepared;
    await x.saveInstance(record, old?.config_version);
  }

  async activate(id: string) {
    await this.retire(id);
    await this.initialize(
      requireValue(await this.db.read((r) => r.instance(id))),
    );
  }

  async save(input: {
    id?: string;
    stage?: Stage;
    pluginId: string;
    version: string;
    name: string;
    config: Config;
    maxStorageBytes?: number | null;
    expectedVersion?: number;
    secretEdits?: Record<string, SecretEdit>;
    upgrade?: UpgradeIntent;
  }): Promise<Instance> {
    return this.mutex.run(async () => {
      const prepared = await this.prepare(input);
      await this.db.transaction((r) => this.persistPrepared(r, prepared));
      await this.activate(prepared.record.id);
      return requireValue(
        await this.db.read((r) => r.instance(prepared.record.id)),
      );
    });
  }

  cacheConfiguration(record: Instance): Config {
    return mergeConfig(
      record.config_json,
      this.secrets.decrypt(record.secrets_encrypted, record.id),
    );
  }

  acquire<K extends keyof Runtimes>(
    id: string,
    kind: K,
  ): {
    runtime: Runtimes[K];
    record: Instance;
    release: () => Promise<void>;
  } {
    const slot = this.slots.get(id);
    if (
      !slot ||
      (slot.record.kind === "processor"
        ? slot.record.stage !== kind
        : slot.record.kind !== kind)
    )
      throw new AppError(
        "INSTANCE_UNAVAILABLE",
        "Plugin instance is unavailable",
        503,
      );
    slot.refs++;
    let released = false;
    return {
      runtime: slot.runtime as Runtimes[K],
      record: structuredClone(slot.record),
      release: async () => {
        if (released) return;
        released = true;
        slot.refs--;
        await this.dispose(slot);
      },
    };
  }

  async close() {
    for (const id of [...this.slots.keys()]) await this.retire(id);
    if ([...this.retired].some((s) => s.refs))
      throw new Error("Plugin calls still active");
  }

  manifestsView(): Array<{
    manifest: PluginManifest;
    source: "builtin" | "external";
  }> {
    return [...this.definitions.values()].map((item) => ({
      manifest: structuredClone(item.manifest),
      source: item.source,
    }));
  }

  isReady(id: string, kind?: PluginKind) {
    const slot = this.slots.get(id);
    return !!slot && (!kind || slot.record.kind === kind);
  }

  async revealSecret(id: string, path: string): Promise<Json | undefined> {
    const record = requireValue(await this.db.read((r) => r.instance(id)));
    if (!sensitivePaths(this.descriptor(record).configSchema).includes(path))
      throw new AppError("CONFIG_INVALID", "Unknown sensitive field");
    return readPointer(
      this.secrets.decrypt(record.secrets_encrypted, id),
      path,
    );
  }

  configurationView(record: Instance): PluginConfiguration & {
    key: string;
    secretPresence: Record<string, boolean>;
    ready: boolean;
    error: string | null;
    errorCode: InitError["code"] | null;
  } {
    const id = record.id;
    const loaded = this.definitions.get(
      record.plugin_id + "@" + record.plugin_version,
    );
    const secret = this.secrets.decrypt(record.secrets_encrypted, id);
    const presence: Record<string, boolean> = {};
    for (const path of loaded
      ? sensitivePaths(this.descriptor(record).configSchema)
      : [])
      presence[path] = readPointer(secret, path) !== undefined;
    const initErr = record.init_error_json;
    return {
      key: id,
      pluginId: record.plugin_id,
      version: record.plugin_version,
      config: structuredClone(record.config_json),
      secretPresence: presence,
      ready: this.isReady(id),
      error: initErr
        ? (initErr.message ?? "插件初始化失败，请检查配置后重试")
        : null,
      errorCode: initErr?.code ?? null,
    };
  }

  async view(id: string): Promise<InstanceView> {
    return this.db.read(
      async (r) =>
        (await this.instanceViews(r, [requireValue(await r.instance(id))]))[0]!,
    );
  }

  async storageViews(): Promise<InstanceView[]> {
    return this.db.read(async (r) =>
      this.instanceViews(
        r,
        (await r.instances()).filter((i) => i.kind === "storage"),
      ),
    );
  }

  private async instanceViews(
    r: import("../persistence/port").Repositories,
    records: Instance[],
  ): Promise<InstanceView[]> {
    const ids = records.map((i) => i.id);
    const references = await r.referencesForInstances(ids);
    const counts = await r.replicaCounts(ids);
    const usage = await r.storageUsage(ids);
    return records.map((record) => {
      const { key, ...configuration } = this.configurationView(record);
      const maxFileBytes = this.maxFileBytes(record);
      return {
        ...configuration,
        id: key,
        kind: record.kind,
        name: record.name,
        maxStorageBytes: record.max_storage_bytes ?? null,
        usedStorageBytes: usage.get(record.id) ?? 0,
        configVersion: record.config_version,
        ...(maxFileBytes !== undefined ? { maxFileBytes } : {}),
        canImport: this.canImport(record, this.slots.get(record.id)?.runtime),
        references: references.get(record.id) ?? [],
        replicaCount: counts.get(record.id) ?? 0,
      };
    });
  }

  async reinitialize(id: string) {
    return this.mutex.run(async () => {
      const record = requireValue(await this.db.read((r) => r.instance(id)));
      await this.retire(id);
      await this.initialize(record);
      return this.view(id);
    });
  }

  async remove(id: string) {
    return this.mutex.run(async () => {
      requireValue(await this.db.read((r) => r.instance(id)));
      if (
        (this.slots.get(id)?.refs ?? 0) ||
        [...this.retired].some((s) => s.record.id === id && s.refs)
      )
        throw new Conflict("实例仍有在途调用");
      await this.db.transaction(async (r) => {
        const refs = await r.instanceReferences(id);
        const replicaCount = await r.instanceReplicaCount(id);
        if (refs.length || replicaCount)
          throw new Conflict(
            "实例仍被引用：" +
              refs
                .slice(0, 5)
                .map((x) => x.name)
                .join("、") +
              (replicaCount ? `；文件副本：${replicaCount}` : ""),
          );
        await r.deleteInstance(id);
      });
      await this.retire(id);
    });
  }
}
