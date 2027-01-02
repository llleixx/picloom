import { expect, test } from "bun:test";
import { definePlugin, PluginError } from "@picloom/plugin-sdk";
import { hash } from "../src/core/auth";
import { fixture } from "./helpers";
import { call, issue, rpc, type Fixture } from "./mcp-helpers";

const sharp = { type: "plugin", pluginId: "builtin.sharp", version: "1.0.0" };
async function uploaded(f: Fixture) {
  const file = await (await f.upload()).json();
  await f.app.files.sweep();
  return file as { id: string; url: string };
}

test("MCP transformations use a private sample, preserve links and report partial results", async () => {
  const f = await fixture();
  try {
    const { token } = await issue(f, ["site:files", "site:processing"]);
    const invoke = (name: string, args: Record<string, unknown> = {}) =>
      call(f, token, name, args);
    const [a, b] = [await uploaded(f), await uploaded(f)];
    const options = await invoke("list_processing_options", { limit: 1 });
    expect(options.structuredContent).toMatchObject({ nextOffset: 1 });
    expect(JSON.stringify(options.structuredContent)).not.toContain(
      "paramsSchema",
    );
    const detail = await invoke("list_processing_options", { source: sharp });
    expect(detail.structuredContent.items[0]).toMatchObject({
      source: sharp,
      kind: "transform",
      external: false,
      paramsSchema: { properties: { w: { type: "integer" } } },
    });
    const args = {
      source: sharp,
      requestId: "batch-1",
      fileIds: [a.id, "missing"],
      params: { w: 16, format: "webp" },
    };
    const run = await invoke("start_processing", args);
    expect(run.isError).not.toBe(true);
    expect(run.structuredContent.requestId).toBeString();
    expect(run.structuredContent.requestId).not.toBe(args.requestId);
    expect(run.structuredContent.status).toBe("pending");
    const id = run.structuredContent.id;
    await f.app.files.sweep();
    const metadata = await invoke("get_processing_run", { id });
    expect(metadata.content).toHaveLength(1);
    expect(metadata.structuredContent).toMatchObject({
      status: "preview",
      confirmed: false,
      preview: { width: 16, mimeType: "image/webp" },
    });
    const preview = await invoke("get_processing_run", { id, preview: true });
    expect(preview.content[1]).toMatchObject({
      type: "image",
      mimeType: "image/webp",
    });
    expect((await invoke("start_processing", args)).structuredContent.id).toBe(
      id,
    );
    expect(
      (await invoke("start_processing", { ...args, params: { w: 17 } }))
        .isError,
    ).toBe(true);
    expect(
      (await invoke("confirm_processing", { id })).structuredContent.confirmed,
    ).toBe(true);
    await f.app.files.sweep();
    const done = await invoke("get_processing_run", { id, preview: true });
    expect(done.content).toHaveLength(1);
    expect(done.structuredContent).toMatchObject({
      status: "partial",
      items: [
        { fileId: a.id, status: "success" },
        { fileId: "missing", status: "failed", error: "NOT_FOUND" },
      ],
    });
    const currentFileId = done.structuredContent.items[0].currentFileId;
    expect(currentFileId).not.toBe(a.id);
    expect(
      (await (await f.request("/api/files/" + currentFileId)).json()).url,
    ).toBe(a.url);
    const history = await invoke("list_processing_runs", {
      fileId: currentFileId,
    });
    expect(history.structuredContent).toMatchObject({
      total: 1,
      nextOffset: null,
      items: [{ id, matchedItems: [{ status: "success" }] }],
    });
    const next = await invoke("start_processing", {
      ...args,
      requestId: "batch-2",
      fileIds: [b.id],
      approvedRunId: id,
    });
    expect(next.structuredContent.confirmed).toBe(true);
    await f.app.files.sweep();
    expect(
      (await invoke("get_processing_run", { id: next.structuredContent.id }))
        .structuredContent.status,
    ).toBe("success");
    expect(
      (await invoke("list_processing_runs", { limit: 1 })).structuredContent,
    ).toMatchObject({ total: 2, nextOffset: 1 });
  } finally {
    await f.close();
  }
});

