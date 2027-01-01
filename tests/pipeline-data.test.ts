import {
  definePlugin,
  type ConfigSchema,
  type ParamsSchema,
  type PipelineContext,
  type Config,
  type Json,
} from "@picloom/plugin-sdk";
import { test, expect } from "bun:test";
import { pipelineData } from "../src/core/pipeline-data";
import { fixture } from "./helpers";

test("execution data copies JSON values and enforces a total size limit", () => {
  const data = pipelineData(),
    value = { items: [1] };
  data.set("example", value);
  value.items.push(2);
  const read = data.get("example") as typeof value;
  read.items.push(3);
  expect(data.get("example")).toEqual({ items: [1] });
  expect(() => data.set("large", "x".repeat(256 * 1024))).toThrow();
  expect(data.get("large")).toBeUndefined();
  expect(() => data.set("bad", NaN)).toThrow();
  expect(pipelineData().get("example")).toBeUndefined();
  for (const value of [
    new Date(),
    new Map(),
    Object.defineProperty({}, "toJSON", { value: () => "converted" }),
    new Set(),
    new Uint8Array(1),
    new (class Value {
      n = 1;
    })(),
    { nested: new Date() },
    {
      toJSON() {
        throw new Error("must not run");
      },
    },
  ])
    expect(() => data.set("example", value as unknown as Json)).toThrow(
      "Expected JSON pipeline data",
    );
  expect(data.get("example")).toEqual({ items: [1] });
  data.set(
    "null-prototype",
    Object.assign(Object.create(null), { valid: true }),
  );
  expect(data.get("null-prototype")).toEqual({ valid: true });
});

