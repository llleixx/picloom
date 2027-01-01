import { expect, spyOn, test } from "bun:test";
import sharp from "sharp";
import { definePlugin } from "@picloom/plugin-sdk";
import type {
  ProcessingOption,
  ProcessingRun,
  ProcessingRunInput,
} from "../shared/processing";
import { fixture } from "./helpers";
import { join } from "node:path";

type Fixture = Awaited<ReturnType<typeof fixture>>;
const runs = "/api/processing-runs",
  presets = "/api/processing-presets";
const source = {
  type: "plugin",
  pluginId: "builtin.sharp",
  version: "1.0.0",
} as const;
function input(...ids: string[]): ProcessingRunInput {
  return {
    fileIds: ids,
    requestId: crypto.randomUUID(),
    source,
    params: { w: 16, format: "webp", q: 80 },
  };
}
async function upload(f: Fixture) {
  const file = await (await f.upload()).json();
  await f.app.files.sweep();
  return file as { id: string; url: string };
}
async function read(f: Fixture, id: string) {
  await f.app.files.sweep();
  return (await (await f.request(runs + "/" + id)).json()) as ProcessingRun;
}
async function submit(f: Fixture, data: ProcessingRunInput) {
  const response = await f.request(runs, "POST", data);
  expect(response.status).toBe(202);
  return read(f, (await response.json()).id);
}
async function confirm(f: Fixture, id: string) {
  const response = await f.request(runs + "/" + id + "/confirm", "POST", {});
  expect(response.status).toBe(202);
  return read(f, id);
}
async function bytes(f: Fixture, url: string) {
  const response = await f.request(new URL(url, "http://localhost").pathname);
  expect(response.status).toBe(200);
  return Buffer.from(await response.arrayBuffer());
}

async function expectConflict(response: Response, code: string) {
  expect(response.status).toBe(409);
  expect((await response.json()).error.code).toBe(code);
}

test("processing source errors point to the selected plugin or preset field", async () => {
  const f = await fixture();
  try {
    const file = await upload(f);
    const preset = { type: "preset", presetId: "example" };
    for (const [invalid, path] of [
      [preset, "/source/configVersion"],
      [{ ...preset, configVersion: "1" }, "/source/configVersion"],
      [{ type: "preset", configVersion: 1 }, "/source/presetId"],
      [{ type: "plugin", version: source.version }, "/source/pluginId"],
      [{ type: "plugin", pluginId: source.pluginId }, "/source/version"],
      [{}, "/source/type"],
      [{ type: "unknown" }, "/source/type"],
    ] as const) {
      const response = await f.request(runs, "POST", {
        ...input(file.id),
        source: invalid,
      });
      expect(response.status).toBe(400);
      const { error } = await response.json();
      expect(error.code).toBe("INVALID_INPUT");
      expect(error.fields[0].path).toBe(path);
    }
  } finally {
    await f.close();
  }
});

