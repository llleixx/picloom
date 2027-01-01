import { expect, test } from "bun:test";
import {
  definePlugin,
  PluginError,
  type PostSavePlugin,
} from "@picloom/plugin-sdk";
import type { ProcessingPreset, ProcessingRun } from "../shared/processing";
import { hash } from "../src/core/auth";
import { fixture } from "./helpers";

type Fixture = Awaited<ReturnType<typeof fixture>>;
const runs = "/api/processing-runs";
const presets = "/api/processing-presets";
const secret = "service-token-do-not-return";

function register(
  f: Fixture,
  process: PostSavePlugin["process"],
  kind: "organize" | "transform" = "organize",
) {
  const plugin = definePlugin({
    id: "test.catalog-" + kind,
    version: "1.0.0",
    kind: "processor",
    defaultLocale: "en-US",
    messages: { "en-US": { "package.name": "Catalog helper" } },
    stages: {
      post_save: {
        configSchemaVersion: 1,
        configSchema: {
          type: "object",
          properties: { token: { type: "string", "x-sensitive": true } },
          required: ["token"],
          additionalProperties: false,
        },
        manual: {
          kind,
          direct: false,
          external: true,
          paramsSchema: {
            type: "object",
            properties: {
              subject: { type: "string", minLength: 1 },
              vocabulary: { type: "string" },
            },
            additionalProperties: false,
          },
        },
        async createInstance({ services }) {
          return {
            async process(input, context) {
              if ((await services.readSecrets()).token !== secret)
                throw new Error("The preset lost its credential");
              return process(input, context);
            },
          };
        },
      },
    },
  });
  f.app.plugins.register(plugin, { source: "external" });
  return {
    name: "Published catalog",
    plugin: {
      pluginId: plugin.manifest.id,
      version: plugin.manifest.version,
      config: {},
      secretEdits: { "/token": { action: "replace", value: secret } },
    },
    enabled: true,
    allowMembers: true,
    dailyLimit: 1,
    enabledParams: ["subject"],
    defaultParams: { subject: "fruit", vocabulary: "locked" },
  };
}

async function create(f: Fixture, data: ReturnType<typeof register>) {
  const response = await f.request(presets, "POST", data);
  expect(response.status).toBe(201);
  const preset = (await response.json()) as ProcessingPreset;
  expect(JSON.stringify(preset)).not.toContain(secret);
  return {
    type: "preset" as const,
    presetId: preset.id,
    configVersion: preset.configVersion,
  };
}

function request(
  source: Awaited<ReturnType<typeof create>>,
  ...fileIds: string[]
) {
  return {
    source,
    fileIds,
    requestId: crypto.randomUUID(),
    confirmedExternal: true,
  };
}

async function outcome(f: Fixture, response: Response, token?: string) {
  expect(response.status).toBe(202);
  const { id } = await response.json();
  await f.app.files.sweep();
  const progress = await f.request(runs + "/" + id, "GET", undefined, token);
  expect(progress.status).toBe(200);
  return (await progress.json()) as ProcessingRun;
}

async function member(f: Fixture) {
  const username = "curator",
    password = "example-password";
  const added = await f.request("/api/users", "POST", {
    username,
    password,
    role: "member",
    profileIds: [f.profileId],
  });
  expect(added.status).toBe(201);
  const login = await f.app.auth.login(username, password, "local");
  const identity = await f.app.db.read((r) =>
    f.app.auth.verify(r, "session", hash(login.secret)),
  );
  const { token } = await f.app.auth.token(identity, "work", null, null, [
    "files:read",
    "files:upload",
    "files:delete",
    "files:organize",
    "files:process",
  ]);
  return token;
}

test("copying a saved step keeps its secrets private and leaves the preset disabled", async () => {
  const f = await fixture();
  try {
    const { plugin } = register(f, async () => ({ status: "pass" }));
    const pipeline = await f.request("/api/pipelines", "POST", {
      name: "Catalog",
      kind: "post_save",
      steps: [plugin],
    });
    expect(pipeline.status).toBe(201);
    const { id, steps } = await pipeline.json();
    const copy = await f.request(presets + "/from-step", "POST", {
      pipelineId: id,
      stepId: steps[0].key,
      name: "Copy",
    });
    expect(copy.status).toBe(201);
    const preset = await copy.json();
    expect(preset).toMatchObject({
      enabled: false,
      allowMembers: false,
      enabledParams: [],
      defaultParams: {},
      plugin: { secretPresence: { "/token": true } },
    });
    expect(JSON.stringify(preset)).not.toContain(secret);
  } finally {
    await f.close();
  }
});

