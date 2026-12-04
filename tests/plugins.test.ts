import { test, expect } from "bun:test";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { definePlugin } from "@picloom/plugin-sdk";
import { fixture } from "./helpers";
import { retainStream } from "../src/infra/files";
import { Secrets } from "../src/infra/secrets";
import { entity } from "../src/persistence/port";

const context = () => ({
  signal: new AbortController().signal,
  requestId: "test",
  log() {},
});
test("stream cancellation keeps retired instance alive until resource release", async () => {
  const f = await fixture();
  let disposed = 0,
    cancelled = 0;
  try {
    const def = definePlugin({
      defaultLocale: "en-US",
      messages: {
        "en-US": {
          "package.name": "stream",
        },
      },
      id: "test.stream",
      kind: "storage",
      version: "1.0.0",
      apiVersion: 1,
      configSchemaVersion: 1,
      configSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      } as const,
      async createInstance() {
        return {
          async write() {
            return {};
          },
          async delete() {},
          async read() {
            return {
              type: "stream",
              stream: new ReadableStream({
                cancel() {
                  cancelled++;
                },
              }),
            };
          },
          dispose() {
            disposed++;
          },
        };
      },
    });
    f.app.plugins.register(def, { source: "external" });
    const record = await f.app.plugins.save({
      pluginId: def.manifest.id,
      version: "1.0.0",
      name: "test",
      config: {},
    });
    const lease = f.app.plugins.acquire(record.id, "storage");
    const result = await lease.runtime.read(
      { storageKey: "x", locator: null, mode: "stream" },
      context(),
    );
    if (result.type !== "stream") throw new Error();
    const stream = retainStream(result.stream, lease.release);
    await f.app.plugins.save({
      id: record.id,
      pluginId: def.manifest.id,
      version: "1.0.0",
      name: "new",
      config: {},
      expectedVersion: 1,
    });
    expect(disposed).toBe(0);
    await stream.cancel();
    expect(cancelled).toBe(1);
    expect(disposed).toBe(1);
  } finally {
    await f.close();
  }
});
test("initialization failure preserves new settings and retires old instance", async () => {
  const f = await fixture();
  try {
    const def = definePlugin({
      defaultLocale: "en-US",
      messages: { "en-US": { "package.name": "failure" } },
      id: "test.failure",
      kind: "processor",
      version: "1.0.0",
      apiVersion: 1,
      stages: {
        access: {
          configSchemaVersion: 1,
          configSchema: {
            type: "object",
            properties: { fail: { type: "boolean", default: false } },
            additionalProperties: false,
          } as const,
          async createInstance({ config }) {
            if (config.fail) throw new Error("sensitive diagnostics");
            return {
              async process() {
                return { status: "pass" };
              },
            };
          },
        },
      },
    });
    f.app.plugins.register(def, { source: "external" });
    const record = await f.app.plugins.save({
      pluginId: def.manifest.id,
      stage: "access",
      version: "1.0.0",
      name: "test",
      config: {},
    });
    const next = await f.app.plugins.save({
      id: record.id,
      pluginId: def.manifest.id,
      stage: "access",
      version: "1.0.0",
      name: "test",
      config: { fail: true },
      expectedVersion: 1,
    });
    expect(next.config_json.fail).toBe(true);
    expect(JSON.stringify(next.init_error_json)).not.toContain("sensitive");
    expect(() => f.app.plugins.acquire(record.id, "access")).toThrow(
      "unavailable",
    );
  } finally {
    await f.close();
  }
});
test("credentials are encrypted, kept on edits and protected by versions", async () => {
  const f = await fixture();
  try {
    let observed = "";
    const def = definePlugin({
      defaultLocale: "en-US",
      messages: { "en-US": { "package.name": "secret" } },
      id: "test.secret",
      kind: "processor",
      version: "1.0.0",
      apiVersion: 1,
      stages: {
        access: {
          configSchemaVersion: 1,
          configSchema: {
            type: "object",
            properties: {
              token: { type: "string", "x-sensitive": true },
              label: { type: "string", default: "x" },
              note: { type: "string" },
            },
            required: ["token"],
            additionalProperties: false,
          } as const,
          async createInstance({ config, services }) {
            expect("token" in config).toBe(false);
            observed = String((await services.readSecrets()).token);
            return {
              async process() {
                return { status: "pass" };
              },
            };
          },
        },
      },
    });
    f.app.plugins.register(def, { source: "external" });
    const record = await f.app.plugins.save({
      secretEdits: { "/token": { action: "replace", value: "do-not-leak" } },
      pluginId: def.manifest.id,
      stage: "access",
      version: "1.0.0",
      name: "test",
      config: { note: "remove-on-save" },
    });
    expect(observed).toBe("do-not-leak");
    expect(record.secrets_encrypted).not.toContain("do-not-leak");
    expect(record.config_json.token).toBeUndefined();
    await f.app.plugins.save({
      id: record.id,
      pluginId: def.manifest.id,
      stage: "access",
      version: "1.0.0",
      name: "test",
      config: { label: "y" },
      expectedVersion: 1,
    });
    expect(observed).toBe("do-not-leak");
    expect(
      (await f.app.db.read((r) => r.instance(record.id)))!.config_json,
    ).toEqual({ label: "y" });
    const duplicate = await f.app.plugins.prepareCopy(record.id);
    await f.app.db.transaction((r) =>
      f.app.plugins.persistPrepared(r, duplicate),
    );
    await f.app.plugins.activate(duplicate.record.id);
    expect(observed).toBe("do-not-leak");
    expect(duplicate.record.config_json).toEqual({ label: "y" });
    const secrets = new Secrets(f.overrides.encryptionKey);
    expect(() =>
      secrets.decrypt(record.secrets_encrypted, "another-id"),
    ).toThrow();
  } finally {
    await f.close();
  }
});
test("trusted ESM package can load while service is running", async () => {
  const f = await fixture();
  try {
    const directory = join(f.root, "plugins", "test");
    await mkdir(directory);
    const manifest = {
      id: "external.path",
      version: "1.0.0",
      kind: "path",
      apiVersion: 1,
      entry: "index.js",
      defaultLocale: "en-US",
      messages: { "en-US": { "package.name": "external" } },
      configSchemaVersion: 1,
      configSchema: { type: "object" },
    };
    await Bun.write(join(directory, "plugin.json"), JSON.stringify(manifest));
    await Bun.write(
      join(directory, "index.js"),
      `export default { manifest: ${JSON.stringify(manifest)}, module: { async createInstance(){return {async generate(){return {logicalKey:'external.png'}}}} } }`,
    );
    await f.app.plugins.loadPackage(directory);
    const record = await f.app.plugins.save({
      pluginId: "external.path",
      version: "1.0.0",
      name: "external",
      config: {},
    });
    const lease = f.app.plugins.acquire(record.id, "path");
    expect(
      await lease.runtime.generate(
        {
          record: {
            id: "x",
            createdAt: 0,
            origin: { kind: "upload" as const, userId: null },
            ownerId: null,
            organization: { tags: [], collections: [] },
          },
          metadata: { mimeType: "image/png", byteSize: 1, width: 1, height: 1 },
        },
        context(),
      ),
    ).toEqual({ logicalKey: "external.png" });
    await lease.release();
    const owner = await f.app.configuration.profile(f.profileId);
    await f.app.configuration.saveProfile(
      {
        ...owner,
        pathInstanceId: record.id,
        expectedVersion: owner.configVersion,
      },
      owner.id,
    );
    await f.restart();
    const again = f.app.plugins.acquire(record.id, "path");
    await again.release();
  } finally {
    await f.close();
  }
});
test("cacheable false executes every request; normal processor result is cached", async () => {
  const f = await fixture();
  try {
    let calls = 0;
    const makePlugin = (version: string, cacheable: boolean) =>
      definePlugin({
        defaultLocale: "en-US",
        messages: { "en-US": { "package.name": "counter" } },
        id: "test.counter",
        kind: "processor",
        version,
        apiVersion: 1,
        stages: {
          access: {
            cacheable,
            configSchemaVersion: 1,
            configSchema: {
              type: "object",
              properties: {},
              additionalProperties: false,
            } as const,
            async createInstance() {
              return {
                async process() {
                  calls++;
                  return { status: "pass" };
                },
              };
            },
          },
        },
      });
    f.app.plugins.register(makePlugin("1.0.0", false), { source: "external" });
    f.app.plugins.register(makePlugin("2.0.0", true), { source: "external" });
    const record = await f.app.plugins.save({
      pluginId: "test.counter",
      stage: "access",
      version: "1.0.0",
      name: "counter",
      config: {},
    });
    await f.app.db.transaction(async (r) =>
      r.insertStep({
        ...entity(),
        enabled_params: [],
        pipeline_id: (await r.accessPipeline())!.id,
        position: 1,
        plugin_instance_id: record.id,
        on_not_applicable: "abort",
      }),
    );
    const v = await (await f.upload()).json();
    const path = new URL(v.url).pathname + "?w=10";
    await (await f.request(path)).arrayBuffer();
    await (await f.request(path)).arrayBuffer();
    expect(calls).toBe(2);
    await f.app.plugins.save({
      id: record.id,
      pluginId: "test.counter",
      stage: "access",
      version: "2.0.0",
      name: "counter",
      config: {},
      expectedVersion: record.config_version,
      upgrade: {
        fromVersion: "1.0.0",
        configVersion: record.config_version,
      },
    });
    await (await f.request(path)).arrayBuffer();
    await (await f.request(path)).arrayBuffer();
    expect(calls).toBe(3);
  } finally {
    await f.close();
  }
});