test("no pipeline required: direct preview is the exact published file, with stable path and repeatable history", async () => {
  const f = await fixture();
  try {
    const file = await upload(f);
    const options: ProcessingOption[] = await (
      await f.request("/api/processing-options")
    ).json();
    expect(options.map((o) => o.pluginId).sort()).toEqual([
      "builtin.sharp",
      "builtin.watermark",
    ]);
    const count = await f.app.db.read(
      async (r) => (await r.instances()).length,
    );
    const data = input(file.id);
    for (const params of [
      { unrecognized: 1 },
      { w: -1 },
      { w: "12" },
      { q: 101 },
    ]) {
      expect((await f.request(runs, "POST", { ...data, params })).status).toBe(
        400,
      );
    }
    const run = await submit(f, data);
    expect(run).toMatchObject({
      status: "preview",
      confirmed: false,
      preview: { width: 16, height: 8, mimeType: "image/webp" },
    });
    expect((await submit(f, data)).id).toBe(run.id);
    await expectConflict(
      await f.request(runs, "POST", { ...data, params: { w: 5 } }),
      "CONFLICT",
    );
    const preview = await bytes(f, runs + "/" + run.id + "/preview");
    expect((await sharp(preview).metadata()).width).toBe(16);
    expect(await bytes(f, file.url)).toEqual(f.png);
    const done = await confirm(f, run.id);
    expect(done.status).toBe("success");
    const next = done.items[0]!.resultFileId!;
    expect(next).not.toBe(file.id);
    expect((await confirm(f, run.id)).items[0]!.resultFileId).toBe(next);
    expect(await bytes(f, file.url)).toEqual(preview);
    expect((await f.request(runs + "/" + run.id + "/preview")).status).toBe(
      409,
    );
    const again = await submit(f, { ...input(next), params: { w: 8 } });
    const final = (await confirm(f, again.id)).items[0]!.resultFileId!;
    expect((await read(f, run.id)).items[0]).toMatchObject({
      fileId: file.id,
      resultFileId: next,
      currentFileId: final,
    });
    const page = await (
      await f.request(runs + "?fileId=" + final + "&limit=1&offset=1")
    ).json();
    expect(page.total).toBe(2);
    expect(page.items).toHaveLength(1);
    expect(page.items[0].id).toBe(run.id);
    expect(page.items[0].matchedItems).toEqual([
      { id: done.items[0]!.id, status: "success" },
    ]);
    expect(await f.app.db.read(async (r) => (await r.instances()).length)).toBe(
      count,
    );
    expect(await f.app.db.read((r) => r.activeManualTasks())).toHaveLength(0);
    expect(f.app.files.temporary.bytes).toBe(0);
  } finally {
    await f.close();
  }
});
test("cancel, expire and reject stale previews without overwriting images", async () => {
  const f = await fixture();
  try {
    const { id, url } = await upload(f);
    const run = await submit(f, input(id));
    expect(
      (await f.request(runs + "/" + run.id + "/cancel", "POST", {})).status,
    ).toBe(202);
    expect((await read(f, run.id)).status).toBe("cancelled");
    expect(f.app.files.temporary.bytes).toBe(0);
    const expires = await submit(f, input(id));
    await f.restart();
    expect((await read(f, expires.id)).status).toBe("expired");
    await expectConflict(
      await f.request(runs + "/" + expires.id + "/confirm", "POST", {}),
      "PREVIEW_EXPIRED",
    );
    expect(await bytes(f, url)).toEqual(f.png);
    const a = await submit(f, input(id)),
      b = await submit(f, { ...input(id), params: { w: 5 } });
    await confirm(f, b.id);
    await expectConflict(
      await f.request(runs + "/" + a.id + "/confirm", "POST", {}),
      "PROCESSING_CHANGED",
    );
    expect((await sharp(await bytes(f, url)).metadata()).width).toBe(5);
  } finally {
    await f.close();
  }
});
test("batch previews only its sample, reuses its output and reports per-image failure", async () => {
  const f = await fixture();
  try {
    const a = await upload(f),
      b = await upload(f),
      c = await upload(f);
    const calls: string[] = [];
    f.app.plugins.register(
      definePlugin({
        id: "test.frame",
        kind: "processor",
        version: "1.0.0",
        defaultLocale: "en-US",
        messages: { "en-US": { "package.name": "Custom frame" } },
        stages: {
          post_save: {
            configSchemaVersion: 1,
            configSchema: { type: "object", properties: {} },
            manual: {
              kind: "transform",
              direct: true,
              external: false,
              paramsSchema: {
                type: "object",
                properties: { edge: { type: "integer", minimum: 1 } },
              },
            },
            async createInstance() {
              return {
                async process(input) {
                  calls.push(input.record.id);
                  return {
                    status: "replace",
                    output: await input.writeOutput(
                      await sharp(f.png)
                        .resize(input.manual!.params.edge)
                        .png()
                        .toBuffer(),
                    ),
                  };
                },
              };
            },
          },
        },
      }),
      { source: "external" },
    );
    const body = {
      ...input(a.id, b.id, "absent"),
      source: { ...source, pluginId: "test.frame" },
      params: { edge: 12 },
    };
    const run = await submit(f, body);
    expect(run.items.map((i) => i.status)).toEqual([
      "preview",
      "waiting",
      "failed",
    ]);
    expect(calls).toEqual([a.id]);
    const done = await confirm(f, run.id);
    expect(done.status).toBe("partial");
    expect(done.items.map((i) => i.status)).toEqual([
      "success",
      "success",
      "failed",
    ]);
    expect(calls).toEqual([a.id, b.id]);
    await expectConflict(
      await f.request(runs + "/" + run.id + "/retry", "POST", {
        itemIds: [done.items[2]!.id],
      }),
      "NOT_FOUND",
    );
    const next = {
      ...body,
      fileIds: [c.id],
      approvedRunId: run.id,
      requestId: crypto.randomUUID(),
    };
    await expectConflict(
      await f.request(runs, "POST", { ...next, params: { edge: 22 } }),
      "PROCESSING_CHANGED",
    );
    const continued = await submit(f, next);
    expect(continued).toMatchObject({ status: "success", confirmed: true });
    expect(calls).toEqual([a.id, b.id, c.id]);
    expect((await sharp(await bytes(f, c.url)).metadata()).width).toBe(12);
    const first = await f.app.db.read((r) => r.run(run.id));
    const clock = spyOn(Date, "now").mockReturnValue(
      first!.confirmed_at! + 15 * 60 * 1000,
    );
    try {
      await expectConflict(
        await f.request(runs, "POST", {
          ...next,
          requestId: crypto.randomUUID(),
          fileIds: [continued.items[0]!.resultFileId],
          approvedRunId: continued.id,
        }),
        "PROCESSING_CHANGED",
      );
    } finally {
      clock.mockRestore();
    }
  } finally {
    await f.close();
  }
});
test("a copied post-save preset owns its settings, checks versions, and keeps the automatic result", async () => {
  const f = await fixture();
  try {
    const plugin = {
      pluginId: source.pluginId,
      version: source.version,
      config: { w: 30 },
    };
    const pipeline = await f.app.configuration.savePipeline({
      name: "Fixed",
      kind: "post_save",
      steps: [plugin],
    });
    const profile = await f.app.configuration.profileEditor(f.profileId);
    await f.app.configuration.saveProfileEditor(
      {
        ...profile,
        expectedVersion: profile.configVersion,
        postSavePipelineId: pipeline.id,
      },
      profile.id,
    );
    const file = await upload(f);
    const before = await (
      await f.request(
        "/api/files/by-path?path=" +
          encodeURIComponent(new URL(file.url).pathname),
      )
    ).json();
    expect(before.processingResults[0].status).toBe("replace");
    const step = pipeline.steps[0]!;
    const cloned = await f.request(presets + "/from-step", "POST", {
      pipelineId: pipeline.id,
      stepId: step.key,
      name: "Copy",
    });
    expect(cloned.status).toBe(201);
    const preset = await cloned.json();
    expect(preset.plugin.key).not.toBe(step.key);
    expect(preset.enabled).toBe(false);
    const update = {
      ...preset,
      enabled: true,
      defaultParams: { w: 20 },
      enabledParams: ["w"],
      expectedVersion: preset.configVersion,
    };
    const path = presets + "/" + preset.id;
    const missingVersion = await f.request(path, "PUT", {
      ...update,
      expectedVersion: undefined,
    });
    expect(missingVersion.status).toBe(409);
    expect((await missingVersion.json()).error.code).toBe("CONFLICT");
    const current = await (await f.request(path, "PUT", update)).json();
    expect(current.configVersion).toBe(2);
    expect((await f.request(path, "PUT", update)).status).toBe(409);
    const data = {
      ...input(before.id),
      source: {
        type: "preset" as const,
        presetId: preset.id,
        configVersion: 2,
      },
      params: { w: 10 },
    };
    await expectConflict(
      await f.request(runs, "POST", {
        ...data,
        source: { ...data.source, configVersion: preset.configVersion },
      }),
      "PROCESSING_CHANGED",
    );
    const run = await submit(f, data);
    expect(run.preview?.width).toBe(10);
    const accepted = await confirm(f, run.id);
    const after = await (
      await f.request("/api/files/" + accepted.items[0]!.resultFileId)
    ).json();
    expect(after.processingResults).toEqual(before.processingResults);
    expect(
      (await f.app.configuration.pipeline(pipeline.id)).steps[0]!.config,
    ).toEqual({ w: 30 });
    const stale = await submit(f, {
      ...data,
      requestId: "stale",
      fileIds: [after.id],
    });
    expect((await f.request(path, "DELETE")).status).toBe(200);
    expect(
      (await f.request(runs + "/" + stale.id + "/confirm", "POST", {})).status,
    ).toBe(404);
    expect(
      await f.app.db.read((r) => r.instance(preset.plugin.key)),
    ).toBeNull();
  } finally {
    await f.close();
  }
});
test("imported images can be processed and two active operations cannot be scheduled for the same file", async () => {
  const f = await fixture();
  try {
    const root = join(f.root, "imported");
    const instance = await f.app.plugins.save({
      name: "Legacy",
      pluginId: "builtin.local",
      version: "1.0.0",
      config: { root },
    });
    await Bun.write(join(root, "old.png"), f.png);
    const scanned = await f.request(
      "/api/storage-sources/" + instance.id + "/import",
      "POST",
      { publicPrefix: "/legacy/", mimeTypes: ["image/png"] },
    );
    expect((await scanned.json()).imported).toBe(1);
    const url = "/legacy/old.png";
    const file = await (
      await f.request("/api/files/by-path?path=" + encodeURIComponent(url))
    ).json();
    await f.app.files.tasks.pause();
    const pending = await (
      await f.request(runs, "POST", input(file.id))
    ).json();
    expect(pending.status).toBe("pending");
    const path = "/api/files/" + file.id;
    expect((await (await f.request(path)).json()).backgroundPending).toBe(true);
    expect(
      (await (await f.request(path + "/operations")).json()).tasks,
    ).toEqual([]);
    expect((await f.request(runs, "POST", input(file.id))).status).toBe(409);
    await f.restart();
    const preview = await read(f, pending.id);
    expect(preview.status).toBe("preview");
    expect((await confirm(f, pending.id)).status).toBe("success");
    expect((await sharp(await bytes(f, url)).metadata()).width).toBe(16);
  } finally {
    await f.close();
  }
});

