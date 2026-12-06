import { AppError } from "../core/errors";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { DeliverySettings } from "../../shared/api";
import type { Config } from "@picloom/package-rules";

export interface ThemeState {
  configs: Record<string, Config>;
  active: string | null;
  enabled: string[];
}

export interface SiteSnapshot {
  format: 1;
  delivery?: DeliverySettings;
  themes: ThemeState;
}

/** Single atomic publication point for site delivery settings and theme state. */
export class SiteSettings {
  private value: SiteSnapshot = {
    format: 1,
    themes: { configs: {}, active: null, enabled: [] },
  };
  private loaded = false;
  private pending: Promise<unknown> = Promise.resolve();
  readonly validators: Array<(next: SiteSnapshot) => void> = [];
  readonly listeners: Array<(next: SiteSnapshot) => void> = [];

  constructor(readonly root: string) {}

  get(): SiteSnapshot {
    return structuredClone(this.value);
  }

  async load() {
    if (this.loaded) return;
    const read = async (name: string) => {
      try {
        return JSON.parse(await readFile(join(this.root, name), "utf8"));
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "ENOENT") return undefined;
        throw e;
      }
    };
    const saved = await read("site-settings.json");
    if (saved !== undefined) {
      const legacyActive =
        saved?.themes?.active !== null &&
        typeof saved?.themes?.active === "object" &&
        !Array.isArray(saved.themes.active) &&
        typeof saved.themes.active.id === "string" &&
        saved.themes.active.id.length > 0 &&
        typeof saved.themes.active.version === "string" &&
        saved.themes.active.version.length > 0 &&
        saved.themes.active.config &&
        typeof saved.themes.active.config === "object" &&
        !Array.isArray(saved.themes.active.config);
      const stringActive =
        typeof saved?.themes?.active === "string" &&
        saved.themes.active.length > 0;
      const validEnabled =
        saved?.themes?.enabled === undefined ||
        (Array.isArray(saved.themes.enabled) &&
          saved.themes.enabled.every(
            (v: unknown) => typeof v === "string" && v.length > 0,
          ));
      if (
        !saved ||
        saved.format !== 1 ||
        !saved.delivery ||
        typeof saved.delivery !== "object" ||
        Array.isArray(saved.delivery) ||
        !saved.themes ||
        !saved.themes.configs ||
        typeof saved.themes.configs !== "object" ||
        Array.isArray(saved.themes.configs) ||
        !validEnabled ||
        (saved.themes.active !== null && !stringActive && !legacyActive)
      )
        throw new AppError("INVALID_INPUT", "Invalid site settings snapshot");
      const configs: Record<string, Config> = { ...saved.themes.configs };
      const enabledSet = new Set<string>(saved.themes.enabled ?? []);
      let active: string | null = null;
      if (stringActive) {
        active =
          saved.themes.active === "builtin.default@1.0.0"
            ? null
            : saved.themes.active;
        if (active) enabledSet.add(active);
      } else if (legacyActive) {
        const key = `${saved.themes.active.id}@${saved.themes.active.version}`;
        configs[key] = saved.themes.active.config;
        active = key === "builtin.default@1.0.0" ? null : key;
        if (active) enabledSet.add(active);
      }
      enabledSet.delete("builtin.default@1.0.0");
      this.value = {
        format: 1,
        delivery: saved.delivery,
        themes: {
          configs,
          active,
          enabled: [...enabledSet],
        },
      };
    }
    this.loaded = true;
  }

  private async persist(value: SiteSnapshot) {
    await mkdir(this.root, { recursive: true });
    const path = join(this.root, "site-settings.json");
    try {
      await writeFile(path + ".tmp", JSON.stringify(value), { mode: 0o600 });
      await rename(path + ".tmp", path);
    } finally {
      await rm(path + ".tmp", { force: true });
    }
  }

  update(change: (next: SiteSnapshot) => void) {
    const operation = this.pending.then(async () => {
      const next = this.get();
      change(next);
      for (const validate of this.validators) validate(next);
      await this.persist(next);
      this.value = next;
      for (const notify of this.listeners) notify(this.get());
      return this.get();
    });
    this.pending = operation.catch(() => {});
    return operation;
  }

  async close() {
    await this.pending;
  }
}