test("local directory creation and edits validate the same absolute path", async () => {
  const f = await fixture();
  try {
    const root = join(f.root, "objects");
    const seen: string[] = [];
    const plugin = definePlugin({
      id: "test.directory",
      version: "1.0.0",
      kind: "storage",
      defaultLocale: "en-US",
      messages: { "en-US": { "package.name": "Directory" } },
      configSchemaVersion: 1,
      configSchema: {
        type: "object",
        properties: {
          root: { type: "string", pattern: "^/", "x-immutable": true },
        },
        required: ["root"],
      },
      localDirectory: { configPath: "/root" },
      async validateConfig(config) {
        seen.push(config.root);
        return [];
      },
      async createInstance() {
        return {
          async read() {
            throw Error();
          },
          async write() {
            return {};
          },
          async delete() {},
        };
      },
    });
    f.app.plugins.register(plugin);
    const input = {
      pluginId: plugin.manifest.id,
      version: plugin.manifest.version,
      name: "Directory",
    };
    const record = await f.app.plugins.save({
      ...input,
      config: { root: " ./objects " },
    });
    expect(record.config_json.root).toBe(root);
    await f.app.plugins.save({
      ...input,
      id: record.id,
      expectedVersion: record.config_version,
      config: record.config_json,
    });
    expect(seen).toEqual([root, root]);
  } finally {
    await f.close();
  }
});