test("all stages share data within an attempt; failed actions release sources and retained steps keep identity", async () => {
  let pauseBeforePublish = false;
  const f = await fixture({
    beforePublish: async () => {
      if (pauseBeforePublish) await f.app.files.tasks.pause();
    },
  });
  let fail = true;
  const calls: string[] = [];
  const schema = {
    type: "object",
    properties: { role: { type: "string", enum: ["produce", "consume"] } },
    required: ["role"],
  } as const satisfies ConfigSchema<"package.name">;
  const run = (stage: string, role: string, ctx: PipelineContext) => {
    calls.push(stage + ":" + role);
    if (role === "produce") {
      expect(ctx.data.get("example")).toBeUndefined();
      ctx.data.set("example", { value: 7 });
    } else {
      expect(ctx.data.get("example")).toEqual({ value: 7 });
      if (stage === "post_save" && fail)
        throw Object.assign(new Error("sensitive-error-detail"), {
          name: "PluginError",
          code: "EXTERNAL_PRIVATE_CODE",
          retryable: false,
        });
    }
  };
  const transform = (stage: string) => ({
    configSchemaVersion: 1,
    configSchema: schema,
    paramsSchema: {
      type: "object",
      properties: { run: { type: "boolean" }, hidden: { type: "integer" } },
    } as const satisfies ParamsSchema<"package.name">,
    async createInstance({ config }: { config: Readonly<Config> }) {
      return {
        async process(_input: unknown, ctx: PipelineContext) {
          expect("writeOutput" in (_input as object)).toBe(true);
          expect("set" in ctx.data).toBe(true);
          run(stage, String(config.role), ctx);
          return { status: "pass" as const };
        },
      };
    },
  });
  const def = definePlugin({
    defaultLocale: "en-US",
    messages: { "en-US": { "package.name": "Data" } },
    id: "test.data",
    version: "1.0.0",
    apiVersion: 1,
    kind: "processor",
    stages: {
      upload: transform("upload"),
      access: transform("access"),
      post_save: {
        configSchemaVersion: 1,
        configSchema: schema,
        async createInstance({ config }: { config: Readonly<Config> }) {
          return {
            async process(_input: unknown, ctx: PipelineContext) {
              run("post_save", String(config.role), ctx);
              return { status: "pass" as const };
            },
          };
        },
      },
    },
  });
  try {
    f.app.plugins.register(def, { source: "external" });
    const steps = (action = false) =>
      ["produce", "consume"].map((role) => ({
        pluginId: def.manifest.id,
        version: "1.0.0",
        config: { role },
        ...(action
          ? {}
          : { onNotApplicable: "abort" as const, enabledParams: ["run"] }),
      }));
    const upload = await f.app.configuration.savePipeline({
      name: "Upload data",
      kind: "upload",
      steps: steps(),
    });
    let post = await f.app.configuration.savePipeline({
      name: "Post data",
      kind: "post_save",
      steps: steps(true),
    });
    const before = await f.app.db.read((r) => r.steps(post.id));
    post = await f.app.configuration.savePipeline(
      { ...post, name: "Edited", expectedVersion: post.configVersion },
      post.id,
    );
    expect(
      (await f.app.db.read((r) => r.steps(post.id))).map((s) => s.id),
    ).toEqual(before.map((s) => s.id));
    post = await f.app.configuration.savePipeline(
      {
        ...post,
        steps: [...post.steps].reverse(),
        expectedVersion: post.configVersion,
      },
      post.id,
    );
    expect(
      (await f.app.db.read((r) => r.steps(post.id))).map((s) => s.id),
    ).toEqual(before.map((s) => s.id).reverse());
    post = await f.app.configuration.savePipeline(
      {
        ...post,
        steps: [...post.steps].reverse(),
        expectedVersion: post.configVersion,
      },
      post.id,
    );
    const access = (await f.app.configuration.pipelines()).find(
      (p) => p.kind === "access",
    )!;
    await f.app.configuration.savePipeline(
      { ...access, steps: steps(), expectedVersion: access.configVersion },
      access.id,
    );
    let profile = await f.app.configuration.profileEditor(f.profileId);
    profile = await f.app.configuration.saveProfileEditor(
      {
        ...profile,
        uploadPipelineId: upload.id,
        postSavePipelineId: post.id,
        expectedVersion: profile.configVersion,
      },
      profile.id,
    );
    const uploadToken = await (
      await f.request("/api/tokens", "POST", {
        name: "parameters",
        scopes: ["files:upload"],
        profileIds: [profile.id],
      })
    ).json();
    const groups = await (
      await f.request(
        `/api/upload-profiles/${profile.id}/parameters`,
        "GET",
        undefined,
        uploadToken.token,
      )
    ).json();
    expect(groups).toHaveLength(2);
    for (const [stepIndex, group] of groups.entries()) {
      expect(group).toMatchObject({
        stage: "upload",
        stepIndex,
        plugin: { id: def.manifest.id },
      });
      expect(group.paramsSchema.properties).toEqual({
        run: { type: "boolean" },
      });
      expect(group).not.toHaveProperty("config");
    }
    const file = await (await f.upload()).json();
    const path = new URL(file.url).pathname;
    await (await f.request(path + "?run=true")).arrayBuffer();
    await f.app.files.sweep();
    const tasks = (await f.app.db.read((r) => r.tasks(file.id))).filter(
      (t) => t.kind === "action",
    );
    expect(tasks).toHaveLength(1);
    expect(tasks[0]!.status).toBe("failed");
    const operations = await (
      await f.request(`/api/files/${file.id}/operations`)
    ).json();
    expect(
      operations.tasks.find((t: { kind: string }) => t.kind === "action"),
    ).toMatchObject({
      error: "PLUGIN_FAILED",
      failedStep: { id: before[1]!.id, name: "Data" },
    });
    expect(JSON.stringify(operations)).not.toContain("sensitive-error-detail");
    fail = false;
    await f.app.files.tasks.retry(tasks[0]!.id);
    await f.app.files.sweep();
    expect(calls.filter((call) => call.startsWith("upload:"))).toEqual([
      "upload:produce",
      "upload:consume",
    ]);
    expect(calls.filter((call) => call.startsWith("access:"))).toEqual([
      "access:produce",
      "access:consume",
    ]);
    expect(calls.filter((call) => call.startsWith("post_save:"))).toEqual([
      "post_save:produce",
      "post_save:consume",
      "post_save:produce",
      "post_save:consume",
    ]);
    expect((await f.app.db.read((r) => r.file(file.id)))!.temp_path).toBeNull();
    pauseBeforePublish = true;
    const another = await (await f.upload()).json();
    await f.app.configuration.saveProfileEditor(
      {
        ...profile,
        postSavePipelineId: null,
        expectedVersion: profile.configVersion,
      },
      profile.id,
    );
    await f.app.configuration.deletePipeline(post.id);
    f.app.files.tasks.resume();
    await f.app.files.sweep();
    const missing = await (
      await f.request(`/api/files/${another.id}/operations`)
    ).json();
    expect(
      missing.tasks.find((t: { kind: string }) => t.kind === "action"),
    ).toMatchObject({ error: "PIPELINE_MISSING", pipelineId: null });
  } finally {
    await f.close();
  }
});
