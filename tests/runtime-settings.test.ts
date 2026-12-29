import { test, expect, spyOn } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fixture } from "./helpers";
import { handler } from "../src/http/app";
import { settings } from "../src/config";
import { Limiter } from "../src/core/concurrency";
import { startRuntime } from "../src/runtime";

test("startup warns once about conflicting environment variables and keeps the saved settings", async () => {
  const root = await mkdtemp(join(tmpdir(), "picloom-settings-env-"));
  async function readOnStartup() {
    const runtime = await startRuntime(
      { root, databaseUrl: "", encryptionKey: "ab".repeat(32) },
      { sweep: false, initialPassword: "test-password-123" },
    );
    try {
      return runtime.app.delivery.get();
    } finally {
      await runtime.close();
    }
  }
  const env = {
    PUBLIC_ORIGIN: "https://site.example.com",
    TRUSTED_PROXIES: "172.30.0.0/24",
    HOTLINK_ALLOWED_HOSTS: "a.example.com,b.example.com",
    HOTLINK_ENABLED: "true",
    IMAGE_CACHE_MAX_AGE: "300",
    UPLOAD_CONCURRENCY: "4",
  };
  const previous = Object.keys(env).map(
    (key) => [key, process.env[key]] as const,
  );
  const warn = spyOn(console, "warn").mockImplementation(() => {});
  try {
    Object.assign(process.env, env);
    const saved = await readOnStartup();

    // Compose supplies empty defaults. List order and duplicates have no effect.
    process.env.PUBLIC_ORIGIN = "";
    process.env.TRUSTED_PROXIES = "";
    process.env.HOTLINK_ALLOWED_HOSTS =
      "B.example.com, a.example.com,b.example.com";
    expect(await readOnStartup()).toEqual(saved);
    expect(warn).not.toHaveBeenCalled();

    process.env.PUBLIC_ORIGIN = "https://other.example.com";
    process.env.TRUSTED_PROXIES = "192.0.2.0/24";
    process.env.HOTLINK_ENABLED = "false";
    process.env.IMAGE_CACHE_MAX_AGE = "0";
    process.env.UPLOAD_CONCURRENCY = "8";
    expect(await readOnStartup()).toEqual(saved);
    expect(warn).toHaveBeenCalledTimes(1);
    const log = warn.mock.calls[0]![0];
    const warning = JSON.parse(log);
    expect(warning.event).toBe("site_settings_override_env");
    expect(warning.variables.sort()).toEqual([
      "HOTLINK_ENABLED",
      "IMAGE_CACHE_MAX_AGE",
      "PUBLIC_ORIGIN",
      "TRUSTED_PROXIES",
      "UPLOAD_CONCURRENCY",
    ]);
    expect(warning.message).toContain("site-settings.json");
    expect(warning.message).toContain("/api/settings");
    expect(log).not.toContain("192.0.2.0");
    expect(log).not.toContain("172.30.0.0");
  } finally {
    warn.mockRestore();
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(root, { recursive: true, force: true });
  }
});

test("runtime settings apply live, preserve existing upload sessions, validate and survive restart", async () => {
  const f = await fixture();
  try {
    const current = await (await f.request("/api/settings")).json();
    expect(current).toMatchObject({
      writeConcurrency: 4,
      postSaveConcurrency: 2,
      deleteConcurrency: 2,
    });
    expect(current).not.toHaveProperty("taskConcurrency");
    const first = await (
      await f.request("/api/uploads", "POST", {
        profileId: f.profileId,
        size: f.png.length,
      })
    ).json();
    const old = (await f.app.db.read((r) => r.uploadSession(first.id)))!;
    const changed = {
      ...current,
      chunkThresholdBytes: 100,
      chunkPartBytes: 64,
      uploadConcurrency: 3,
      partConcurrency: 1,
      uploadSessionTtlMs: 3600000,
      uploadTempBytes: 64 * 1024 ** 2,
      uploadSessionLimit: 10,
      maxUploadBytes: 30 * 1024 ** 2,
      maxDimension: 4096,
      maxPixels: 20000000,
      processingConcurrency: 3,
      processingQueue: 4,
      writeConcurrency: 1,
      postSaveConcurrency: 2,
      deleteConcurrency: 3,
      retryLimit: 2,
    };
    expect((await f.request("/api/settings", "PUT", changed)).status).toBe(200);
    const client = await (await f.request("/api/client-settings")).json();
    expect(client.chunkedUpload).toEqual({
      thresholdBytes: 100,
      partBytes: 64,
      concurrency: 1,
    });
    expect(client.uploadConcurrency).toBe(3);
    expect(
      (await f.app.db.read((r) => r.uploadSession(first.id)))!.part_size,
    ).toBe(old.part_size);
    expect(
      (await f.app.db.read((r) => r.uploadSession(first.id)))!.expires_at,
    ).toBe(old.expires_at);
    const second = await (
      await f.request("/api/uploads", "POST", {
        profileId: f.profileId,
        size: f.png.length,
      })
    ).json();
    expect(second.partSize).toBe(64);
    expect(second.expiresAt - Date.now()).toBeGreaterThan(3590000);
    for (let index = 0; index * 64 < f.png.length; index++) {
      const response = await handler(f.app)(
        new Request(
          `http://localhost/api/uploads/${second.id}/parts/${index}`,
          {
            method: "PUT",
            headers: { "x-upload-key": second.uploadKey },
            body: new Uint8Array(f.png.subarray(index * 64, (index + 1) * 64)),
          },
        ),
      );
      expect(response.status).toBe(200);
    }
    expect(
      (await f.request(`/api/uploads/${second.id}/complete`, "POST")).status,
    ).toBe(200);
    for (const patch of [
      ...[
        "writeConcurrency",
        "postSaveConcurrency",
        "deleteConcurrency",
      ].flatMap((key) => [0, -1, 1.5, 129].map((value) => ({ [key]: value }))),
      { taskConcurrency: 4 },
      { partConcurrency: 0 },
      { chunkPartBytes: 65 * 1024 ** 2 },
      { uploadConcurrency: 1.5 },
      { uploadSessionTtlMs: -1 },
    ])
      expect(
        (await f.request("/api/settings", "PUT", { ...changed, ...patch }))
          .status,
      ).toBe(400);
    expect(await (await f.request("/api/settings")).json()).toEqual(changed);
    await f.restart();
    expect(await (await f.request("/api/settings")).json()).toEqual(changed);
    // Lowered limits apply to new work and do not return a previously cached transform.
    const uploaded = await (await f.upload()).json();
    const path = new URL(uploaded.url).pathname;
    const image = await f.request(path + "?w=20");
    expect(image.status).toBe(200);
    await image.arrayBuffer();
    expect(
      (
        await f.request("/api/settings", "PUT", {
          ...changed,
          maxDimension: 10,
        })
      ).status,
    ).toBe(200);
    expect((await f.request(path + "?w=20")).status).toBe(400);
    expect(
      (
        await f.request("/api/settings", "PUT", {
          ...changed,
          maxUploadBytes: f.png.length - 1,
        })
      ).status,
    ).toBe(200);
    expect((await f.upload()).status).toBe(413);
    expect((await f.upload(undefined, new Uint8Array(70000))).status).toBe(413);
    expect(
      (
        await f.request("/api/auth/login", "POST", {
          username: "x".repeat(70000),
          password: "x",
        })
      ).status,
    ).toBe(413);
  } finally {
    await f.close();
  }
});

