import { createHash } from "node:crypto";
import {
  assertMessageCatalog,
  assertMessageKey,
  isValidPackageId,
  isValidVersion,
  type PluginKind,
  type PluginManifest,
  type Stage,
  type ThemeManifest,
  type ThemePage,
} from "@picloom/package-rules";
import { AppError, Conflict } from "./errors";
import {
  PLUGIN_PACKAGE_LIMIT,
  THEME_PACKAGE_LIMIT,
} from "../infra/package-staging";
import {
  downloadPublicHttpsBytes,
  type PublicHttpsFetcher,
} from "../infra/remote-image";
import type { PluginPackages } from "../plugins/packages";
import type { Themes } from "../themes/manager";
import type {
  PackageInspection,
  RegistryCatalog,
  RegistryPackage,
} from "../../shared/config";

const CATALOG_LIMIT = 2 * 1024 * 1024;
const CATALOG_TTL_MS = 15 * 60_000;
const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const SHA256_PATTERN = /^[a-f0-9]{64}$/;
const PLUGIN_KINDS = new Set<PluginKind>(["path", "storage", "processor"]);
const STAGES = new Set<Stage>(["upload", "access", "post_save"]);
const THEME_PAGES = new Set<ThemePage>(["home", "login"]);

function isSafeHttpsUrl(value: unknown): value is string {
  if (typeof value !== "string" || !value || value.length > 2048) return false;
  try {
    const parsed = new URL(value);
    return (
      parsed.protocol === "https:" && !parsed.username && !parsed.password
    );
  } catch {
    return false;
  }
}

function parseRegistryEntry(raw: unknown): RegistryPackage | null {
  if (
    !raw ||
    typeof raw !== "object" ||
    Array.isArray(raw) ||
    Object.getPrototypeOf(raw) !== Object.prototype
  )
    return null;
  const record = raw as Record<string, unknown>;
  const {
    type,
    id,
    version,
    apiVersion,
    publisher,
    author,
    repo,
    downloadUrl,
    sha256,
    size,
    publishedAt,
    defaultLocale,
    messages,
  } = record;

  if (type !== "plugin" && type !== "theme") return null;
  if (!isValidPackageId(id, { allowBuiltin: false })) return null;
  if (!isValidVersion(version)) return null;
  if (apiVersion !== 1) return null;
  if (publisher !== "official" && publisher !== "community") return null;
  if (publisher === "community" && id.startsWith("picloom.")) return null;
  if (
    typeof repo !== "string" ||
    !REPO_PATTERN.test(repo) ||
    repo.split("/").some((s) => s === "." || s === "..")
  )
    return null;
  if (!isSafeHttpsUrl(downloadUrl)) return null;
  if (typeof sha256 !== "string" || !SHA256_PATTERN.test(sha256)) return null;
  const maxPackageBytes =
    type === "plugin" ? PLUGIN_PACKAGE_LIMIT : THEME_PACKAGE_LIMIT;
  if (
    typeof size !== "number" ||
    !Number.isSafeInteger(size) ||
    size <= 0 ||
    size > maxPackageBytes
  )
    return null;
  if (
    author !== undefined &&
    (typeof author !== "string" || !author.trim() || author.length > 120)
  )
    return null;
  if (
    publishedAt !== undefined &&
    (typeof publishedAt !== "string" ||
      !publishedAt.trim() ||
      publishedAt.length > 64)
  )
    return null;

  try {
    const catalog = {
      defaultLocale: defaultLocale as string,
      messages: messages as Record<string, Record<string, string>>,
    };
    assertMessageCatalog(catalog);
    assertMessageKey(catalog, "package.name");
  } catch {
    return null;
  }

  const validPublisher: "official" | "community" = publisher;
  const base = {
    id,
    version,
    apiVersion: 1 as const,
    publisher: validPublisher,
    ...(author !== undefined ? { author: author.trim() } : {}),
    repo,
    downloadUrl,
    sha256,
    size,
    ...(publishedAt !== undefined ? { publishedAt } : {}),
    defaultLocale: defaultLocale as string,
    messages: structuredClone(
      messages as Record<string, Record<string, string>>,
    ),
  };

  if (type === "plugin") {
    const kind = record.kind as PluginKind;
    if (!PLUGIN_KINDS.has(kind)) return null;
    let supportedStages: Stage[] | undefined;
    if (record.supportedStages !== undefined) {
      if (
        !Array.isArray(record.supportedStages) ||
        record.supportedStages.some((s) => !STAGES.has(s as Stage))
      )
        return null;
      supportedStages = [...new Set(record.supportedStages as Stage[])];
    }
    return {
      ...base,
      type: "plugin",
      kind,
      ...(supportedStages ? { supportedStages } : {}),
    };
  }

  if (
    !Array.isArray(record.pages) ||
    !record.pages.length ||
    record.pages.some((p) => !THEME_PAGES.has(p as ThemePage))
  )
    return null;
  if (record.previewUrl !== undefined && !isSafeHttpsUrl(record.previewUrl))
    return null;
  return {
    ...base,
    type: "theme",
    pages: [...new Set(record.pages as ThemePage[])],
    ...(record.previewUrl !== undefined
      ? { previewUrl: record.previewUrl }
      : {}),
  };
}