test("MCP cancellation and expiry discard only the preview; invalid inputs do not schedule work", async () => {
  const f = await fixture();
  try {
    const { token } = await issue(f, ["site:files", "site:processing"]);
    const image = await uploaded(f);
    const args = {
      source: sharp,
      requestId: "pending",
      fileIds: [image.id],
      params: { w: 12 },
    };
    for (const [params, path] of [
      [{ "new/key~": 1 }, "/params/new~1key~0"],
      [{ w: "12" }, "/params/w"],
      [{ format: "x".repeat(8192) }, "/params"],
    ] as const) {
      const body = { ...args, params };
      const error = { code: "INVALID_PARAMS", fields: [{ path }] };
      const rest = await f.request("/api/processing-runs", "POST", body, token);
      expect(rest.status).toBe(400);
      expect((await rest.json()).error).toMatchObject(error);
      expect(await call(f, token, "start_processing", body)).toMatchObject({
        isError: true,
        structuredContent: error,
      });
    }
    for (const invalid of [
      { fileIds: [image.id, image.id] },
      {
        params: Object.fromEntries(
          Array.from({ length: 65 }, (_, n) => [String(n), 1]),
        ),
      },
      { confirmedExternal: false },
    ])
      expect(
        (await call(f, token, "start_processing", { ...args, ...invalid }))
          .isError,
      ).toBe(true);
    const run = await call(f, token, "start_processing", args);
    await f.app.files.sweep();
    const id = run.structuredContent.id;
    expect(
      (await call(f, token, "cancel_processing", { id })).structuredContent
        .status,
    ).toBe("cancelled");
    const another = await call(f, token, "start_processing", {
      ...args,
      requestId: "expire",
    });
    await f.app.files.sweep();
    await f.restart();
    const expired = { id: another.structuredContent.id };
    expect(
      (
        await call(f, token, "get_processing_run", {
          ...expired,
          preview: true,
        })
      ).structuredContent.status,
    ).toBe("expired");
    expect((await call(f, token, "confirm_processing", expired)).isError).toBe(
      true,
    );
    expect((await f.request("/api/files/" + image.id)).ok).toBe(true);
  } finally {
    await f.close();
  }
});