test("confirmation and retry use the current session and retain the approved bytes after failed storage writes", async () => {
  let failWrites = false;
  const f = await fixture({
    beforeWrite: async () => {
      if (failWrites) throw new Error("storage unavailable");
    },
  });
  try {
    const file = await upload(f);
    const run = await submit(f, input(file.id));
    const preview = await bytes(f, runs + "/" + run.id + "/preview");
    await f.request("/api/auth/logout", "POST");
    await f.login();
    failWrites = true;
    const failed = await confirm(f, run.id);
    expect(failed.status).toBe("failed");
    expect(failed.items[0]!.error).toBe("UPLOAD_FAILED");
    expect(await bytes(f, file.url)).toEqual(f.png);
    await f.app.files.processing.expire();
    await f.app.files.sweep();
    await f.request("/api/auth/logout", "POST");
    await f.login();
    failWrites = false;
    const retry = await f.request(runs + "/" + run.id + "/retry", "POST", {
      itemIds: [failed.items[0]!.id],
    });
    expect(retry.status).toBe(202);
    expect((await read(f, run.id)).status).toBe("success");
    expect(await bytes(f, file.url)).toEqual(preview);
    expect(f.app.files.temporary.bytes).toBe(0);
  } finally {
    await f.close();
  }
});

test("a preview cannot follow a donor file to another public path", async () => {
  const f = await fixture();
  try {
    const donor = await upload(f);
    const target = await upload(f);
    const preview = await submit(f, input(donor.id, target.id));
    expect(preview.status).toBe("preview");
    const history = async (id: string) =>
      (await f.request(runs + "?fileId=" + id)).json();
    expect((await history(target.id)).items[0].matchedItems).toEqual([
      { id: preview.items[1]!.id, status: "waiting" },
    ]);
    const moved = await f.request(
      "/api/files/" + target.id + "/replace",
      "POST",
      {
        replacementId: donor.id,
        replacementPath: new URL(donor.url).pathname,
      },
    );
    expect(moved.status).toBe(200);
    await f.app.files.sweep();
    const path = runs + "/" + preview.id;
    const image = await f.request(path + "/preview");
    expect(image.status).toBe(409);
    expect((await image.json()).error.code).toBe("PROCESSING_CHANGED");
    await f.app.files.processing.expire();
    expect((await read(f, preview.id)).status).toBe("expired");
    expect((await history(target.id)).total).toBe(0);
    const merged = await history(donor.id);
    expect(merged.total).toBe(1);
    expect(merged.items[0].matchedItems).toEqual([
      { id: preview.items[0]!.id, status: "expired" },
      { id: preview.items[1]!.id, status: "cancelled" },
    ]);
    expect(f.app.files.temporary.bytes).toBe(0);
    const confirmMoved = await f.request(path + "/confirm", "POST", {});
    expect(confirmMoved.status).toBe(409);
    expect((await confirmMoved.json()).error.code).toBe("PROCESSING_CHANGED");
    await f.app.files.sweep();
    expect(await bytes(f, target.url)).toEqual(f.png);
  } finally {
    await f.close();
  }
});

