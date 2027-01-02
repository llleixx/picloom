import { expect, spyOn, test } from "bun:test";
import { definePlugin } from "@picloom/plugin-sdk";
import { fixture } from "./helpers";
import { call, issue, type Fixture } from "./mcp-helpers";

const current = "1.0.0",
  targetVersion = "2.0.0";
const pkg = {
  defaultLocale: "en" as const,
  messages: { en: { "package.name": "Upgrade" } },
};
async function agent(f: Fixture, pluginId: string) {
  const { token } = await issue(f, ["site:configuration", "site:secrets"]);
  return (keys: string[], fixes?: Record<string, unknown>) =>
    call(f, token, "upgrade_plugin_config", {
      pluginId,
      targetVersion,
      keys,
      fixes,
    });
}

test("MCP upgrades storage without leaking credentials, preserving limits and distinguishing saved initialization failures", async () => {
  const f = await fixture();
  const pluginId = "test.credential";
  try {
    for (const version of [current, targetVersion]) {
      f.app.plugins.register(
        definePlugin({
          ...pkg,
          id: pluginId,
          version,
          kind: "storage",
          configSchemaVersion: version === current ? 1 : 2,
          configSchema: {
            type: "object",
            properties: {
              apiKey: { type: "string", "x-sensitive": true },
              region: { type: "string", minLength: 1 },
            },
            required: version === current ? ["apiKey"] : ["apiKey", "region"],
          },
          async migrateConfig({ config }) {
            if (config.apiKey === "migration-secret")
              throw new Error("private failure");
            return config;
          },
          async createInstance({ config }) {
            if (config.region === "bad") throw new Error("private failure");
            return {
              async write() {
                return { locator: null };
              },
              async read() {
                return { type: "stream", stream: new Blob().stream() };
              },
              async delete() {},
            };
          },
        }),
        { source: "external" },
      );
    }
    const create = (name: string, value = "test-secret") =>
      f.app.plugins.save({
        pluginId,
        name,
        version: current,
        maxStorageBytes: 100000,
        config: {},
        secretEdits: { "/apiKey": { action: "replace", value } },
      });
    const a = await create("A"),
      b = await create("B"),
      c = await create("C", "migration-secret");
    const upgrade = await agent(f, pluginId);
    const { token } = await issue(f, ["site:configuration"]);
    await expect(
      call(f, token, "upgrade_plugin_config", {
        pluginId,
        targetVersion,
        keys: [a.id],
      }),
    ).rejects.toThrow("not found");
    const need = await upgrade([a.id]);
    expect(need.isError).toBe(true);
    expect(need.structuredContent?.results[0].code).toBe("CONFIG_INVALID");
    expect(need.structuredContent?.results[0].fields).toContain("/region");
    const rejected = await upgrade([a.id], {
      [a.id]: { apiKey: "blocked", region: "ok" },
    });
    expect(rejected.isError).toBe(true);
    expect(rejected.structuredContent?.results[0].fields).toEqual(["/apiKey"]);
    const changed = await upgrade([a.id, b.id, c.id, "missing"], {
      [a.id]: { region: "ok" },
      [b.id]: { region: "bad" },
    });
    expect(changed.isError).not.toBe(true);
    expect(changed.structuredContent?.requestId).toBeString();
    expect(changed.structuredContent?.results).toMatchObject([
      {
        key: a.id,
        status: "updated",
        ready: true,
        fromVersion: current,
        targetVersion,
        version: targetVersion,
      },
      {
        key: b.id,
        status: "initialization_failed",
        ready: false,
        version: targetVersion,
      },
      {
        key: c.id,
        status: "failed",
        code: "PLUGIN_MIGRATION_FAILED",
        fromVersion: current,
        targetVersion,
      },
      { key: "missing", status: "failed", code: "NOT_FOUND" },
    ]);
    expect(JSON.stringify([need, rejected, changed])).not.toMatch(
      /test-secret|migration-secret|private failure|secretEdits|blocked/,
    );
    expect(await f.app.plugins.revealSecret(a.id, "/apiKey")).toBe(
      "test-secret",
    );
    expect(await f.app.plugins.view(a.id)).toMatchObject({
      maxStorageBytes: 100000,
    });
    const preview = spyOn(f.app.plugins, "previewUpgrade");
    expect((await upgrade([a.id])).structuredContent?.results[0].status).toBe(
      "unchanged",
    );
    expect(preview).not.toHaveBeenCalled();
    preview.mockRestore();
  } finally {
    await f.close();
  }
});

