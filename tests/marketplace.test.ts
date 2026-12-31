import { createHash } from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";
import { bootstrap, initializeDevelopment } from "../src/bootstrap";
import { DEFAULT_REGISTRY_URL, settings } from "../src/config";
import { handler } from "../src/http/app";
import type { PublicHttpsFetcher } from "../src/infra/remote-image";
import { demoCode, demoManifest, demoPackage, zip } from "./package-fixtures";
import { themePackage } from "./theme-fixtures";

const sha256 = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");

describe("extension marketplace", () => {
  test("validates REGISTRY_URL setting rules", () => {
    const key = "ab".repeat(32);
    expect(settings({ encryptionKey: key }).registryUrl).toBe(
      DEFAULT_REGISTRY_URL,
    );
    expect(() =>
      settings({
        encryptionKey: key,
        registryUrl: "http://example.com/registry.json",
      }),
    ).toThrow(/https:\/\//);
    expect(() =>
      settings({
        encryptionKey: key,
        registryUrl: "https://user:secret@example.com/registry.json",
      }),
    ).toThrow(/credentials/);
  });

  test("enforces Owner authorization, filters invalid catalog items, verifies SHA-256 and reuses two-phase staging", async () => {
    const root = await mkdtemp(join(tmpdir(), "picloom-market-"));
    const pluginBytes = new Uint8Array(demoPackage());
    const pluginHash = sha256(pluginBytes);

    const themeBytes = new Uint8Array(themePackage("1.2.0"));
    const themeHash = sha256(themeBytes);

    // Archive whose internal manifest version (9.9.9) mismatches its registry entry (1.0.0)
    const mismatchedManifest = {
      ...demoManifest,
      id: "acme.mismatch",
      version: "9.9.9",
    };
    const mismatchedBytes = new Uint8Array(
      zip({
        "plugin.json": JSON.stringify(mismatchedManifest),
        "index.js": demoCode,
      }),
    );
    const mismatchedHash = sha256(mismatchedBytes);

    let catalogFetches = 0;
    let pluginDownloads = 0;
    let corruptPluginDownload = false;

    const registryUrl = "https://registry.example.test/registry.json";
    const fetcher: PublicHttpsFetcher = async (url) => {
      if (url === registryUrl) {
        catalogFetches++;
        return new TextEncoder().encode(
          JSON.stringify({
            format: 1,
            generatedAt: "2026-12-08T00:00:00.000Z",
            packages: [
              {
                type: "plugin",
                id: "example.date",
                version: "1.0.0",
                apiVersion: 1,
                publisher: "official",
                author: "Picloom",
                repo: "llleixx/picloom-extensions",
                downloadUrl:
                  "https://downloads.example.test/example.date-1.0.0.zip",
                sha256: pluginHash,
                size: pluginBytes.byteLength,
                defaultLocale: "en-US",
                messages: {
                  "en-US": { "package.name": "Example path plugin" },
                },
                kind: "path",
              },
              {
                type: "theme",
                id: "example.theme",
                version: "1.2.0",
                apiVersion: 1,
                publisher: "community",
                author: "Acme",
                repo: "acme/example-theme",
                downloadUrl:
                  "https://downloads.example.test/example.theme-1.2.0.zip",
                sha256: themeHash,
                size: themeBytes.byteLength,
                defaultLocale: "en-US",
                messages: {
                  "en-US": { "package.name": "Example Theme" },
                },
                pages: ["home", "login"],
                previewUrl:
                  "https://registry.example.test/previews/example.theme-1.2.0.webp",
              },
              {
                type: "plugin",
                id: "acme.mismatch",
                version: "1.0.0",
                apiVersion: 1,
                publisher: "community",
                repo: "acme/mismatch",
                downloadUrl:
                  "https://downloads.example.test/acme.mismatch-1.0.0.zip",
                sha256: mismatchedHash,
                size: mismatchedBytes.byteLength,
                defaultLocale: "en-US",
                messages: { "en-US": { "package.name": "Mismatch" } },
                kind: "path",
              },
              // Invalid entries that must be filtered out:
              {
                type: "plugin",
                id: "picloom.spoofed",
                version: "1.0.0",
                apiVersion: 1,
                publisher: "community",
                repo: "evil/spoof",
                downloadUrl: "https://downloads.example.test/spoof.zip",
                sha256: pluginHash,
                size: 100,
                defaultLocale: "en-US",
                messages: { "en-US": { "package.name": "Spoof" } },
                kind: "path",
              },
              {
                type: "theme",
                id: "acme.insecure-preview",
                version: "1.0.0",
                apiVersion: 1,
                publisher: "community",
                repo: "acme/insecure",
                downloadUrl: "https://downloads.example.test/t.zip",
                sha256: themeHash,
                size: 100,
                defaultLocale: "en-US",
                messages: { "en-US": { "package.name": "Insecure" } },
                pages: ["home"],
                previewUrl: "http://insecure.example.test/preview.webp",
              },
            ],
          }),
        );
      }
      if (url === "https://downloads.example.test/example.date-1.0.0.zip") {
        pluginDownloads++;
        if (corruptPluginDownload) {
          const tampered = pluginBytes.slice();
          tampered[0] = tampered[0]! ^ 0xff;
          return tampered;
        }
        return pluginBytes;
      }
      if (url === "https://downloads.example.test/example.theme-1.2.0.zip") {
        return themeBytes;
      }
      if (url === "https://downloads.example.test/acme.mismatch-1.0.0.zip") {
        return mismatchedBytes;
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const app = await bootstrap(
      {
        root,
        databaseUrl: "",
        encryptionKey: "ab".repeat(32),
        origin: "http://localhost",
        secureCookie: false,
        registryUrl,
      },
      {},
      { marketplaceFetcher: fetcher, marketplaceMinRefreshMs: 0 },
    );

    try {
      await app.auth.initialize("owner", "owner-password-123");
      await initializeDevelopment(app);
      const handle = handler(app);

      const sessionClient = async (username: string, password: string) => {
        const loginRes = await handle(
          new Request("http://localhost/api/auth/login", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ username, password }),
          }),
        );
        expect(loginRes.status).toBe(200);
        const cookie = loginRes.headers.get("set-cookie")!.split(";")[0]!;
        const sessionRes = await handle(
          new Request("http://localhost/api/auth/session", {
            headers: { cookie },
          }),
        );
        const { csrfToken } = await sessionRes.json();
        return (path: string, method = "GET", body?: unknown) => {
          const headers = new Headers({ cookie, "x-csrf-token": csrfToken });
          if (body !== undefined) {
            headers.set("content-type", "application/json");
          }
          return handle(
            new Request("http://localhost" + path, {
              method,
              headers,
              body: body !== undefined ? JSON.stringify(body) : undefined,
            }),
          );
        };
      };

      const ownerReq = await sessionClient("owner", "owner-password-123");
      await ownerReq("/api/users", "POST", {
        username: "site-admin",
        password: "admin-password-123",
        role: "admin",
        status: "active",
        profileIds: [],
        maxUploadBytes: null,
        dailyUploadLimit: null,
      });
      const adminReq = await sessionClient("site-admin", "admin-password-123");

      // Anonymous and non-Owner site admins are denied
      expect(
        (await handle(new Request("http://localhost/api/marketplace"))).status,
      ).toBe(401);
      expect((await adminReq("/api/marketplace")).status).toBe(403);
      expect(
        (
          await adminReq("/api/plugins/inspect-market", "POST", {
            id: "example.date",
            version: "1.0.0",
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await adminReq("/api/themes/inspect-market", "POST", {
            id: "example.theme",
            version: "1.2.0",
          })
        ).status,
      ).toBe(403);

      // Owner fetches filtered catalog, hits cache, and forces refresh
      const catRes1 = await ownerReq("/api/marketplace");
      expect(catRes1.status).toBe(200);
      const cat1 = await catRes1.json();
      expect(cat1.packages.map((p: { id: string }) => p.id)).toEqual([
        "example.date",
        "example.theme",
        "acme.mismatch",
      ]);
      expect(catalogFetches).toBe(1);

      await ownerReq("/api/marketplace");
      expect(catalogFetches).toBe(1);

      await ownerReq("/api/marketplace?refresh=1");
      expect(catalogFetches).toBe(2);

      // Checksum mismatch is rejected without leaving staged directories
      corruptPluginDownload = true;
      const badSum = await ownerReq("/api/plugins/inspect-market", "POST", {
        id: "example.date",
        version: "1.0.0",
      });
      expect(badSum.status).toBe(502);
      expect((await badSum.json()).error.code).toBe(
        "PACKAGE_CHECKSUM_MISMATCH",
      );
      corruptPluginDownload = false;

      // Manifest mismatch inside archive is rejected and staging cleaned up
      const mismatchRes = await ownerReq(
        "/api/plugins/inspect-market",
        "POST",
        {
          id: "acme.mismatch",
          version: "1.0.0",
        },
      );
      expect(mismatchRes.status).toBe(400);
      expect((await mismatchRes.json()).error.code).toBe(
        "PLUGIN_PACKAGE_INVALID",
      );
      const pluginEntriesAfterReject = await readdir(join(root, "plugins"));
      expect(
        pluginEntriesAfterReject.filter((n) => n.startsWith(".staging-")),
      ).toEqual([]);

      // Valid plugin market staging -> requires trust confirmation -> installs cleanly
      const stagedPluginRes = await ownerReq(
        "/api/plugins/inspect-market",
        "POST",
        {
          id: "example.date",
          version: "1.0.0",
        },
      );
      expect(stagedPluginRes.status).toBe(200);
      const stagedPlugin = await stagedPluginRes.json();
      expect(stagedPlugin.manifest.id).toBe("example.date");

      const unconfirmed = await ownerReq("/api/plugins/install", "POST", {
        ticket: stagedPlugin.ticket,
        confirmTrusted: false,
      });
      expect(unconfirmed.status).toBe(400);

      const installedPlugin = await ownerReq("/api/plugins/install", "POST", {
        ticket: stagedPlugin.ticket,
        confirmTrusted: true,
      });
      expect(installedPlugin.status).toBe(201);
      expect((await installedPlugin.json()).status).toBe("loaded");

      // Re-staging an already installed version fails fast with 409 without downloading again
      const downloadsBeforeDuplicate = pluginDownloads;
      const dupPlugin = await ownerReq("/api/plugins/inspect-market", "POST", {
        id: "example.date",
        version: "1.0.0",
      });
      expect(dupPlugin.status).toBe(409);
      expect(pluginDownloads).toBe(downloadsBeforeDuplicate);

      // Valid theme market staging -> installs cleanly
      const stagedThemeRes = await ownerReq(
        "/api/themes/inspect-market",
        "POST",
        {
          id: "example.theme",
          version: "1.2.0",
        },
      );
      expect(stagedThemeRes.status).toBe(200);
      const stagedTheme = await stagedThemeRes.json();
      expect(stagedTheme.manifest.version).toBe("1.2.0");

      const installedTheme = await ownerReq("/api/themes/install", "POST", {
        ticket: stagedTheme.ticket,
        confirmTrusted: true,
      });
      expect(installedTheme.status).toBe(201);
      const themesList = await (await ownerReq("/api/themes")).json();
      expect(
        themesList.some(
          (t: { manifest: { id: string; version: string } }) =>
            t.manifest.id === "example.theme" && t.manifest.version === "1.2.0",
        ),
      ).toBe(true);

      // Exercise the same marketplace flow with only the corresponding module.
      for (const [kind, id, version] of [
        ["plugins", "example.date", "1.0.0"],
        ["themes", "example.theme", "1.2.0"],
      ] as const) {
        const issued = await ownerReq("/api/tokens", "POST", {
          name: kind,
          scopes: ["site:" + kind],
          expiresAt: null,
        });
        expect(issued.status).toBe(201);
        const { token } = await issued.json();
        const request = (path: string, method = "GET", body?: unknown) =>
          handle(
            new Request("http://localhost/api/" + path, {
              method,
              headers: {
                authorization: "Bearer " + token,
                "content-type": "application/json",
              },
              body: JSON.stringify(body),
            }),
          );
        expect((await request("marketplace")).status).toBe(200);
        const other = kind === "plugins" ? "themes" : "plugins";
        expect(
          (await request(other + "/inspect-market", "POST", { id, version }))
            .status,
        ).toBe(403);
        const removed = await request(
          `${kind}/${id}/versions/${version}`,
          "DELETE",
        );
        expect(removed.status).toBe(200);
        const stage = await request(kind + "/inspect-market", "POST", {
          id,
          version,
        });
        expect(stage.status).toBe(200);
        const installed = await request(kind + "/install", "POST", {
          ticket: (await stage.json()).ticket,
          confirmTrusted: true,
        });
        expect(installed.status).toBe(201);
        expect((await installed.json()).status).toBe("loaded");
      }
    } finally {
      await app.close();
      await rm(root, { recursive: true, force: true });
    }
  });
});