test("redacting deleted files preserves only the original approval parameters for continuation", async () => {
  const f = await fixture();
  try {
    const first = await upload(f);
    const next = await upload(f);
    const preset = await (
      await f.request(presets, "POST", {
        name: "resize",
        plugin: {
          pluginId: source.pluginId,
          version: source.version,
          config: { w: 24 },
        },
        enabled: true,
        allowMembers: false,
        dailyLimit: null,
        enabledParams: ["w"],
        defaultParams: {},
      })
    ).json();
    const body = {
      ...input(first.id),
      source: {
        type: "preset" as const,
        presetId: preset.id,
        configVersion: 1,
      },
      params: { w: 10 },
    };
    const sample = await submit(f, body);
    expect(sample.preview?.width).toBe(10);
    const approved = await confirm(f, sample.id);
    const followup = {
      ...body,
      fileIds: [next.id],
      requestId: crypto.randomUUID(),
      approvedRunId: approved.id,
    };
    const changed = { ...followup, params: {} };
    expect((await f.request(runs, "POST", changed)).status).toBe(409);
    await f.app.files.delete(approved.items[0]!.resultFileId!);
    expect((await read(f, approved.id)).items[0]!.currentFileId).toBeNull();
    expect(
      (await f.app.db.read((r) => r.run(approved.id)))!.params_json,
    ).toEqual({});
    expect((await f.request(runs, "POST", changed)).status).toBe(409);
    expect((await submit(f, followup)).status).toBe("success");
    expect((await sharp(await bytes(f, next.url)).metadata()).width).toBe(10);
  } finally {
    await f.close();
  }
});