test("changing processing concurrency preserves active work and the queue", async () => {
  const limiter = new Limiter(2, 4);
  const started: number[] = [],
    release: Array<() => void> = [];
  const jobs = [0, 1, 2, 3].map((id) =>
    limiter.run(async () => {
      started.push(id);
      await new Promise<void>((resolve) => {
        release[id] = resolve;
      });
    }),
  );
  expect(started).toEqual([0, 1]);
  limiter.configure(1, 1);
  await expect(limiter.run(async () => {})).rejects.toMatchObject({
    code: "BUSY",
  });
  release[0]!();
  await jobs[0];
  expect(started).toEqual([0, 1]);
  release[1]!();
  await jobs[1];
  expect(started).toEqual([0, 1, 2]);
  limiter.configure(3, 1);
  await Promise.resolve();
  expect(started).toEqual([0, 1, 2, 3]);
  release[2]!();
  release[3]!();
  await Promise.all(jobs);
});

test("cancelled queued work frees capacity and cancellation during handoff does not leak an active slot", async () => {
  const limiter = new Limiter(1, 1);
  let release!: () => void;
  const active = limiter.run(
    () =>
      new Promise<void>((resolve) => {
        release = resolve;
      }),
  );
  try {
    const cancelled = new AbortController();
    const queued = limiter.run(async () => {
      throw new Error("Must not execute");
    }, cancelled.signal);
    const reason = new Error("Cancelled while queued");
    cancelled.abort(reason);
    await expect(queued).rejects.toBe(reason);
    const handedOff = new AbortController();
    const replacement = limiter.run(async () => {
      throw new Error("Must not execute");
    }, handedOff.signal);
    release();
    // Wake-up resolves synchronously; execution resumes in a later microtask.
    queueMicrotask(() => handedOff.abort(reason));
    await expect(replacement).rejects.toBe(reason);
    await active;
    expect(await limiter.run(async () => "available")).toBe("available");
  } finally {
    release();
    await active;
  }
});

test("task concurrency environment settings are independent and bounded", () => {
  const keys = [
    "WRITE_CONCURRENCY",
    "POST_SAVE_CONCURRENCY",
    "DELETE_CONCURRENCY",
  ] as const;
  const previous = keys.map((key) => process.env[key]);
  try {
    keys.forEach((key, index) => {
      process.env[key] = String(index + 5);
    });
    const base = { encryptionKey: "ab".repeat(32) };
    expect(settings(base)).toMatchObject({
      writeConcurrency: 5,
      postSaveConcurrency: 6,
      deleteConcurrency: 7,
    });
    for (const key of [
      "writeConcurrency",
      "postSaveConcurrency",
      "deleteConcurrency",
    ] as const) {
      for (const value of [0, -1, 1.5, 129])
        expect(() => settings({ ...base, [key]: value })).toThrow();
      expect(settings({ ...base, [key]: 128 })[key]).toBe(128);
    }
  } finally {
    keys.forEach((key, index) => {
      if (previous[index] === undefined) delete process.env[key];
      else process.env[key] = previous[index];
    });
  }
});