test("published presets expose only allowed fields and count actual external calls per member", async () => {
  const f = await fixture();
  try {
    const token = await member(f);
    const [a, b] = await Promise.all([f.upload(token), f.upload(token)]);
    const first = (await a.json()).id,
      second = (await b.json()).id;
    const foreign = (await (await f.upload()).json()).id;
    await f.app.files.sweep();
    const calls: unknown[] = [];
    const data = register(f, async (input, ctx) => {
      calls.push(input.manual?.params);
      const tag = await ctx.organization.ensureTag({ name: "pear" });
      const collection = await ctx.organization.ensureCollection({
        name: "Orchard",
      });
      return {
        status: "pass",
        organization: { tagIds: [tag.id], collectionIds: [collection.id] },
        details: { note: "admin only" },
      };
    });
    expect(
      (await f.request(presets, "POST", { ...data, dailyLimit: null })).status,
    ).toBe(400);
    const source = await create(f, data);
    const hidden = await create(f, {
      ...data,
      name: "Private",
      allowMembers: false,
    });
    const api = (path: string, body?: unknown) =>
      f.request(path, body ? "POST" : "GET", body, token);
    const options = await (await api("/api/processing-options")).json();
    expect(options).toMatchObject([
      { source, defaultParams: { subject: "fruit" } },
    ]);
    expect(options).toHaveLength(1);
    expect(Object.keys(options[0].paramsSchema.properties)).toEqual([
      "subject",
    ]);
    expect(JSON.stringify(options)).not.toContain(secret);
    expect(JSON.stringify(options)).not.toContain("locked");
    expect((await api(presets)).status).toBe(403);
    expect((await api(runs, request(hidden, first))).status).toBe(403);
    const body = {
      ...request(source, first, second),
      params: { subject: "pear" },
    };
    for (const params of [
      { vocabulary: "changed" },
      { subject: 1 },
      { token: secret },
    ])
      expect((await api(runs, { ...body, params })).status).toBe(400);
    expect((await api(runs, request(source, foreign))).status).toBe(404);
    expect(calls).toEqual([]);
    const result = await outcome(f, await api(runs, body), token);
    expect(result.status).toBe("partial");
    expect(result.items.map((i) => i.error)).toContain("PROCESSING_LIMIT");
    for (const item of result.items) {
      const path = runs + "?fileId=" + item.fileId;
      const { items, total } = await (await api(path)).json();
      expect(total).toBe(1);
      expect(items[0]).toMatchObject({
        id: result.id,
        status: "partial",
        itemCount: 2,
      });
      expect(items[0].matchedItems).toEqual([
        { id: item.id, status: item.status },
      ]);
      expect((await (await f.request(path)).json()).total).toBe(0);
    }
    const success = result.items.find((i) => i.status === "success")!;
    const file = await (await api("/api/files/" + success.fileId)).json();
    expect(file.tags).toMatchObject([{ name: "pear" }]);
    expect(file.collections).toMatchObject([{ name: "Orchard" }]);
    expect(JSON.stringify(result)).not.toContain("admin only");
    expect(JSON.stringify(result)).not.toContain(secret);
    expect((await (await api(runs, body)).json()).id).toBe(result.id);
    expect(
      (await api(runs, { ...body, params: { subject: "banana" } })).status,
    ).toBe(409);
    expect((await f.request(runs + "/" + result.id)).status).toBe(404);
    const exhausted = await outcome(
      f,
      await api(runs, request(source, first)),
      token,
    );
    expect(exhausted.items[0]?.error).toBe("PROCESSING_LIMIT");
    expect(calls).toEqual([{ subject: "pear", vocabulary: "locked" }]);
  } finally {
    await f.close();
  }
});

