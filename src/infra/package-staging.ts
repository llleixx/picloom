import { mkdir, readdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { assetPath } from "@picloom/package-rules";
import { AppError, Conflict, requireValue } from "../core/errors";
import {
  archiveFiles as readZip,
  PACKAGE_LIMIT,
  PLUGIN_PACKAGE_LIMIT,
  PLUGIN_EXPANDED_LIMIT,
  THEME_PACKAGE_LIMIT,
  THEME_EXPANDED_LIMIT,
  crc32,
} from "./archive";
import type { PackageInspection } from "../../shared/config";

export {
  PACKAGE_LIMIT,
  PLUGIN_PACKAGE_LIMIT,
  PLUGIN_EXPANDED_LIMIT,
  THEME_PACKAGE_LIMIT,
  THEME_EXPANDED_LIMIT,
  crc32,
};

export function extractPackageArchive(
  bytes: Uint8Array,
  invalidCode = "PACKAGE_INVALID",
  limits: { maxZipBytes?: number; maxExpandedBytes?: number } = {},
): Map<string, Uint8Array> {
  const maxZipMiB = Math.round(
    (limits.maxZipBytes ?? PLUGIN_PACKAGE_LIMIT) / 1024 ** 2,
  );
  const maxExpandedMiB = Math.round(
    (limits.maxExpandedBytes ?? PLUGIN_EXPANDED_LIMIT) / 1024 ** 2,
  );
  let files: Map<string, Uint8Array>;
  try {
    files = readZip(bytes, limits);
  } catch {
    throw new AppError(
      invalidCode,
      `Invalid package ZIP (maximum ${maxZipMiB} MiB compressed, ${maxExpandedMiB} MiB expanded, 512 entries)`,
    );
  }
  for (const path of files.keys()) {
    if (!assetPath(path)) {
      throw new AppError(invalidCode, `Invalid package entry path: ${path}`);
    }
  }
  return files;
}

export class PackageStageManager<M extends { id: string; version: string }> {
  private staged = new Map<
    string,
    { directory: string; manifest: M; expires: number }
  >();
  private lastCleanup = Date.now();
  readonly root: string;

  constructor(
    root: string,
    private codes: {
      stageLimit: string;
      confirmationRequired: string;
      stageExpired: string;
      invalid: string;
    },
  ) {
    this.root = resolve(root);
  }

  key(item: Pick<M, "id" | "version">): string {
    return `${item.id}@${item.version}`;
  }

  async removeDirectory(path: string): Promise<void> {
    const target = resolve(path);
    if (!target.startsWith(this.root + sep)) {
      throw new Error("Invalid package directory");
    }
    await rm(target, { recursive: true, force: true });
  }

  async cleanTransientDirectories(): Promise<void> {
    await mkdir(this.root, { recursive: true });
    for (const entry of await readdir(this.root, { withFileTypes: true })) {
      if (
        entry.name.startsWith(".staging-") ||
        entry.name.startsWith(".removed-")
      ) {
        await this.removeDirectory(join(this.root, entry.name));
      }
    }
  }

  async removeExpired(): Promise<void> {
    const now = Date.now();
    for (const [ticket, item] of this.staged) {
      if (item.expires > now) continue;
      try {
        await this.removeDirectory(item.directory);
        this.staged.delete(ticket);
      } catch {
        console.error(
          JSON.stringify({ event: "package_stage_cleanup_failed", ticket }),
        );
      }
    }
  }

  async periodicCleanup(
    exclusive: <T>(fn: () => Promise<T>) => Promise<T>,
  ): Promise<void> {
    const now = Date.now();
    if (now - this.lastCleanup < 60 * 60_000) return;
    this.lastCleanup = now;
    await exclusive(() => this.removeExpired());
  }

  async stage(
    files: Map<string, Uint8Array>,
    manifest: M,
  ): Promise<PackageInspection<M>> {
    await this.removeExpired();
    if (this.staged.size >= 8) {
      throw new AppError(
        this.codes.stageLimit,
        "Too many staged packages; cancel or retry shortly",
        409,
      );
    }
    const ticket = crypto.randomUUID();
    const directory = join(this.root, ".staging-" + ticket);
    try {
      await mkdir(directory, { recursive: true });
      for (const [name, data] of files) {
        const path = join(directory, name);
        await mkdir(dirname(path), { recursive: true });
        await writeFile(path, data, { flag: "wx" });
      }
    } catch {
      await this.removeDirectory(directory);
      throw new AppError(this.codes.invalid, "Could not unpack archive");
    }
    this.staged.set(ticket, {
      directory,
      manifest,
      expires: Date.now() + 15 * 60_000,
    });
    return {
      ticket,
      manifest,
      fileCount: files.size,
      expandedBytes: [...files.values()].reduce(
        (sum, b) => sum + b.byteLength,
        0,
      ),
    };
  }

  async cancel(ticket: string): Promise<void> {
    const item = this.staged.get(ticket);
    if (item) {
      await this.removeDirectory(item.directory);
      this.staged.delete(ticket);
    }
  }

  async commit(
    ticket: string,
    confirmed: boolean,
    isInstalled: (key: string) => boolean | Promise<boolean>,
  ): Promise<{
    key: string;
    manifest: M;
    directory: string;
    rollback: () => Promise<void>;
  }> {
    if (confirmed !== true) {
      throw new AppError(
        this.codes.confirmationRequired,
        "Confirm trust before installing this package",
      );
    }
    const item = requireValue(
      this.staged.get(ticket),
      "Staged package not found or expired",
    );
    if (item.expires < Date.now()) {
      await this.removeDirectory(item.directory);
      this.staged.delete(ticket);
      throw new AppError(
        this.codes.stageExpired,
        "Staged package expired; upload it again",
      );
    }
    const key = this.key(item.manifest);
    if (await isInstalled(key)) {
      throw new Conflict("Package version is already installed");
    }
    const directory = join(this.root, key);
    await rename(item.directory, directory);
    this.staged.delete(ticket);
    const rollback = async () => {
      if (item.expires >= Date.now()) {
        try {
          await rename(directory, item.directory);
          this.staged.set(ticket, item);
          return;
        } catch {
          // Fall back to cleanup if restoring staged directory fails.
        }
      }
      await this.removeDirectory(directory);
    };
    return { key, manifest: item.manifest, directory, rollback };
  }

  async close(): Promise<void> {
    for (const [ticket, item] of this.staged) {
      await this.removeDirectory(item.directory).catch(() => {});
      this.staged.delete(ticket);
    }
  }
}