test("MCP upgrades a profile's path without replacing its identity or other fields", async () => {
  const f = await fixture();
  const pluginId = "test.path";
  try {
    for (const version of [current, targetVersion]) {
      f.app.plugins.register(
        definePlugin({
          ...pkg,
          id: pluginId,
          kind: "path",
          version,
          configSchemaVersion: 1,
          async createInstance() {
            return {
              async generate() {
                return { logicalKey: "a.png" };
              },
            };
          },
        }),
        { source: "external" },
      );
    }
    const profile = await f.app.configuration.profileEditor(f.profileId);
    const saved = await f.app.configuration.saveProfileEditor(
      {
        ...profile,
        expectedVersion: profile.configVersion,
        path: { pluginId, version: current, config: {} },
      },
      f.profileId,
    );
    const upgrade = await agent(f, pluginId);
    const changed = await upgrade([saved.path.key!]);
    expect(changed.structuredContent?.results[0]).toMatchObject({
      ownerId: f.profileId,
      status: "updated",
      ready: true,
    });
    const { token } = await issue(f, ["site:configuration", "site:secrets"]);
    const stale = await call(f, token, "upgrade_plugin_config", {
      pluginId,
      targetVersion: current,
      keys: [saved.path.key!],
    });
    expect(stale.structuredContent?.results[0]).toMatchObject({
      status: "failed",
      fromVersion: targetVersion,
      targetVersion: current,
      code: "PLUGIN_UPGRADE_UNSUPPORTED",
    });
    expect(await f.app.configuration.profileEditor(f.profileId)).toMatchObject({
      name: profile.name,
      storageGroupId: profile.storageGroupId,
      path: { key: saved.path.key, version: targetVersion },
    });
  } finally {
    await f.close();
  }
});

function processors(f: Fixture, unavailable = new Set<string>()) {
  const pluginId = "test.stage";
  for (const version of [current, targetVersion]) {
    const stage = {
      configSchemaVersion: 1,
      async createInstance({ id }: { id: string }) {
        if (unavailable.has(id)) throw new Error("Step unavailable");
        return {
          async process() {
            return { status: "pass" as const };
          },
        };
      },
    };
    f.app.plugins.register(
      definePlugin({
        ...pkg,
        id: pluginId,
        kind: "processor",
        version,
        stages: {
          upload: {
            ...stage,
            paramsSchema: {
              type: "object",
              properties:
                version === current ? { old: { type: "string" } } : {},
            },
          },
          post_save: {
            ...stage,
            manual: { kind: "transform", external: false, direct: true },
          },
        },
      }),
      { source: "external" },
    );
  }
  return { pluginId, version: current, config: {} };
}