test("organization requires the correct scopes and an explicit retry after external errors", async () => {
  const f = await fixture();
  try {
    const calls: string[] = [];
    const source = await create(
      f,
      register(f, async (input, ctx) => {
        calls.push(input.operationId);
        const tag = await ctx.organization.ensureTag({ name: "staged" });
        if (calls.length === 1)
          throw new PluginError("NETWORK", "Ambiguous response", {
            retryable: true,
          });
        return { status: "pass", organization: { tagIds: [tag.id] } };
      }),
    );
    const { id } = await (await f.upload()).json();
    await f.app.files.sweep();
    const body = request(source, id);
    for (const scopes of [
      ["site:files"],
      ["files:read", "files:organize"],
      ["files:read", "files:process"],
    ]) {
      const issued = await f.request("/api/tokens", "POST", {
        name: "restricted",
        scopes,
      });
      expect(issued.status).toBe(201);
      const denied = await f.request(
        runs,
        "POST",
        body,
        (await issued.json()).token,
      );
      expect(denied.status).toBe(403);
    }
    expect(
      (await f.request(runs, "POST", { ...body, confirmedExternal: false }))
        .status,
    ).toBe(400);
    const failed = await outcome(f, await f.request(runs, "POST", body));
    expect(failed.items[0]).toMatchObject({
      status: "failed",
      error: "PLUGIN_NETWORK",
    });
    expect(await (await f.request("/api/tags")).json()).toEqual([]);
    expect(calls).toHaveLength(1);
    const retry = runs + "/" + failed.id + "/retry";
    const itemIds = [failed.items[0]!.id];
    expect((await f.request(retry, "POST", { itemIds })).status).toBe(400);
    const succeeded = await outcome(
      f,
      await f.request(retry, "POST", { itemIds, confirmedExternal: true }),
    );
    expect(succeeded.items[0]?.status).toBe("success");
    expect(calls).toEqual([calls[0]!, calls[0]!]);
    expect(
      (await (await f.request("/api/files/" + id)).json()).tags,
    ).toMatchObject([{ name: "staged" }]);
  } finally {
    await f.close();
  }
});

test("queued work rejects a changed preset and new requests can use its replacement", async () => {
  const f = await fixture();
  try {
    const { id } = await (await f.upload()).json();
    await f.app.files.sweep();
    const calls: unknown[] = [];
    const data = register(f, async (input) => {
      calls.push(input.manual?.params);
      return { status: "pass", details: { note: "updated" } };
    });
    const source = await create(f, data);
    await f.app.files.tasks.pause();
    const pending = await f.request(runs, "POST", request(source, id));
    const saved = await f.request(presets + "/" + source.presetId, "PUT", {
      ...data,
      defaultParams: { subject: "updated" },
      expectedVersion: source.configVersion,
    });
    expect(saved.status).toBe(200);
    const { configVersion } = await saved.json();
    f.app.files.tasks.resume();
    const stale = await outcome(f, pending);
    expect(stale.items[0]).toMatchObject({
      status: "failed",
      error: "PROCESSING_CHANGED",
    });
    expect(calls).toEqual([]);
    const current = await outcome(
      f,
      await f.request(runs, "POST", request({ ...source, configVersion }, id)),
    );
    expect(current.items[0]).toMatchObject({
      status: "success",
      details: { note: "updated" },
    });
    expect(calls).toEqual([{ subject: "updated" }]);
  } finally {
    await f.close();
  }
});

