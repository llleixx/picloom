import { readdir, readFile, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import {
  assetPath,
  DeclarationError,
  initialConfig,
  isValidPackageId,
  isValidVersion,
  type Config,
  type ThemeManifest,
} from "@picloom/package-rules";
import {
  validateThemeConfig,
  validateThemeManifest,
} from "@picloom/package-rules/validate";
import { SiteSettings, type ThemeState as State } from "../infra/site-settings";
import {
  extractPackageArchive,
  PackageStageManager,
  THEME_EXPANDED_LIMIT,
  THEME_PACKAGE_LIMIT,
} from "../infra/package-staging";
import { safePath } from "../infra/files";
import { AppError, Conflict, requireValue } from "../core/errors";
import { defaultThemeManifest } from "../../shared/default-theme";
import type {
  InstalledTheme,
  PackageInspection,
  ThemeView,
} from "../../shared/config";

export const PACKAGE_LIMIT = THEME_PACKAGE_LIMIT;

const BUILTIN_DEFAULT_KEY = `${defaultThemeManifest.id}@${defaultThemeManifest.version}`;

interface InstalledRecord {
  manifest: ThemeManifest;
  source: "builtin" | "external";
  status: "loaded" | "failed";
  error: string | null;
}

function invalidTheme(
  message = "Invalid theme package or configuration",
  fields?: Array<{ path: string; message: string }>,
) {
  return new AppError("THEME_INVALID", message, 400, fields);
}

function referencedFiles(m: ThemeManifest): string[] {
  return [
    ...(m.styles ?? []),
    ...(m.preview ? [m.preview] : []),
    ...Object.values(m.pages).flatMap((p) =>
      p ? [p.entry, ...(p.styles ?? [])] : [],
    ),
  ];
}

export class Themes {
  private get state(): State {
    return this.store.get().themes;
  }
  private installed = new Map<string, InstalledRecord>();
  private staging: PackageStageManager<ThemeManifest>;
  private pending: Promise<unknown> = Promise.resolve();
  readonly root: string;

  constructor(
    dataRoot: string,
    readonly store = new SiteSettings(dataRoot),
  ) {
    this.root = join(dataRoot, "themes");
    this.staging = new PackageStageManager(this.root, {
      stageLimit: "THEME_STAGE_LIMIT",
      confirmationRequired: "THEME_CONFIRMATION_REQUIRED",
      stageExpired: "THEME_STAGE_EXPIRED",
      invalid: "THEME_PACKAGE_INVALID",
    });
    const validatedDefault = validateThemeManifest(
      structuredClone(defaultThemeManifest),
      { allowBuiltin: true },
    );
    this.installed.set(BUILTIN_DEFAULT_KEY, {
      manifest: validatedDefault,
      source: "builtin",
      status: "loaded",
      error: null,
    });
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.pending.then(fn);
    this.pending = p.catch(() => {});
    return p;
  }

  async close() {
    await this.pending;
    await this.staging.close();
  }

  private key(id: string, version: string): string {
    if (
      !isValidPackageId(id, { allowBuiltin: true }) ||
      !isValidVersion(version)
    ) {
      throw invalidTheme();
    }
    return `${id}@${version}`;
  }

  private getRecord(key: string): InstalledRecord {
    const record = this.installed.get(key);
    if (!record) throw new AppError("NOT_FOUND", "Theme not found", 404);
    return record;
  }

  private assertValidatedConfig(
    schema: ThemeManifest["configSchema"],
    value: unknown,
    initialize = false,
  ): Config {
    const res = validateThemeConfig(schema, value, { initialize });
    if (!res.ok) {
      throw invalidTheme(
        "Theme configuration does not match schema",
        res.errors,
      );
    }
    return res.value;
  }

  async start() {
    await this.store.load();
    await this.staging.cleanTransientDirectories();
    for (const entry of await readdir(this.root, { withFileTypes: true })) {
      if (entry.name.startsWith(".stage-")) {
        await rm(join(this.root, entry.name), { recursive: true, force: true });
        continue;
      }
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
      const directory = join(this.root, entry.name);
      if (!(await Bun.file(join(directory, "theme.json")).exists())) continue;
      try {
        const raw = JSON.parse(
          await readFile(join(directory, "theme.json"), "utf8"),
        ) as Record<string, unknown>;
        if (
          typeof raw.id !== "string" ||
          typeof raw.version !== "string" ||
          !isValidPackageId(raw.id) ||
          !isValidVersion(raw.version) ||
          raw.id.startsWith("builtin.") ||
          entry.name !== `${raw.id}@${raw.version}`
        ) {
          continue;
        }
        try {
          const m = validateThemeManifest(raw, { allowBuiltin: false });
          for (const ref of referencedFiles(m)) {
            const full = await safePath(directory, ref).catch(() => null);
            if (!full || !(await Bun.file(full).exists())) {
              throw new DeclarationError(`/: Missing theme resource: ${ref}`);
            }
          }
          this.installed.set(entry.name, {
            manifest: m,
            source: "external",
            status: "loaded",
            error: null,
          });
        } catch (err) {
          this.installed.set(entry.name, {
            manifest: {
              id: raw.id,
              version: raw.version,
              apiVersion: 1,
              defaultLocale: "en-US",
              configSchema: { type: "object", properties: {} },
              pages: {},
              messages: { "en-US": { "package.name": raw.id } },
            },
            source: "external",
            status: "failed",
            error:
              err instanceof DeclarationError
                ? err.message
                : "THEME_INCOMPATIBLE",
          });
        }
      } catch {
        console.error(JSON.stringify({ event: "theme_package_invalid" }));
      }
    }
  }

  private view(record: InstalledRecord, config: Config): ThemeView {
    const m = record.manifest;
    return {
      manifest: structuredClone(m),
      config: structuredClone(config),
      baseUrl: `/assets/themes/${m.id}/${m.version}/`,
      source: record.source,
    };
  }

  private activeKey(): string {
    const key = this.state.active;
    if (!key) return BUILTIN_DEFAULT_KEY;
    const record = this.installed.get(key);
    if (!record || record.status !== "loaded") return BUILTIN_DEFAULT_KEY;
    return key;
  }

  private isEnabledKey(key: string): boolean {
    if (key === BUILTIN_DEFAULT_KEY) return true;
    const record = this.installed.get(key);
    if (!record || record.status !== "loaded") return false;
    return this.state.active === key || this.state.enabled.includes(key);
  }

  active(): ThemeView {
    const key = this.activeKey();
    const record = this.getRecord(key);
    const config =
      this.state.configs[key] ?? initialConfig(record.manifest.configSchema);
    return this.view(record, config);
  }

  resolve(target?: string): ThemeView {
    if (!target) return this.active();
    if (target === "default" || target === BUILTIN_DEFAULT_KEY) {
      const record = this.getRecord(BUILTIN_DEFAULT_KEY);
      return this.view(
        record,
        this.state.configs[BUILTIN_DEFAULT_KEY] ??
          initialConfig(record.manifest.configSchema),
      );
    }
    const at = target.indexOf("@");
    if (at <= 0 || target.indexOf("@", at + 1) !== -1) {
      throw invalidTheme("Invalid theme identifier");
    }
    const key = this.key(target.slice(0, at), target.slice(at + 1));
    const record = this.getRecord(key);
    if (!this.isEnabledKey(key)) {
      throw new AppError("NOT_FOUND", "Theme is not enabled", 404);
    }
    const config = this.assertValidatedConfig(
      record.manifest.configSchema,
      this.state.configs[key] ?? initialConfig(record.manifest.configSchema),
    );
    return this.view(record, config);
  }

  list(): InstalledTheme[] {
    const currentActive = this.activeKey();
    return [...this.installed.entries()].map(([key, record]) => {
      const savedConfig =
        this.state.configs[key] ??
        (record.status === "loaded"
          ? initialConfig(record.manifest.configSchema)
          : {});
      const isActive = currentActive === key;
      const isEnabled = this.isEnabledKey(key);
      return {
        ...this.view(record, savedConfig),
        status: record.status,
        error: record.error,
        compatible: record.status === "loaded",
        enabled: isEnabled,
        active: isActive,
        canUninstall: record.source === "external" && !isEnabled,
      };
    });
  }

  preview(id: string, version: string): ThemeView {
    const key = this.key(id, version);
    const record = this.getRecord(key);
    if (record.status !== "loaded") {
      throw invalidTheme("Incompatible theme; install an updated version");
    }
    const config = this.assertValidatedConfig(
      record.manifest.configSchema,
      this.state.configs[key] ?? initialConfig(record.manifest.configSchema),
    );
    return this.view(record, config);
  }

  inspect(bytes: Uint8Array): Promise<PackageInspection<ThemeManifest>> {
    return this.serial(async () => {
      const files = extractPackageArchive(bytes, "THEME_PACKAGE_INVALID", {
        maxZipBytes: THEME_PACKAGE_LIMIT,
        maxExpandedBytes: THEME_EXPANDED_LIMIT,
      });
      const raw = files.get("theme.json");
      if (!raw || raw.byteLength > 256 * 1024) {
        throw new AppError(
          "THEME_PACKAGE_INVALID",
          "Invalid theme archive: root theme.json is required",
        );
      }
      let m: ThemeManifest;
      try {
        m = validateThemeManifest(JSON.parse(new TextDecoder().decode(raw)), {
          allowBuiltin: false,
        });
      } catch (error) {
        throw new AppError(
          "THEME_PACKAGE_INVALID",
          error instanceof DeclarationError
            ? error.message
            : "Invalid theme manifest",
        );
      }
      if (this.installed.has(`${m.id}@${m.version}`)) {
        throw new Conflict("Theme version already installed");
      }
      if (referencedFiles(m).some((p) => !files.has(p))) {
        throw new AppError(
          "THEME_PACKAGE_INVALID",
          "Missing theme entry or referenced asset",
        );
      }
      return this.staging.stage(files, m);
    });
  }

  cancel(ticket: string) {
    return this.serial(() => this.staging.cancel(ticket));
  }

  install(ticket: string, confirmed: boolean): Promise<InstalledTheme> {
    return this.serial(async () => {
      const { key, manifest, rollback } = await this.staging.commit(
        ticket,
        confirmed,
        (k) => this.installed.has(k),
      );
      const record: InstalledRecord = {
        manifest,
        source: "external",
        status: "loaded",
        error: null,
      };
      this.installed.set(key, record);
      try {
        const config = initialConfig(manifest.configSchema);
        await this.store.update((next) => {
          next.themes.configs[key] = config;
        });
      } catch (error) {
        this.installed.delete(key);
        await rollback();
        throw error;
      }
      return requireValue(
        this.list().find(
          (item) =>
            item.manifest.id === manifest.id &&
            item.manifest.version === manifest.version,
        ),
      );
    });
  }

  configure(
    id: string,
    version: string,
    value: unknown,
  ): Promise<InstalledTheme> {
    return this.serial(async () => {
      const key = this.key(id, version);
      const record = this.getRecord(key);
      if (record.status !== "loaded") throw invalidTheme("Incompatible theme");
      const config = this.assertValidatedConfig(
        record.manifest.configSchema,
        value,
      );
      await this.store.update((next) => {
        next.themes.configs[key] = config;
      });
      return requireValue(
        this.list().find(
          (item) =>
            item.manifest.id === id && item.manifest.version === version,
        ),
      );
    });
  }

  setEnabled(
    id: string,
    version: string,
    enabled: boolean,
  ): Promise<InstalledTheme> {
    return this.serial(async () => {
      const key = this.key(id, version);
      const record = this.getRecord(key);
      if (enabled) {
        if (record.status !== "loaded")
          throw invalidTheme("Incompatible theme");
        const config = this.assertValidatedConfig(
          record.manifest.configSchema,
          this.state.configs[key] ??
            initialConfig(record.manifest.configSchema),
        );
        if (key !== BUILTIN_DEFAULT_KEY) {
          await this.store.update((next) => {
            next.themes.configs[key] = config;
            if (!next.themes.enabled.includes(key)) {
              next.themes.enabled.push(key);
            }
          });
        }
      } else {
        if (key === BUILTIN_DEFAULT_KEY) {
          throw new Conflict("Built-in theme cannot be disabled");
        }
        if (this.activeKey() === key) {
          throw new Conflict("Default theme cannot be disabled");
        }
        await this.store.update((next) => {
          next.themes.enabled = next.themes.enabled.filter((k) => k !== key);
        });
      }
      return requireValue(
        this.list().find(
          (item) =>
            item.manifest.id === id && item.manifest.version === version,
        ),
      );
    });
  }

  activate(input: { id: string; version: string }): Promise<ThemeView> {
    return this.serial(async () => {
      const key = this.key(input.id, input.version);
      const record = this.getRecord(key);
      if (record.status !== "loaded") throw invalidTheme("Incompatible theme");
      const config = this.assertValidatedConfig(
        record.manifest.configSchema,
        this.state.configs[key] ?? initialConfig(record.manifest.configSchema),
      );
      await this.store.update((next) => {
        next.themes.configs[key] = config;
        if (key === BUILTIN_DEFAULT_KEY) {
          next.themes.active = null;
        } else {
          next.themes.active = key;
          if (!next.themes.enabled.includes(key)) {
            next.themes.enabled.push(key);
          }
        }
      });
      return this.active();
    });
  }

  uninstall(id: string, version: string) {
    return this.serial(async () => {
      const key = this.key(id, version);
      const record = this.getRecord(key);
      if (record.source === "builtin") {
        throw new AppError(
          "THEME_BUILTIN",
          "Built-in theme cannot be removed",
          409,
        );
      }
      if (this.isEnabledKey(key)) {
        throw new Conflict("Enabled theme cannot be removed");
      }
      await this.store.update((next) => {
        delete next.themes.configs[key];
        if (next.themes.active === key) next.themes.active = null;
        next.themes.enabled = next.themes.enabled.filter((k) => k !== key);
      });
      const removed = join(this.root, ".removed-" + crypto.randomUUID());
      await rename(join(this.root, key), removed);
      this.installed.delete(key);
      await this.staging.removeDirectory(removed);
      return { ok: true };
    });
  }

  async resource(req: Request, id: string, version: string, path: string) {
    if (!["GET", "HEAD"].includes(req.method))
      throw new AppError("METHOD", "Method not allowed", 405);
    const key = this.key(id, version);
    const record = this.getRecord(key);
    if (record.source === "builtin" || !assetPath(path))
      throw new AppError("NOT_FOUND", "Resource not found", 404);
    const full = await safePath(join(this.root, key), path).catch(() => null);
    if (!full) throw new AppError("NOT_FOUND", "Resource not found", 404);
    const file = Bun.file(full);
    if (!(await file.exists()))
      throw new AppError("NOT_FOUND", "Resource not found", 404);
    return new Response(req.method === "HEAD" ? null : file, {
      headers: {
        "content-type": /\.m?js$/.test(path)
          ? "text/javascript; charset=utf-8"
          : file.type,
        "cache-control": "public, max-age=31536000, immutable",
        "x-content-type-options": "nosniff",
      },
    });
  }
}
