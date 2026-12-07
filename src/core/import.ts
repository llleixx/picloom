import { stable } from "./stable-json";
import type { Organization } from "./organization";
import { isDeepStrictEqual } from "node:util";
import type { Persistence } from "../persistence/port";
import { entity } from "../persistence/port";
import type { PluginManager } from "../plugins/manager";
import type { Context, Locator } from "../plugins/api";
import { AppError } from "./errors";
import { logicalKey, prefix, publicPath, publicPathKey } from "../infra/files";
import {
  imageMimeFromKey,
  importMimeTypes,
  type ImportResult,
} from "../../shared/import";

export class Imports {
  constructor(
    private db: Persistence,
    private plugins: PluginManager,
    private organization: Organization,
  ) {}
  async page(
    sourceId: string,
    input: Record<string, unknown>,
    ownerId: string,
    ctx: Context,
  ): Promise<ImportResult> {
    if (
      typeof input.publicPrefix !== "string" ||
      (input.stripDirectories !== undefined &&
        (!Number.isSafeInteger(input.stripDirectories) ||
          (input.stripDirectories as number) < 0)) ||
      (input.scope !== undefined &&
        (typeof input.scope !== "string" || input.scope.length > 2048)) ||
      (input.cursor !== undefined &&
        (typeof input.cursor !== "string" || input.cursor.length > 32768)) ||
      !Array.isArray(input.mimeTypes) ||
      !input.mimeTypes.length ||
      input.mimeTypes.some(
        (m) => !(importMimeTypes as readonly unknown[]).includes(m),
      )
    )
      throw new AppError("INVALID_INPUT", "Invalid import options");
    if (input.scope) logicalKey((input.scope as string).replace(/\/$/, ""));
    const selection = await this.organization.resolve(
      ownerId,
      input.organization,
    );
    const organization = {
      tagIds: selection.tags.map((x) => x.id),
      collectionIds: selection.collections.map((x) => x.id),
    };
    const publicPrefix = prefix(input.publicPrefix);
    const stripDirectories =
      (input.stripDirectories as number | undefined) ?? 0;
    const lease = this.plugins.acquire(sourceId, "storage");
    try {
      if (!this.plugins.canImport(lease.record, lease.runtime))
        throw new AppError(
          "IMPORT_UNSUPPORTED",
          "This storage source cannot enumerate files",
        );
      const page = await lease.runtime.listFiles(
        {
          scope: input.scope as string | undefined,
          cursor: input.cursor as string | undefined,
          limit: 200,
        },
        ctx,
      );
      if (
        !page ||
        !Array.isArray(page.items) ||
        page.items.length > 1000 ||
        (page.nextCursor !== null &&
          (typeof page.nextCursor !== "string" ||
            !page.nextCursor ||
            page.nextCursor.length > 32768 ||
            page.nextCursor === input.cursor))
      )
        throw new AppError("PLUGIN_RESULT", "Invalid enumeration result", 502);
      ctx.signal.throwIfAborted();
      return await this.db.transaction(async (r) => {
        const result: ImportResult = {
          scanned: page.items.length,
          imported: 0,
          skipped: 0,
          existing: 0,
          unsupported: 0,
          conflicts: 0,
          failed: 0,
          issues: [],
          nextCursor: page.nextCursor,
        };
        const issue = (key: string, code: string) => {
          result.issues.push({ logicalKey: key, code });
        };
        let locators: Map<string, Locator[]> | undefined;
        const remember = (locator: Locator) => {
          const key = stable(locator);
          const bucket = locators!.get(key);
          if (bucket) bucket.push(locator);
          else locators!.set(key, [locator]);
        };
        const registered = async (storageKey: string, locator: Locator) => {
          if (locator === null)
            return r.objectKeyRegistered(sourceId, storageKey);
          if (!locators) {
            locators = new Map();
            for (const value of await r.registeredLocators(sourceId))
              remember(value);
          }
          // The key narrows candidates; keep the existing exact equality semantics.
          return (
            locators
              .get(stable(locator))
              ?.some((value) => isDeepStrictEqual(value, locator)) ?? false
          );
        };
        for (const item of page.items) {
          let key: string;
          let storageKey: string;
          let locator: Locator;
          try {
            if (!item || typeof item.storageKey !== "string") throw 0;
            storageKey = logicalKey(item.storageKey);
            key = storageKey;
            locator = item.locator ?? null;
            if (
              (item.byteSize !== undefined &&
                (!Number.isSafeInteger(item.byteSize) || item.byteSize < 0)) ||
              (item.mimeType !== undefined &&
                (typeof item.mimeType !== "string" ||
                  !/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(item.mimeType))) ||
              (locator !== null &&
                typeof locator !== "string" &&
                (typeof locator !== "object" || Array.isArray(locator)))
            )
              throw 0;
          } catch {
            result.failed++;
            issue(
              typeof item?.storageKey === "string"
                ? item.storageKey.slice(0, 2048)
                : "",
              "INVALID_ENTRY",
            );
            continue;
          }
          const mime = item.mimeType ?? imageMimeFromKey(key);
          if (!(input.mimeTypes as string[]).includes(mime ?? "")) {
            result.skipped++;
            result.unsupported++;
            issue(storageKey, "UNSUPPORTED_TYPE");
            continue;
          }
          const parts = storageKey.split("/");
          if (stripDirectories >= parts.length) {
            result.failed++;
            issue(storageKey, "PATH_TOO_SHALLOW");
            continue;
          }
          key = parts.slice(stripDirectories).join("/");
          const existing = await r.fileByPath(
            publicPathKey(publicPath(publicPrefix, key)),
          );
          if (existing) {
            const same =
              existing.status === "ready" &&
              existing.storage_key === storageKey &&
              (await r.replicas(existing.id)).some(
                (rep) =>
                  rep.storage_instance_id === sourceId &&
                  rep.status === "ready" &&
                  isDeepStrictEqual(rep.locator_json, locator),
              );
            if (same) {
              result.skipped++;
              result.existing++;
            } else {
              result.conflicts++;
              issue(key, "PATH_CONFLICT");
            }
            continue;
          }
          if (await registered(storageKey, locator)) {
            result.skipped++;
            result.existing++;
            continue;
          }
          const file = {
            ...entity(),
            guest_ip: null,
            owner_id: ownerId,
            origin_kind: "import" as const,
            origin_user_id: ownerId,
            upload_profile_id: null,
            storage_group_id: null,
            public_prefix: publicPrefix,
            logical_key: key,
            storage_key: storageKey,
            mime_type: item.mimeType ?? null,
            byte_size: item.byteSize ?? null,
            width: null,
            height: null,
            status: "ready" as const,
            temp_path: null,
            last_error: null,
            processing_results_json: null,
          };
          if (!(await r.insertFileIfPathFree(file))) {
            result.conflicts++;
            issue(key, "PATH_CONFLICT");
            continue;
          }
          await this.organization.write(r, file.id, ownerId, organization, {
            ignoreMissing: true,
          });
          await r.insertReplica({
            ...entity(),
            file_id: file.id,
            storage_instance_id: sourceId,

            status: "ready",
            locator_json: locator,
          });
          if (locator !== null) {
            // Match the persisted JSON representation for subsequent items in this page.
            remember(JSON.parse(JSON.stringify(locator)));
          }
          result.imported++;
        }
        return result;
      });
    } finally {
      await lease.release();
    }
  }
}