test("manual processors cannot escalate their declared effects or publish partial category changes", async () => {
  const f = await fixture();
  try {
    const { id } = await (await f.upload()).json();
    await f.app.files.sweep();
    const source = await create(
      f,
      register(f, async (input, ctx) => {
        const tag = await ctx.organization.ensureTag({ name: "forbidden" });
        const status = input.manual?.params.subject;
        if (status === "unsupported")
          throw new PluginError("UNSUPPORTED", "Unsupported image");
        if (status === "delete" || status === "block")
          return { status, organization: { tagIds: [tag.id] } };
        return { status: "replace", output: await input.writeOutput(f.png) };
      }),
    );
    const transform = await create(
      f,
      register(
        f,
        async (input, ctx) => {
          if (input.manual?.params.subject === "write")
            await ctx.organization.ensureTag({ name: "forbidden" });
          return { status: "pass", organization: { tagIds: [] } };
        },
        "transform",
      ),
    );
    const skipped = await outcome(
      f,
      await f.request(runs, "POST", {
        ...request(source, id),
        params: { subject: "unsupported" },
      }),
    );
    expect(skipped.items[0]).toMatchObject({
      status: "skipped",
      error: "PLUGIN_UNSUPPORTED",
    });
    expect(await (await f.request("/api/tags")).json()).toEqual([]);
    for (const subject of ["delete", "block", "replace", "organize", "write"]) {
      const target = ["organize", "write"].includes(subject)
        ? transform
        : source;
      const result = await outcome(
        f,
        await f.request(runs, "POST", {
          ...request(target, id),
          params: { subject },
        }),
      );
      expect(result.items[0]).toMatchObject({
        status: "failed",
        error: subject === "write" ? "FORBIDDEN" : "PLUGIN_RESULT",
      });
      expect((await (await f.request("/api/files/" + id)).json()).status).toBe(
        "ready",
      );
      expect(await (await f.request("/api/tags")).json()).toEqual([]);
    }
  } finally {
    await f.close();
  }
});

test("manual organization preserves concurrent edits and reuses categories created during processing", async () => {
  const f = await fixture();
  try {
    const { id } = await (await f.upload()).json();
    await f.app.files.sweep();
    let created = "";
    const source = await create(
      f,
      register(f, async (input, ctx) => {
        const name = String(input.manual?.params.subject);
        const proposed = await ctx.organization.ensureTag({ name });
        const edited = await f.request("/api/tags", "POST", {
          name: name === "stale" ? "manual" : name,
        });
        created = (await edited.json()).id;
        if (name === "stale")
          await f.request("/api/files/batch-tags", "POST", {
            ids: [id],
            add: [created],
          });
        return { status: "pass", organization: { tagIds: [proposed.id] } };
      }),
    );
    const run = async (subject: string) =>
      outcome(
        f,
        await f.request(runs, "POST", {
          ...request(source, id),
          params: { subject },
        }),
      );
    const before = await run("stale");
    expect(before.items[0]).toMatchObject({
      status: "failed",
      error: "CONFLICT",
    });
    expect(await (await f.request("/api/tags")).json()).toMatchObject([
      { name: "manual" },
    ]);
    expect(
      (await (await f.request("/api/files/" + id)).json()).tags,
    ).toMatchObject([{ id: created }]);
    const after = await run("match");
    expect(after.items[0]).toMatchObject({
      status: "success",
      organization: { tagIds: [created] },
    });
    expect(
      (await (await f.request("/api/files/" + id)).json()).tags,
    ).toMatchObject([{ id: created }]);
  } finally {
    await f.close();
  }
});

test("member transforms charge on invocation, keep defaults private, and publish without a second charge", async () => {
  const f = await fixture();
  try {
    const token = await member(f);
    const file = await (await f.upload(token)).json();
    await f.app.files.sweep();
    const response = await f.request(presets, "POST", {
      name: "Resize",
      plugin: { pluginId: "builtin.sharp", version: "1.0.0", config: {} },
      enabled: true,
      allowMembers: true,
      dailyLimit: 1,
      enabledParams: ["w"],
      defaultParams: { format: "webp", w: 14 },
    });
    expect(response.status).toBe(201);
    const [option] = await (
      await f.request("/api/processing-options", "GET", undefined, token)
    ).json();
    expect(option.defaultParams).toEqual({ w: 14 });
    expect(JSON.stringify(option)).not.toContain("params.format.label");
    const run = async () =>
      outcome(
        f,
        await f.request(runs, "POST", request(option.source, file.id), token),
        token,
      );
    const budget = f.app.config.uploadTempBytes;
    f.app.config.uploadTempBytes = 1;
    expect((await run()).items[0]?.error).toBe("TEMP_CAPACITY");
    f.app.config.uploadTempBytes = budget;
    const preview = await run();
    expect(preview.preview).toMatchObject({
      width: 14,
      mimeType: "image/webp",
    });
    expect((await run()).items[0]?.error).toBe("PROCESSING_LIMIT");
    const done = await outcome(
      f,
      await f.request(runs + "/" + preview.id + "/confirm", "POST", {}, token),
      token,
    );
    expect(done.status).toBe("success");
  } finally {
    await f.close();
  }
});