test("MCP external organization limits discovery, deduplicates create and retries only failed item IDs", async () => {
  const f = await fixture();
  try {
    const { token } = await issue(f, [
      "files:read",
      "files:process",
      "files:organize",
    ]);
    const image = await uploaded(f);
    const invoke = (name: string, args: Record<string, unknown> = {}) =>
      call(f, token, name, args);
    expect(
      (await invoke("list_processing_options")).structuredContent.items,
    ).toEqual([]);
    const tools = (await rpc(f, token, "tools/list")).tools;
    const calls: string[] = [];
    f.app.plugins.register(
      definePlugin({
        id: "test.organizer",
        kind: "processor",
        version: "1.0.0",
        defaultLocale: "en",
        messages: { en: { "package.name": "Organizer" } },
        stages: {
          post_save: {
            configSchemaVersion: 1,
            manual: {
              kind: "organize",
              direct: false,
              external: true,
              paramsSchema: {
                type: "object",
                properties: {
                  label: { type: "string" },
                  hidden: { type: "string" },
                },
              },
            },
            async createInstance() {
              return {
                async process(input) {
                  calls.push(input.operationId);
                  if (calls.length === 1)
                    throw new PluginError("NETWORK", "sensitive error", {
                      retryable: true,
                    });
                  return {
                    status: "pass",
                    details: { internal: "not for MCP" },
                  };
                },
              };
            },
          },
        },
      }),
      { source: "external" },
    );
    const preset = {
      name: "Organizer",
      plugin: { pluginId: "test.organizer", version: "1.0.0", config: {} },
      enabled: true,
      allowMembers: true,
      dailyLimit: 10,
      enabledParams: ["label"],
      defaultParams: { label: "public", hidden: "internal value" },
    };
    const invalidPreset = await f.request("/api/processing-presets", "POST", {
      ...preset,
      defaultParams: { label: false },
    });
    expect(invalidPreset.status).toBe(400);
    expect((await invalidPreset.json()).error).toMatchObject({
      code: "INVALID_PARAMS",
      fields: [{ path: "/defaultParams/label" }],
    });
    const created = await f.request("/api/processing-presets", "POST", preset);
    expect(created.status).toBe(201);
    const { id: presetId, configVersion } = await created.json();
    const source = { type: "preset", presetId, configVersion };
    for (let i = 0; i < 10; i++) {
      const added = await f.request("/api/processing-presets", "POST", {
        ...preset,
        name: "Organizer " + i,
      });
      expect(added.status).toBe(201);
    }
    expect((await rpc(f, token, "tools/list")).tools).toEqual(tools);
    const first = (await invoke("list_processing_options")).structuredContent;
    expect(first).toMatchObject({ total: 11, nextOffset: 10 });
    const last = (
      await invoke("list_processing_options", { offset: first.nextOffset })
    ).structuredContent;
    expect(last.items).toHaveLength(1);
    expect(last.nextOffset).toBeNull();
    const option = await invoke("list_processing_options", { source });
    expect(option.structuredContent.items[0]).toMatchObject({
      source,
      external: true,
      defaultParams: { label: "public" },
    });
    expect(JSON.stringify(option)).not.toContain("internal value");
    const missing = {
      source,
      fileIds: ["missing-1", "missing-2"],
      requestId: "absent",
    };
    const rejected = await invoke("start_processing", missing);
    expect(rejected.isError).toBe(true);
    expect(rejected.structuredContent).toMatchObject({
      status: "failed",
      items: [{ error: "NOT_FOUND" }, { error: "NOT_FOUND" }],
    });
    const failedRunId = rejected.structuredContent.id;
    expect(rejected.structuredContent.requestId).toBeString();
    expect(rejected.structuredContent.next).toContain("items[].id");
    expect(await invoke("start_processing", missing)).toMatchObject({
      isError: true,
      structuredContent: { id: failedRunId },
    });
    const inspected = await invoke("get_processing_run", { id: failedRunId });
    expect(inspected.isError).not.toBe(true);
    expect(inspected.structuredContent.status).toBe("failed");
    expect(calls).toHaveLength(0);
    const args = { source, fileIds: [image.id], requestId: "external" };
    const run = await invoke("start_processing", args);
    expect(run.structuredContent).toMatchObject({
      confirmed: true,
      external: true,
    });
    const id = run.structuredContent.id;
    await f.app.files.sweep();
    const failed = await invoke("get_processing_run", { id });
    expect(failed.structuredContent.items[0]).toMatchObject({
      status: "failed",
      error: "PLUGIN_NETWORK",
    });
    expect(JSON.stringify(failed)).not.toContain("sensitive error");
    expect((await invoke("start_processing", args)).structuredContent.id).toBe(
      id,
    );
    await f.app.files.sweep();
    expect(calls).toHaveLength(1);
    const retry = { id, itemIds: [failed.structuredContent.items[0].id] };
    expect(
      (await invoke("retry_processing_items", { id, itemIds: [image.id] }))
        .isError,
    ).toBe(true);
    expect(
      (await invoke("retry_processing_items", retry)).structuredContent.items[0]
        .status,
    ).toBe("pending");
    await f.app.files.sweep();
    expect((await invoke("retry_processing_items", retry)).isError).toBe(true);
    expect(
      (await invoke("get_processing_run", { id })).structuredContent.status,
    ).toBe("success");
    expect(calls).toEqual([calls[0]!, calls[0]!]);
    const changed = await f.request(
      "/api/processing-presets/" + presetId,
      "PUT",
      { ...preset, expectedVersion: configVersion },
    );
    expect(changed.status).toBe(200);
    expect(
      (await invoke("start_processing", { ...args, requestId: "stale" }))
        .isError,
    ).toBe(true);
    expect((await invoke("list_processing_options", { source })).isError).toBe(
      true,
    );
  } finally {
    await f.close();
  }
});