test("an interrupted local run stops after the last permitted attempt", async () => {
  const f = await fixture();
  try {
    const file = await upload(f);
    await f.app.files.tasks.pause();
    const pending = await (
      await f.request(runs, "POST", input(file.id))
    ).json();
    await f.app.db.transaction(async (r) => {
      const task = (await r.task(pending.items[0].id))!;
      await f.app.files.processing.claim(r, task);
      task.attempts = f.app.config.retryLimit;
      task.status = "running";
      await r.saveTask(task, "pending");
    });
    await f.restart();
    const stopped = await read(f, pending.id);
    expect(stopped.status).toBe("failed");
    expect(stopped.items[0]?.error).toBe("PROCESSING_INTERRUPTED");
    expect(await f.app.db.read((r) => r.activeManualTasks())).toHaveLength(0);
    const retry = await f.request(runs + "/" + pending.id + "/retry", "POST", {
      itemIds: [stopped.items[0]!.id],
    });
    expect(retry.status).toBe(202);
    expect((await read(f, pending.id)).status).toBe("preview");
  } finally {
    await f.close();
  }
});

test("history lists compact summaries and identifies runs where all images were skipped", async () => {
  const f = await fixture();
  try {
    const file = await upload(f);
    const skipped = await submit(f, {
      ...input(file.id),
      params: { format: "jpeg" },
    });
    expect(skipped.items[0]).toMatchObject({
      status: "skipped",
      error: "PLUGIN_UNSUPPORTED",
    });
    const list = await (await f.request(runs + "?fileId=" + file.id)).json();
    expect(list.items[0]).not.toHaveProperty("items");
    expect(list.items[0]).toMatchObject({
      id: skipped.id,
      status: "skipped",
      itemCount: 1,
    });
    const all = await (await f.request(runs)).json();
    expect(all.items[0]).not.toHaveProperty("matchedItems");
    expect(skipped.status).toBe("skipped");
  } finally {
    await f.close();
  }
});
