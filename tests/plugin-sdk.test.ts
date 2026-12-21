import { test, expect } from "bun:test";
import { mkdir, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { assertLocalDirectory } from "@picloom/package-rules/validate";
import { definePlugin, PluginError, isPluginError } from "@picloom/plugin-sdk";
import { createMemoryFile } from "@picloom/plugin-sdk/testing";
import { fixture } from "./helpers";
import { externalBuiltin, bundledPackage } from "./package-fixtures";
import { localStorage } from "../src/builtins/storage/local/index";

async function install(f: Awaited<ReturnType<typeof fixture>>, bytes: Buffer) {
  const form = new FormData();
  form.set("file", new File([new Uint8Array(bytes)], "plugin.zip"));
  const inspected = await f.request("/api/plugins/inspect", "POST", form);
  expect(inspected.status).toBe(200);
  const installed = await f.request("/api/plugins/install", "POST", {
    ticket: (await inspected.json()).ticket,
    confirmTrusted: true,
  });
  expect(installed.status).toBe(201);
  expect((await installed.json()).source).toBe("external");
}

test("bundled local and Sharp plugins install and run without application imports", async () => {
  const f = await fixture();
  try {
    await install(
      f,
      await externalBuiltin(
        "local",
        "localStorage",
        "external.local",
        "storage",
      ),
    );
    await install(
      f,
      await externalBuiltin(
        "sharp",
        "sharpProcessor",
        "external.sharp",
        "processor",
      ),
    );
    const local = await f.app.plugins.save({
      pluginId: "external.local",
      version: "1.0.0",
      name: "External local",
      config: { root: join(f.root, "external") },
    });
    const profile = (await f.app.db.read((r) => r.profile(f.profileId)))!;
    await f.app.db.transaction((r) =>
      r.replaceMembers(profile.storage_group_id, [
        { instanceId: local.id, weight: 1 },
      ]),
    );
    const access = (await f.app.configuration.pipelines()).find(
      (p) => p.kind === "access",
    )!;
    await f.app.configuration.savePipeline(
      {
        ...access,
        expectedVersion: access.configVersion,
        steps: [
          {
            pluginId: "external.sharp",
            version: "1.0.0",
            config: {},
            enabledParams: ["w"],
            onNotApplicable: "abort",
          },
        ],
      },
      access.id,
    );
    const uploaded = await f.upload();
    expect(uploaded.status).toBe(201);
    const file = await uploaded.json();
    const path = new URL(file.url).pathname;
    const original = await f.request(path);
    expect(Buffer.from(await original.arrayBuffer())).toEqual(
      Buffer.from(f.png),
    );
    const processed = await f.request(path + "?w=12");
    expect(processed.status).toBe(200);
    expect(
      (await sharp(Buffer.from(await processed.arrayBuffer())).metadata())
        .width,
    ).toBe(12);
    let status = await (await f.request("/api/system/status")).json();
    for (let i = 0; i < 100 && status.local.calculating; i++) {
      await Bun.sleep(10);
      status = await (await f.request("/api/system/status")).json();
    }
    expect(status.local.originals).toBeGreaterThanOrEqual(f.png.length);
    await f.restart();
    expect(f.app.plugins.isReady(local.id)).toBe(true);
    const read = await f.request(path);
    expect(read.status).toBe(200);
    await read.arrayBuffer();
    const lease = f.app.plugins.acquire(local.id, "storage");
    try {
      const ctx = {
        requestId: "external",
        signal: AbortSignal.timeout(5000),
        log() {},
      };
      const key = "standalone.png";
      const written = await lease.runtime.write(
        {
          operationId: "external-write",
          fileId: crypto.randomUUID(),
          storageKey: key,
          file: createMemoryFile(f.png, {
            mimeType: "image/png",
            byteSize: f.png.length,
            width: 40,
            height: 20,
          }),
        },
        ctx,
      );
      await lease.runtime.delete(
        {
          operationId: "external-delete",
          storageKey: key,
          locator: written.locator ?? null,
        },
        ctx,
      );
      expect(await Bun.file(join(f.root, "external", key)).exists()).toBe(
        false,
      );
    } finally {
      await lease.release();
    }
  } finally {
    await f.close();
  }
});

test("an independently bundled SDK error preserves failure code, retryability and instanceof", async () => {
  const f = await fixture();
  try {
    const sdk = fileURLToPath(import.meta.resolve("@picloom/plugin-sdk"));
    await install(
      f,
      await bundledPackage(
        "external.errors",
        "path",
        `import { definePlugin, PluginError } from ${JSON.stringify(sdk)}; export default definePlugin({ id: "external.errors", version: "1.0.0", kind: "path", defaultLocale: "en-US", messages: { "en-US": { "package.name": "external.errors" } }, configSchemaVersion: 1, async createInstance() { return { async generate() { throw new PluginError("INVALID_INPUT", "External failure", { retryable: false }); } }; } });`,
      ),
    );
    const instance = await f.app.plugins.save({
      pluginId: "external.errors",
      version: "1.0.0",
      name: "Error",
      config: {},
    });
    const lease = f.app.plugins.acquire(instance.id, "path");
    try {
      let caught: unknown;
      try {
        await lease.runtime.generate(
          {
            record: {
              id: "x",
              createdAt: 0,
              origin: { kind: "upload" as const, userId: null },
              ownerId: null,
              organization: { tags: [], collections: [] },
            },
            metadata: {
              mimeType: null,
              byteSize: null,
              width: null,
              height: null,
            },
          },
          { requestId: "test", signal: AbortSignal.timeout(5000), log() {} },
        );
      } catch (e) {
        caught = e;
      }
      expect(caught instanceof PluginError).toBe(true);
      expect(isPluginError(caught)).toBe(true);
      if (isPluginError(caught)) {
        expect(caught.retryable).toBe(false);
        expect(caught.code).toBe("INVALID_INPUT");
      }
    } finally {
      await lease.release();
    }
    const profile = await f.app.configuration.profile(f.profileId);
    await f.app.configuration.saveProfile(
      {
        ...profile,
        pathInstanceId: instance.id,
        expectedVersion: profile.configVersion,
      },
      profile.id,
    );
    const response = await f.upload();
    expect(response.status).toBe(502);
    const body = await response.json();
    expect(body.error.code).toBe("PLUGIN_INVALID_INPUT");
    expect(JSON.stringify(body)).not.toContain("External failure");
  } finally {
    await f.close();
  }
});

test("package assets, tracked workers, validateConfig messages, init_error_json and maxFileBytes work end-to-end", async () => {
  const f = await fixture();
  try {
    const pkgDir = join(f.root, "plugins", "external.resources@1.0.0");
    await mkdir(join(pkgDir, "assets"), { recursive: true });
    await mkdir(join(pkgDir, "workers"), { recursive: true });
    await Bun.write(join(pkgDir, "assets/banner.txt"), "hello-asset");
    await Bun.write(
      join(pkgDir, "workers/echo.js"),
      `self.onmessage = ({ data }) => self.postMessage("echo:" + data);`,
    );
    let workerRef: Worker | undefined;
    const plugin = definePlugin({
      id: "external.resources",
      version: "1.0.0",
      kind: "storage",
      maxFileBytes: 10,
      defaultLocale: "en-US",
      messages: {
        "en-US": {
          "package.name": "Resource storage",
        },
      },
      configSchemaVersion: 1,
      configSchema: {
        type: "object",
        properties: {
          bucket: { type: "string" },
          failInit: { type: "boolean", default: false },
        },
        required: ["bucket"],
      },
      async validateConfig(config) {
        if (config.bucket === "reserved") {
          return [
            {
              path: "/bucket",
              message: "This bucket is reserved",
            },
          ];
        }
        return [];
      },
      async createInstance({ config, services }) {
        const banner = new TextDecoder().decode(
          await services.package.readAsset("assets/banner.txt"),
        );
        expect(banner).toBe("hello-asset");
        if (config.failInit) {
          throw new PluginError("ACCESS_DENIED", "Invalid bucket credentials");
        }
        workerRef = services.package.createWorker("workers/echo.js");
        const echoed = await new Promise<string>((resolve) => {
          workerRef!.onmessage = ({ data }) => resolve(String(data));
          workerRef!.postMessage("ping");
        });
        expect(echoed).toBe("echo:ping");
        return {
          async write() {
            return { locator: null };
          },
          async read() {
            throw new PluginError("NOT_FOUND", "missing");
          },
          async delete() {},
        };
      },
    });
    f.app.plugins.register(
      {
        ...plugin,
        manifest: { ...plugin.manifest, workers: ["workers/echo.js"] },
      },
      { source: "external", packageRoot: pkgDir },
    );

    const invalidResp = await f.request("/api/storage-sources", "POST", {
      pluginId: "external.resources",
      version: "1.0.0",
      name: "Bad",
      config: { bucket: "reserved" },
    });
    expect(invalidResp.status).toBe(400);
    const invalidJson = await invalidResp.json();
    expect(invalidJson.error.fields).toContainEqual({
      path: "/bucket",
      message: "This bucket is reserved",
    });

    const failedInitResp = await f.request("/api/storage-sources", "POST", {
      pluginId: "external.resources",
      version: "1.0.0",
      name: "Fail init",
      config: { bucket: "ok", failInit: true },
    });
    expect(failedInitResp.status).toBe(201);
    const failedView = await failedInitResp.json();
    expect(failedView.ready).toBe(false);
    expect(failedView.errorCode).toBe("ACCESS_DENIED");
    expect(failedView.error).toBe("Invalid bucket credentials");

    const okInstance = await f.app.plugins.save({
      pluginId: "external.resources",
      version: "1.0.0",
      name: "Small limit",
      config: { bucket: "ok", failInit: false },
    });
    expect(workerRef).toBeDefined();
    let closed = false;
    workerRef!.addEventListener("close", () => {
      closed = true;
    });

    // maxFileBytes = 10 skips this storage instance when uploading f.png (>10 bytes),
    // and rejects with 413 STORAGE_FILE_TOO_LARGE if it is the only storage source in the group.
    const profile = await f.app.configuration.profile(f.profileId);
    const group = await f.app.configuration.group(profile.storageGroupId);
    await f.app.configuration.saveGroup(
      {
        ...group,
        expectedVersion: group.configVersion,
        replicaCount: 1,
        members: [{ instanceId: okInstance.id, weight: 1 }],
      },
      group.id,
    );
    const tooLargeUpload = await f.upload();
    expect(tooLargeUpload.status).toBe(413);
    expect((await tooLargeUpload.json()).error).toMatchObject({
      code: "STORAGE_FILE_TOO_LARGE",
      details: { size: f.png.length, limit: 10 },
    });

    await f.app.configuration.deleteProfile(profile.id);
    await f.app.configuration.deleteGroup(group.id);
    await f.app.plugins.remove(okInstance.id);
    for (let i = 0; i < 20 && !closed; i++) await Bun.sleep(10);
    expect(closed).toBe(true);
  } finally {
    await f.close();
  }
});

test("storage selection uses the size after upload processing", async () => {
  const f = await fixture();
  try {
    const maxFileBytes = f.png.length + 10;
    const manifest = {
      ...localStorage.manifest,
      id: "test.limited-storage",
      maxFileBytes,
    };
    f.app.plugins.register({ manifest, module: localStorage.module });
    const limited = await f.app.plugins.save({
      pluginId: manifest.id,
      version: manifest.version,
      name: "Limited storage",
      config: { root: join(f.root, "limited") },
    });
    const chain = await f.app.configuration.savePipeline({
      name: "Compress PNG",
      kind: "upload",
      steps: [
        {
          pluginId: "builtin.sharp",
          version: "1.0.0",
          config: { format: "png" },
          onNotApplicable: "abort",
        },
      ],
    });
    const profile = await f.app.configuration.profile(f.profileId);
    await f.app.configuration.saveProfile(
      {
        ...profile,
        uploadPipelineId: chain.id,
        expectedVersion: profile.configVersion,
      },
      profile.id,
    );
    const group = await f.app.configuration.group(profile.storageGroupId);
    const members = [{ instanceId: limited.id, weight: 1 }];
    await f.app.db.transaction((r) => r.replaceMembers(group.id, members));

    const raw = await sharp(f.png).png({ compressionLevel: 0 }).toBuffer();
    expect(raw.length).toBeGreaterThan(maxFileBytes);
    const accepted = await f.upload(undefined, raw);
    expect(accepted.status).toBe(201);
    const { id } = await accepted.json();
    const stored = await f.app.db.read((r) => r.file(id));
    expect(stored!.byte_size!).toBeLessThan(maxFileBytes);

    const large = await sharp(f.png)
      .resize(400)
      .png({ compressionLevel: 0 })
      .toBuffer();
    const rejected = await f.upload(undefined, large);
    expect(rejected.status).toBe(413);
    expect((await rejected.json()).error).toMatchObject({
      code: "STORAGE_FILE_TOO_LARGE",
      details: { limit: maxFileBytes },
    });

    await f.app.db.transaction((r) =>
      r.replaceMembers(group.id, [...members, ...group.members]),
    );
    const fallback = await f.upload(undefined, large);
    expect(fallback.status).toBe(201);
    const file = await fallback.json();
    const replicas = await f.app.db.read((r) => r.replicas(file.id));
    expect(replicas.map((r) => r.storage_instance_id)).toEqual([
      group.members[0]!.instanceId,
    ]);
  } finally {
    await f.close();
  }
});

test("builtins stay within the public dependency boundary; directory declarations are validated", async () => {
  for (const folder of ["src/builtins"]) {
    const root = new URL("../" + folder + "/", import.meta.url);
    for (const name of await readdir(root, { recursive: true })) {
      if (!name.endsWith(".ts")) continue;
      const source = await readFile(new URL(name, root), "utf8");
      for (const match of source.matchAll(
        /(?:from\s+|import\s*\()["'](\.[^"']+)["']/g,
      )) {
        const target = new URL(match[1]!, new URL(name, root)).pathname;
        expect(target.includes(`/${folder}/`)).toBe(true);
      }
    }
  }
  const localManifest = localStorage.manifest;
  expect(() =>
    assertLocalDirectory(
      localManifest.localDirectory?.configPath,
      localManifest.configSchema,
    ),
  ).not.toThrow();
  expect(() =>
    assertLocalDirectory("/missing", localManifest.configSchema),
  ).toThrow();
  expect(() =>
    assertLocalDirectory("/root", {
      type: "object",
      properties: { root: { type: "string" } },
    }),
  ).toThrow();
});