test("MCP isolates processing history by actor and rechecks a revoked token before execution", async () => {
  const f = await fixture();
  try {
    const image = await uploaded(f);
    const scopes = ["site:files", "site:processing"] as const;
    const actor = await issue(f, scopes);
    const observer = await issue(f, scopes);
    const username = "curator",
      password = "example-password";
    expect(
      (
        await f.request("/api/users", "POST", {
          username,
          password,
          role: "admin",
        })
      ).status,
    ).toBe(201);
    const login = await f.app.auth.login(username, password, "local");
    const identity = await f.app.db.read((r) =>
      f.app.auth.verify(r, "session", hash(login.secret)),
    );
    const other = await f.app.auth.token(identity, "work", null, null, [
      ...scopes,
    ]);

    await f.app.files.tasks.pause();
    const {
      structuredContent: { id },
    } = await call(f, actor.token, "start_processing", {
      source: sharp,
      requestId: "revoked",
      fileIds: [image.id, "missing"],
      params: { w: 16 },
    });
    const background = await call(f, actor.token, "get_image_operations", {
      id: image.id,
    });
    expect(
      background.structuredContent.tasks.some(
        (item: { status: string }) => item.status === "pending",
      ),
    ).toBe(false);
    expect(
      (await call(f, other.token, "list_processing_runs")).structuredContent
        .total,
    ).toBe(0);
    for (const name of ["get_processing_run", "cancel_processing"])
      expect(await call(f, other.token, name, { id })).toMatchObject({
        isError: true,
        structuredContent: { code: "NOT_FOUND" },
      });
    expect((await f.request("/api/tokens/" + actor.id, "DELETE")).ok).toBe(
      true,
    );
    f.app.files.tasks.resume();
    await f.app.files.sweep();
    const failed = await call(f, observer.token, "get_processing_run", {
      id,
      preview: true,
    });
    expect(failed.structuredContent).toMatchObject({
      status: "failed",
      items: [
        { status: "failed", error: "UNAUTHORIZED" },
        { status: "failed", error: "NOT_FOUND" },
      ],
    });
    expect(failed.content).toHaveLength(1);
    const [sample, otherItem] = failed.structuredContent.items;
    const retry = (itemId: string) =>
      call(f, observer.token, "retry_processing_items", {
        id,
        itemIds: [itemId],
      });
    expect(await retry(otherItem.id)).toMatchObject({
      isError: true,
      structuredContent: { code: "CONFLICT" },
    });
    expect((await retry(sample.id)).structuredContent.status).toBe("pending");
    await f.app.files.sweep();
    const recovered = await call(f, observer.token, "get_processing_run", {
      id,
      preview: true,
    });
    expect(recovered.structuredContent).toMatchObject({
      status: "preview",
      confirmed: false,
    });
    expect(recovered.content[1].type).toBe("image");
  } finally {
    await f.close();
  }
});

test("MCP cancellation leaves the running item alone and stops waiting items", async () => {
  const f = await fixture();
  const entered = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  try {
    const { token } = await issue(f, ["site:files", "site:processing"]);
    const files = [await uploaded(f), await uploaded(f)];
    f.app.plugins.register(
      definePlugin({
        id: "test.wait",
        kind: "processor",
        version: "1.0.0",
        defaultLocale: "en",
        messages: { en: { "package.name": "Waiting transform" } },
        stages: {
          post_save: {
            configSchemaVersion: 1,
            manual: {
              kind: "transform",
              direct: true,
              external: false,
              paramsSchema: { type: "object", properties: {} },
            },
            async createInstance() {
              return {
                async process() {
                  entered.resolve();
                  await finish.promise;
                  return { status: "pass" };
                },
              };
            },
          },
        },
      }),
      { source: "external" },
    );
    const run = await call(f, token, "start_processing", {
      source: { ...sharp, pluginId: "test.wait" },
      fileIds: files.map((file) => file.id),
      requestId: "running",
    });
    const { id } = run.structuredContent;
    await entered.promise;
    const stopped = await call(f, token, "cancel_processing", { id });
    expect(stopped.structuredContent).toMatchObject({
      status: "running",
      items: [{ status: "running" }, { status: "cancelled" }],
    });
    finish.resolve();
    await f.app.files.sweep();
    const done = await call(f, token, "get_processing_run", { id });
    expect(done.structuredContent.items).toMatchObject([
      { status: "skipped" },
      { status: "cancelled" },
    ]);
  } finally {
    finish.resolve();
    await f.close();
  }
});
