import { expect, spyOn, test } from "bun:test";
import { entity } from "../src/persistence/port";
import { fixture } from "./helpers";
import { call, issue } from "./mcp-helpers";

test("MCP status links failures to replica and task codes without disclosing image data or retrying", async () => {
  const f = await fixture();
  try {
    const token = (await issue(f, ["site:operations"])).token;
    const { id, url } = await (await f.upload()).json();
    await f.app.files.sweep();
    const taskId = entity().id;
    await f.app.db.transaction(async (r) => {
      const pipeline = {
        ...entity(),
        name: "Example",
        kind: "post_save" as const,
        config_version: 1,
      };
      await r.insertPipeline(pipeline);
      await r.insertTask({
        ...entity(),
        id: taskId,
        kind: "action",
        file_id: id,
        replica_id: null,
        pipeline_id: pipeline.id,
        status: "failed",
        attempts: 1,
        next_run_at: null,
        last_error: JSON.stringify({
          code: "private=/internal/path",
          step: { id: "resize", name: "Resize", private: "/internal/path" },
        }),
      });
    });
    const status = await call(f, token, "get_site_status");
    expect(status.structuredContent).toMatchObject({
      readyFiles: 1,
      failedTasks: 1,
      failures: [{ fileId: id, error: "TASK_FAILED" }],
    });
    expect(JSON.stringify(status)).not.toContain("logicalKey");
    const ops = await call(f, token, "get_image_operations", { id });
    expect(ops.structuredContent.replicas[0]).toMatchObject({
      status: "ready",
    });
    expect(ops.structuredContent.tasks).toContainEqual(
      expect.objectContaining({
        id: taskId,
        status: "failed",
        failedStep: { id: "resize", name: "Resize" },
        error: "TASK_FAILED",
      }),
    );
    expect(JSON.stringify(ops)).not.toContain(url);
    expect(JSON.stringify(ops)).not.toContain("/internal/path");
    expect(
      (await f.request("/api/files/" + id, "GET", undefined, token)).status,
    ).toBe(403);
    expect(await f.app.db.read((r) => r.task(taskId))).toMatchObject({
      attempts: 1,
      status: "failed",
    });
    const files = (await issue(f, ["site:files"])).token;
    expect(
      (await call(f, files, "get_image_operations", { id })).structuredContent,
    ).toEqual(ops.structuredContent);
  } finally {
    await f.close();
  }
});

test("MCP statistics use local calendar days across daylight saving and keep zero-activity days", async () => {
  const f = await fixture();
  try {
    const token = (await issue(f, ["site:operations"])).token;
    const invoke = (args: Record<string, unknown>) =>
      call(f, token, "get_site_statistics", args);
    expect((await invoke({ days: 30 })).structuredContent).toMatchObject({
      days: 30,
      timeZone: "UTC",
    });
    expect((await invoke({ days: 13 })).isError).toBe(true);
    expect((await invoke({ timeZone: "Invalid/Zone" })).isError).toBe(true);
    for (const [date, hours, days] of [
      ["2026-03-09", 23, 7],
      ["2026-11-02", 25, 90],
    ] as const) {
      const clock = spyOn(Date, "now").mockReturnValue(
        Date.parse(date + "T12:00:00Z"),
      );
      try {
        const { structuredContent: data } = await invoke({
          days,
          timeZone: "America/New_York",
        });
        expect(data).toMatchObject({ days, timeZone: "America/New_York" });
        expect(data.trend).toHaveLength(days);
        const sunday = data.trend.at(-2);
        expect(sunday.before - sunday.day).toBe(hours * 3600000);
        expect(sunday).toMatchObject({ uploads: 0, imports: 0 });
      } finally {
        clock.mockRestore();
      }
    }
  } finally {
    await f.close();
  }
});

test("MCP profile diagnosis limits results to linked resources and distinguishes capacity from unavailable plugins", async () => {
  const f = await fixture();
  try {
    const token = (await issue(f, ["site:configuration"])).token;
    const diagnose = async () =>
      (await call(f, token, "diagnose_upload_profile", { id: f.profileId }))
        .structuredContent;
    const profile = await f.app.configuration.profileEditor(f.profileId);
    const pipeline = await f.app.configuration.savePipeline({
      name: "Resize",
      kind: "post_save",
      steps: [
        { pluginId: "builtin.sharp", version: "1.0.0", config: { w: 20 } },
      ],
    });
    await f.app.configuration.saveProfileEditor(
      {
        ...profile,
        expectedVersion: profile.configVersion,
        postSavePipelineId: pipeline.id,
      },
      profile.id,
    );
    const source = (await f.app.plugins.storageViews())[0]!;
    const limit = await f.request("/api/storage-sources/" + source.id, "PUT", {
      ...source,
      maxStorageBytes: f.png.length,
      expectedVersion: source.configVersion,
    });
    expect(limit.status).toBe(200);
    const before = await diagnose();
    expect(before).toMatchObject({
      available: true,
      storage: { replicaCount: 1, availableCount: 1 },
      pipelines: [{ id: pipeline.id, steps: [{ ready: true }] }],
    });
    for (let i = 0; i < 100; i++)
      await f.app.plugins.save({
        name: "Unrelated " + i,
        pluginId: "builtin.local",
        version: "1.0.0",
        config: { root: f.root + "/unrelated/" + i },
      });
    const after = await diagnose();
    expect(after).toEqual(before);
    for (const hidden of ["Unrelated", f.root, "secretPresence", '"config"'])
      expect(JSON.stringify(after)).not.toContain(hidden);
    await f.app.plugins.retire(pipeline.steps[0]!.key!);
    const offline = await diagnose();
    expect(offline).toMatchObject({
      available: false,
      pipelines: [{ id: pipeline.id, steps: [{ ready: false }] }],
    });
    await f.app.plugins.reinitialize(pipeline.steps[0]!.key!);
    const record = await f.app.configuration.profileEditor(f.profileId);
    await f.app.configuration.saveProfileEditor(
      {
        ...record,
        expectedVersion: record.configVersion,
        postSavePipelineId: null,
      },
      record.id,
    );
    expect((await f.upload()).ok).toBe(true);
    await f.app.files.sweep();
    const full = await diagnose();
    expect(full).toMatchObject({
      available: false,
      reasonCode: "STORAGE_UNAVAILABLE",
      storage: {
        replicaCount: 1,
        availableCount: 0,
        members: [{ id: source.id, remainingBytes: 0, ready: true }],
      },
    });
    const second = (await f.app.plugins.storageViews()).find(
      (s) => s.id !== source.id,
    )!;
    const group = await f.app.configuration.group(profile.storageGroupId);
    await f.app.configuration.saveGroup(
      {
        ...group,
        expectedVersion: group.configVersion,
        members: [...group.members, { instanceId: second.id, weight: 1 }],
        replicaCount: 2,
      },
      group.id,
    );
    const insufficient = await diagnose();
    expect(insufficient).toMatchObject({
      available: false,
      reasonCode: "STORAGE_UNAVAILABLE",
      storage: { replicaCount: 2, availableCount: 1 },
    });
    expect(insufficient.storage.members).toHaveLength(2);
  } finally {
    await f.close();
  }
}, 20000);