export function validateRegistryCatalog(raw: unknown): RegistryCatalog {
  if (
    !raw ||
    typeof raw !== "object" ||
    Array.isArray(raw) ||
    (raw as Record<string, unknown>).format !== 1 ||
    typeof (raw as Record<string, unknown>).generatedAt !== "string" ||
    !Array.isArray((raw as Record<string, unknown>).packages)
  ) {
    throw new AppError(
      "MARKETPLACE_INVALID",
      "Invalid marketplace index payload",
      502,
    );
  }
  const list = (raw as { packages: unknown[] }).packages;
  if (list.length > 2000) {
    throw new AppError(
      "MARKETPLACE_INVALID",
      "Marketplace index exceeds entry limit",
      502,
    );
  }
  const seen = new Set<string>();
  const packages: RegistryPackage[] = [];
  for (const entry of list) {
    const parsed = parseRegistryEntry(entry);
    if (!parsed) continue;
    const key = `${parsed.type}:${parsed.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    packages.push(parsed);
  }
  return {
    format: 1,
    generatedAt: (raw as { generatedAt: string }).generatedAt,
    packages,
  };
}

export class Marketplace {
  private cached: {
    catalog: RegistryCatalog;
    fetchedAt: number;
    expiresAt: number;
  } | null = null;
  private inflight: Promise<RegistryCatalog> | null = null;

  constructor(
    readonly registryUrl: string,
    private packages: PluginPackages,
    private themes: Themes,
    private fetcher: PublicHttpsFetcher = downloadPublicHttpsBytes,
    private options: { ttlMs?: number; minRefreshMs?: number } = {},
  ) {}

  async catalog(
    input: { refresh?: boolean; signal?: AbortSignal } = {},
  ): Promise<RegistryCatalog> {
    const now = Date.now();
    const minRefreshMs = this.options.minRefreshMs ?? 3_000;
    if (this.cached) {
      if (!input.refresh && this.cached.expiresAt > now) {
        return structuredClone(this.cached.catalog);
      }
      if (input.refresh && now - this.cached.fetchedAt < minRefreshMs) {
        return structuredClone(this.cached.catalog);
      }
    }
    if (this.inflight) {
      return structuredClone(await this.inflight);
    }
    const load = (async () => {
      const bytes = await this.fetcher(this.registryUrl, {
        maxBytes: CATALOG_LIMIT,
        timeoutMs: 15_000,
        accept: "application/json",
        signal: input.signal,
      });
      let parsed: unknown;
      try {
        parsed = JSON.parse(
          new TextDecoder("utf-8", { fatal: true }).decode(bytes),
        );
      } catch {
        throw new AppError(
          "MARKETPLACE_INVALID",
          "Invalid marketplace index JSON",
          502,
        );
      }
      const catalog = validateRegistryCatalog(parsed);
      const completedAt = Date.now();
      this.cached = {
        catalog,
        fetchedAt: completedAt,
        expiresAt: completedAt + (this.options.ttlMs ?? CATALOG_TTL_MS),
      };
      return catalog;
    })();
    this.inflight = load;
    try {
      return structuredClone(await load);
    } finally {
      if (this.inflight === load) this.inflight = null;
    }
  }

  private async findEntry<T extends "plugin" | "theme">(
    type: T,
    id: string,
    version: string,
    signal?: AbortSignal,
  ): Promise<Extract<RegistryPackage, { type: T }>> {
    if (
      !isValidPackageId(id, { allowBuiltin: false }) ||
      !isValidVersion(version)
    ) {
      throw new AppError("INVALID_INPUT", "Invalid package identifier");
    }
    const current = await this.catalog({ signal });
    const match = current.packages.find(
      (item): item is Extract<RegistryPackage, { type: T }> =>
        item.type === type && item.id === id && item.version === version,
    );
    if (!match) {
      throw new AppError(
        "NOT_FOUND",
        "Package version not found in marketplace",
        404,
      );
    }
    return match;
  }

  private async downloadVerifiedArchive(
    entry: RegistryPackage,
    maxLimit: number,
    signal?: AbortSignal,
  ): Promise<Uint8Array> {
    const bytes = await this.fetcher(entry.downloadUrl, {
      maxBytes: Math.min(maxLimit, entry.size),
      timeoutMs: 120_000,
      accept: "application/octet-stream, application/zip, */*",
      signal,
    });
    const actualSha = createHash("sha256").update(bytes).digest("hex");
    if (actualSha !== entry.sha256) {
      throw new AppError(
        "PACKAGE_CHECKSUM_MISMATCH",
        "Downloaded package checksum does not match marketplace index",
        502,
      );
    }
    return bytes;
  }

  async stagePlugin(
    id: string,
    version: string,
    signal?: AbortSignal,
  ): Promise<PackageInspection<PluginManifest>> {
    const entry = await this.findEntry("plugin", id, version, signal);
    if (
      (await this.packages.list()).some(
        (p) => p.id === entry.id && p.version === entry.version,
      )
    ) {
      throw new Conflict("该插件版本已安装，不支持覆盖或升级");
    }
    const bytes = await this.downloadVerifiedArchive(
      entry,
      PLUGIN_PACKAGE_LIMIT,
      signal,
    );
    const inspection = await this.packages.inspect(bytes);
    if (
      inspection.manifest.id !== entry.id ||
      inspection.manifest.version !== entry.version
    ) {
      await this.packages.cancel(inspection.ticket);
      throw new AppError(
        "PLUGIN_PACKAGE_INVALID",
        "Package manifest does not match marketplace entry",
        400,
      );
    }
    return inspection;
  }

  async stageTheme(
    id: string,
    version: string,
    signal?: AbortSignal,
  ): Promise<PackageInspection<ThemeManifest>> {
    const entry = await this.findEntry("theme", id, version, signal);
    if (
      this.themes
        .list()
        .some(
          (t) =>
            t.manifest.id === entry.id && t.manifest.version === entry.version,
        )
    ) {
      throw new Conflict("Package version is already installed");
    }
    const bytes = await this.downloadVerifiedArchive(
      entry,
      THEME_PACKAGE_LIMIT,
      signal,
    );
    const inspection = await this.themes.inspect(bytes);
    if (
      inspection.manifest.id !== entry.id ||
      inspection.manifest.version !== entry.version
    ) {
      await this.themes.cancel(inspection.ticket);
      throw new AppError(
        "THEME_PACKAGE_INVALID",
        "Theme manifest does not match marketplace entry",
        400,
      );
    }
    return inspection;
  }
}
