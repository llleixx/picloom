import { comparePluginVersions } from "../web/src/lib/plugin-versions";
import { test, expect } from "bun:test";
import { definePlugin, type Config } from "@picloom/plugin-sdk";
import { fixture } from "./helpers";
import type { UpgradePreview } from "../shared/config";

const context = {
  signal: new AbortController().signal,
  requestId: "upgrade",
  log() {},
};
test("storage upgrade previews credentials and required fields, preserves identity and drains old calls", async () => {
  const f = await fixture();
  let disposed = 0,
    initialized = 0;
  const plugin = (version: string) =>
    definePlugin({
      defaultLocale: "en-US",
      messages: {
        "en-US": {
          "package.name": "Upgrade test",
        },
      },
      id: "example.upgrade",
      kind: "storage",
      version,
      apiVersion: 1,
      configSchemaVersion: version === "1.0.0" ? 1 : 2,
      configSchema: {
        type: "object",
        properties: {
          root: { type: "string", "x-immutable": true },
          [version === "1.0.0" ? "token" : "apiKey"]: {
            type: "string",
            "x-sensitive": true,
          },
          ...(version === "1.0.0"
            ? {}
            : {
                region: { type: "string", minLength: 1 },
                timeout: { type: "integer", default: 30 },
              }),
        },
        required:
          version === "1.0.0"
            ? ["root", "token"]
            : ["root", "apiKey", "region"],
        additionalProperties: false,
      },
      ...(version === "1.0.0"
        ? {}
        : {
            async migrateConfig(input: {
              from: { pluginVersion: string; configSchemaVersion: number };
              apiVersion: 1;
              config: Config;
            }) {
              expect(input.from).toEqual({
                pluginVersion: "1.0.0",
                configSchemaVersion: 1,
              });
              expect(input.apiVersion).toBe(1);
              expect(input.config.token).toBe("old-secret");
              return { root: input.config.root!, apiKey: input.config.token! };
            },
          }),
      async createInstance({ config }) {
        initialized++;
        if (config.region === "fail")
          throw new Error("private initialization error");
        return {
          async write() {
            return { locator: null };
          },
          async read() {
            return { type: "stream", stream: new Blob([version]).stream() };
          },
          async delete() {},
          dispose() {
            disposed++;
          },
        };
      },
    });
  try {
    f.app.plugins.register(plugin("1.0.0"), { source: "external" });
    f.app.plugins.register(plugin("2.0.0"), { source: "external" });
    const source = await f.app.plugins.save({
      pluginId: "example.upgrade",
      version: "1.0.0",
      name: "Source",
      config: { root: "/images" },
      secretEdits: { "/token": { action: "replace", value: "old-secret" } },
    });
    const usages = await f.request(
      "/api/plugins/example.upgrade/configurations",
    );
    expect(await usages.json()).toEqual([
      {
        key: source.id,
        version: "1.0.0",
        ownerType: "source",
        ownerId: source.id,
        name: "Source",
      },
    ]);
    const res = await f.request(
      `/api/plugin-configurations/${source.id}/upgrade-preview`,
      "POST",
      { version: "2.0.0" },
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const preview = (await res.json()) as UpgradePreview;
    expect(preview.fields.some((x) => x.path === "/region")).toBe(true);
    expect(preview.configuration.config.timeout).toBeUndefined();
    expect(preview.configuration.secretEdits?.["/apiKey"]).toEqual({
      action: "replace",
      value: "old-secret",
    });
    expect(initialized).toBe(1);
    expect((await f.app.plugins.view(source.id)).version).toBe("1.0.0");
    const save = (config = preview.configuration.config) =>
      f.request(`/api/storage-sources/${source.id}`, "PUT", {
        ...preview.configuration,
        config,
        name: "Source",
        expectedVersion: source.config_version,
      });
    expect((await save()).status).toBe(400);
    expect(
      (
        await save({
          ...preview.configuration.config,
          root: "/other",
          region: "ok",
        })
      ).status,
    ).toBe(400);
    const lease = f.app.plugins.acquire(source.id, "storage");
    const stream = await lease.runtime.read(
      { storageKey: "a.png", locator: null, mode: "stream" },
      context,
    );
    const response = await save({
      ...preview.configuration.config,
      region: "ok",
    });
    expect(response.status).toBe(200);
    const view = await response.json();
    expect(view).toMatchObject({
      id: source.id,
      version: "2.0.0",
      ready: true,
    });
    expect(JSON.stringify(view)).not.toContain("old-secret");
    expect(await f.app.plugins.revealSecret(source.id, "/apiKey")).toBe(
      "old-secret",
    );
    await expect(
      f.app.plugins.assertPackageUnused("example.upgrade", "1.0.0"),
    ).rejects.toThrow();
    expect(disposed).toBe(0);
    if (stream.type === "stream")
      expect(await new Response(stream.stream).text()).toBe("1.0.0");
    await lease.release();
    expect(disposed).toBe(1);
    await f.app.plugins.assertPackageUnused("example.upgrade", "1.0.0");
    expect(
      (await save({ ...preview.configuration.config, region: "ok" })).status,
    ).toBe(409);
  } finally {
    await f.close();
  }
});

test("owned stage upgrades validate parameters, keep IDs and retain saved configuration on initialization failure", async () => {
  const f = await fixture();
  const plugin = (version: string) =>
    definePlugin({
      defaultLocale: "en-US",
      messages: { "en-US": { "package.name": "Processor" } },
      id: "example.processor",
      kind: "processor",
      version,
      apiVersion: 1,
      stages: {
        upload: {
          configSchemaVersion: version === "1.0.0" ? 1 : 2,
          configSchema: {
            type: "object",
            properties: { fail: { type: "boolean", default: false } },
            additionalProperties: false,
          } as const,
          paramsSchema: {
            type: "object",
            properties: version === "1.0.0" ? { old: { type: "string" } } : {},
            additionalProperties: false,
          },
          async createInstance({ config }) {
            if (config.fail) throw new Error("private");
            return {
              async process() {
                return { status: "pass" };
              },
            };
          },
        },
      },
    });
  try {
    f.app.plugins.register(plugin("1.0.0"), { source: "external" });
    f.app.plugins.register(plugin("2.0.0"), { source: "external" });
    const chain = await f.app.configuration.savePipeline({
      name: "Upload",
      kind: "upload",
      steps: [
        {
          pluginId: "example.processor",
          version: "1.0.0",
          config: {},
          enabledParams: ["old"],
          onNotApplicable: "abort",
        },
      ],
    });
    const key = chain.steps[0]!.key!;
    expect(await f.app.configuration.pluginUsages("example.processor")).toEqual(
      [
        {
          key,
          version: "1.0.0",
          ownerType: "pipeline",
          ownerId: chain.id,
          name: "Upload",
          stage: "upload",
          stepIndex: 0,
        },
      ],
    );
    f.app.plugins.register(
      definePlugin({
        defaultLocale: "en-US",
        messages: { "en-US": { "package.name": "Processor" } },
        id: "example.processor",
        kind: "processor",
        version: "3.0.0",
        apiVersion: 1,
        stages: {
          post_save: {
            configSchemaVersion: 1,
            configSchema: { type: "object", properties: {} } as const,
            async createInstance() {
              return {
                async process() {
                  return { status: "pass" };
                },
              };
            },
          },
        },
      }),
      { source: "external" },
    );
    await expect(f.app.plugins.previewUpgrade(key, "3.0.0")).rejects.toThrow();

    const preview = await f.app.plugins.previewUpgrade(key, "2.0.0");
    const steps = [{ ...chain.steps[0]!, ...preview.configuration }];
    await expect(
      f.app.configuration.savePipeline(
        { ...chain, expectedVersion: chain.configVersion, steps },
        chain.id,
      ),
    ).rejects.toThrow();
    expect((await f.app.plugins.view(key)).version).toBe("1.0.0");
    steps[0]!.enabledParams = [];
    steps[0]!.config.fail = true;
    const saved = await f.app.configuration.savePipeline(
      { ...chain, expectedVersion: chain.configVersion, steps },
      chain.id,
    );
    expect(saved.steps[0]).toMatchObject({
      key,
      version: "2.0.0",
      ready: false,
    });
    saved.steps[0]!.config.fail = false;
    const fixed = await f.app.configuration.savePipeline(
      { ...saved, expectedVersion: saved.configVersion },
      saved.id,
    );
    expect(fixed.steps[0]).toMatchObject({
      key,
      version: "2.0.0",
      ready: true,
    });
  } finally {
    await f.close();
  }
});

test("upgrade refuses stale credentials and failed migrations without changing the instance", async () => {
  const f = await fixture();
  const definition = (version: string) =>
    definePlugin({
      defaultLocale: "en-US",
      messages: {
        "en-US": {
          "package.name": "Path",
        },
      },
      id: "example.path-upgrade",
      version,
      kind: "path",
      apiVersion: 1,
      configSchemaVersion: 1,
      configSchema: {
        type: "object",
        properties: { token: { type: "string", "x-sensitive": true } },
      },
      ...(version === "3.0.0"
        ? {
            async migrateConfig() {
              throw new Error("secret must not leak");
            },
          }
        : {}),
      async createInstance() {
        return {
          async generate() {
            return { logicalKey: "a.png" };
          },
        };
      },
    });
  try {
    for (const version of ["1.0.0", "2.0.0", "3.0.0"])
      f.app.plugins.register(definition(version), { source: "external" });
    const profile = await f.app.configuration.profileEditor(f.profileId);
    const saved = await f.app.configuration.saveProfileEditor(
      {
        ...profile,
        expectedVersion: profile.configVersion,
        path: {
          pluginId: "example.path-upgrade",
          version: "1.0.0",
          config: {},
        },
      },
      profile.id,
    );
    const key = saved.path.key!;
    expect(
      await f.app.configuration.pluginUsages("example.path-upgrade"),
    ).toEqual([
      {
        key,
        version: "1.0.0",
        ownerType: "profile",
        ownerId: saved.id,
        name: saved.name,
      },
    ]);
    const preview = await f.app.plugins.previewUpgrade(key, "2.0.0");
    const old = (await f.app.db.read((r) => r.instance(key)))!;
    await f.app.plugins.save({
      id: key,
      pluginId: old.plugin_id,
      version: old.plugin_version,
      name: old.name,
      config: old.config_json,
      expectedVersion: old.config_version,
      secretEdits: { "/token": { action: "replace", value: "edited-token" } },
    });
    await expect(
      f.app.configuration.saveProfileEditor(
        {
          ...saved,
          expectedVersion: saved.configVersion,
          path: preview.configuration,
        },
        saved.id,
      ),
    ).rejects.toThrow();
    const failed = await f.request(
      `/api/plugin-configurations/${key}/upgrade-preview`,
      "POST",
      { version: "3.0.0" },
    );
    expect(failed.status).toBe(400);
    expect(await failed.text()).not.toContain("secret must not leak");
    const fresh = await f.app.plugins.previewUpgrade(key, "2.0.0");
    const upgraded = await f.app.configuration.saveProfileEditor(
      {
        ...saved,
        expectedVersion: saved.configVersion,
        path: fresh.configuration,
      },
      saved.id,
    );
    expect(upgraded.path).toMatchObject({ key, version: "2.0.0" });
    expect(await f.app.plugins.revealSecret(key, "/token")).toBe(
      "edited-token",
    );
  } finally {
    await f.close();
  }
});

test("version ordering compares SemVer identifiers and ignores build metadata", () => {
  const ordered = [
    "alpha",
    "alpha.1",
    "alpha.beta",
    "beta",
    "beta.2",
    "beta.11",
    "rc.1",
  ]
    .map((pre) => "1.0.0-" + pre)
    .concat("1.0.0");
  expect([...ordered].reverse().sort(comparePluginVersions)).toEqual(ordered);
  for (const [a, b] of [
    ["9", "1a"],
    ["A", "a"],
    ["a10", "a2"],
    ["a.1", "a-1"],
    ["9007199254740992", "9007199254740993"],
  ] as const) {
    expect(comparePluginVersions("1.0.0-" + a, "1.0.0-" + b)).toBeLessThan(0);
  }
  expect(comparePluginVersions("1.0.0+one", "1.0.0+two")).toBe(0);
});