test("MCP saves selected steps in one pipeline write and independently upgrades a processing preset", async () => {
  const f = await fixture();
  try {
    const plugin = processors(f);
    const chain = await f.app.configuration.savePipeline({
      name: "Auto",
      kind: "upload",
      steps: Array.from({ length: 3 }, () => ({
        ...plugin,
        enabledParams: [],
        onNotApplicable: "skip" as const,
      })),
    });
    const [a, b, c] = chain.steps.map((s) => s.key!);
    const created = await f.request("/api/processing-presets", "POST", {
      name: "Manual",
      plugin,
      enabled: true,
      allowMembers: true,
      dailyLimit: 10,
      enabledParams: [],
      defaultParams: {},
    });
    expect(created.status).toBe(201);
    const preset = await created.json();
    const upgrade = await agent(f, plugin.pluginId);
    const changed = await upgrade([a!, preset.plugin.key, c!]);
    expect(changed.structuredContent?.results).toMatchObject([
      { key: a, status: "updated", ready: true },
      { ownerType: "preset", status: "updated", ready: true },
      { key: c, status: "updated", ready: true },
    ]);
    const pipeline = await (
      await f.request("/api/pipelines/" + chain.id)
    ).json();
    expect(pipeline.configVersion).toBe(chain.configVersion + 1);
    expect(pipeline.steps).toMatchObject([
      { key: a, version: targetVersion },
      { key: b, version: current, onNotApplicable: "skip" },
      { key: c, version: targetVersion },
    ]);
    expect(
      await (await f.request("/api/processing-presets/" + preset.id)).json(),
    ).toMatchObject({
      dailyLimit: 10,
      plugin: { key: preset.plugin.key, version: targetVersion },
    });

    const incompatible = "3.0.0";
    f.app.plugins.register(
      definePlugin({
        ...pkg,
        id: plugin.pluginId,
        kind: "processor",
        version: incompatible,
        stages: {
          post_save: {
            configSchemaVersion: 1,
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
    const { token } = await issue(f, ["site:configuration", "site:secrets"]);
    const rejected = await call(f, token, "upgrade_plugin_config", {
      pluginId: plugin.pluginId,
      targetVersion: incompatible,
      keys: [b, preset.plugin.key],
    });
    expect(rejected.structuredContent?.results).toMatchObject([
      { key: b, status: "failed", code: "PLUGIN_UPGRADE_UNSUPPORTED" },
      {
        key: preset.plugin.key,
        status: "failed",
        code: "PLUGIN_UPGRADE_UNSUPPORTED",
      },
    ]);
  } finally {
    await f.close();
  }
});

test("MCP reports the saved pipeline state even for selected steps already on the target version", async () => {
  const f = await fixture();
  try {
    const unavailable = new Set<string>();
    const plugin = processors(f, unavailable);
    const step = { ...plugin, onNotApplicable: "skip" as const };
    const pipeline = await f.app.configuration.savePipeline({
      name: "Mixed versions",
      kind: "upload",
      steps: [
        { ...step, version: targetVersion },
        step,
        { ...step, enabledParams: ["old"] },
      ],
    });
    const keys = pipeline.steps.map((s) => s.key!);
    expect(pipeline.steps[0]!.ready).toBe(true);
    unavailable.add(keys[0]!);
    const upgrade = await agent(f, plugin.pluginId);
    const changed = await upgrade(keys);
    const saved = await f.app.configuration.pipeline(pipeline.id);
    expect(saved.steps).toMatchObject([
      { version: targetVersion, ready: false },
      { version: targetVersion, ready: true },
      { version: current, ready: true },
    ]);
    expect(changed.structuredContent?.results).toMatchObject([
      {
        key: keys[0],
        status: "initialization_failed",
        ready: false,
        version: targetVersion,
      },
      { key: keys[1], status: "updated", ready: true, version: targetVersion },
      { key: keys[2], status: "failed", code: "PARAMETERS_REMOVED" },
    ]);
  } finally {
    await f.close();
  }
});

test("MCP rejects removed parameters and detects owner edits between preview and save", async () => {
  const f = await fixture();
  try {
    const plugin = processors(f);
    const upgrade = await agent(f, plugin.pluginId);
    const chain = await f.app.configuration.savePipeline({
      name: "Auto",
      kind: "upload",
      steps: [{ ...plugin, enabledParams: ["old"], onNotApplicable: "abort" }],
    });
    const key = chain.steps[0]!.key!;
    const blocked = await upgrade([key]);
    expect(blocked.isError).toBe(true);
    expect(blocked.structuredContent?.results[0].fields).toContain("old");
    const updated = await f.app.configuration.savePipeline(
      {
        ...chain,
        expectedVersion: chain.configVersion,
        steps: chain.steps.map((s) => ({ ...s, enabledParams: [] })),
      },
      chain.id,
    );
    const preview = f.app.plugins.previewUpgrade.bind(f.app.plugins);
    const concurrent = spyOn(
      f.app.plugins,
      "previewUpgrade",
    ).mockImplementationOnce(async (id, v) => {
      const res = await preview(id, v);
      await f.app.configuration.savePipeline(
        {
          ...updated,
          name: "Concurrent change",
          expectedVersion: updated.configVersion,
        },
        chain.id,
      );
      return res;
    });
    const conflict = await upgrade([key]);
    concurrent.mockRestore();
    expect(conflict.isError).toBe(true);
    expect(conflict.structuredContent?.results[0]).toMatchObject({
      key,
      status: "failed",
      code: "CONFLICT",
    });
    expect(
      await (await f.request("/api/pipelines/" + chain.id)).json(),
    ).toMatchObject({
      name: "Concurrent change",
      steps: [{ key, version: current }],
    });
  } finally {
    await f.close();
  }
});

test("MCP paginates long plugin reference lists in step order, including uninstall conflicts", async () => {
  const f = await fixture();
  try {
    const plugin = processors(f);
    const steps = Array.from({ length: 26 }, () => ({
      ...plugin,
      enabledParams: [],
      onNotApplicable: "skip" as const,
    }));
    const chain = await f.app.configuration.savePipeline({
      name: "Many",
      kind: "upload",
      steps,
    });
    const { token } = await issue(f, ["site:plugins"]);
    const args = { kind: "plugin", id: plugin.pluginId, version: current };
    const blocked = await call(f, token, "uninstall_extension", args);
    expect(blocked.isError).toBe(true);
    expect(blocked.structuredContent).toMatchObject({
      referenceCount: 26,
      nextReferenceOffset: 25,
    });
    expect(blocked.structuredContent?.references).toHaveLength(25);
    const next = await call(f, token, "list_extensions", {
      ...args,
      detail: "references",
      referenceOffset: 25,
    });
    expect(next.structuredContent?.items[0]).toMatchObject({
      referenceCount: 26,
      nextReferenceOffset: null,
      references: [{ key: chain.steps[25]!.key, stepIndex: 25 }],
    });
  } finally {
    await f.close();
  }
});
