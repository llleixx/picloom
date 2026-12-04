import { Readable } from "node:stream";
import { test, expect, spyOn } from "bun:test";
import { definePlugin, type AccessPlugin } from "@picloom/plugin-sdk";
import { fixture } from "./helpers";

test("parameterless access executes; lazy reads share a source; untouched chains retain redirects", async () => {
  const f = await fixture();
  const uploaded = await (await f.upload()).json();
  const path = new URL(uploaded.url).pathname;
  const replica = (await f.app.db.read((r) => r.replicas(uploaded.id)))[0]!;
  const lease = f.app.plugins.acquire(replica.storage_instance_id, "storage");
  const realRead = lease.runtime.read.bind(lease.runtime);
  let calls = 0,
    load = false;
  const modes: string[] = [];
  const storage = spyOn(lease.runtime, "read").mockImplementation(
    async (input, ctx) => {
      modes.push(input.mode);
      return input.mode === "auto"
        ? { type: "redirect", url: "https://example.com/image.png" }
        : realRead(input, ctx);
    },
  );
  const runtime: AccessPlugin<Record<string, never>> = {
    async process(input, ctx) {
      expect("file" in input).toBe(false);
      expect(input.metadata.mimeType).toBe("image/png");
      calls++;
      expect(input.params).toEqual({});
      if (load) {
        const [a, b] = await Promise.all([input.getFile(), input.getFile()]);
        expect(a).toBe(b);
        const bytes = await new Response(await a.openRead()).arrayBuffer();
        expect(bytes.byteLength).toBeGreaterThan(0);
      }
      ctx.data.set("test", true);
      return { status: "pass" };
    },
  };
  const registerLazy = (version: string, cacheable?: boolean) =>
    f.app.plugins.register(
      definePlugin({
        defaultLocale: "en-US",
        messages: { "en-US": { "package.name": "Lazy" } },
        id: "test.lazy",
        kind: "processor",
        version,
        apiVersion: 1,
        stages: {
          access: {
            ...(cacheable === undefined ? {} : { cacheable }),
            configSchemaVersion: 1,
            configSchema: { type: "object", properties: {} } as const,
            async createInstance() {
              return runtime;
            },
          },
        },
      }),
      { source: "external" },
    );
  registerLazy("1.0.0");
  registerLazy("2.0.0", false);
  try {
    let access = (await f.app.configuration.pipelines()).find(
      (p) => p.kind === "access",
    )!;
    access = await f.app.configuration.savePipeline(
      {
        ...access,
        expectedVersion: access.configVersion,
        steps: [0, 1].map(() => ({
          pluginId: "test.lazy",
          version: "1.0.0",
          config: {},
          onNotApplicable: "abort",
        })),
      },
      access.id,
    );
    for (let i = 0; i < 2; i++)
      expect((await f.request(path)).status).toBe(302);
    expect(calls).toBe(4); // No persistent cache for untouched chains.
    expect(modes).toEqual(["auto", "auto"]);
    modes.length = 0;
    load = true;
    for (let i = 0; i < 2; i++) {
      const response = await f.request(path);
      expect(response.status).toBe(200);
      await response.arrayBuffer();
    }
    expect(modes).toEqual(["stream"]); // Read-only results are cached too.
    expect(calls).toBe(6);
    const cached = await f.request(path);
    expect(cached.headers.get("etag")).toBeTruthy();
    expect(cached.headers.get("cache-control")).toContain("public");
    await cached.arrayBuffer();
    access = await f.app.configuration.savePipeline(
      {
        ...access,
        expectedVersion: access.configVersion,
        steps: [0, 1].map(() => ({
          pluginId: "test.lazy",
          version: "2.0.0",
          config: {},
          onNotApplicable: "abort",
        })),
      },
      access.id,
    );
    for (let i = 0; i < 2; i++) {
      const fresh = await f.request(path);
      expect(fresh.headers.get("cache-control")).toBe("no-store");
      expect(fresh.headers.has("etag")).toBe(false);
      await fresh.arrayBuffer();
    }
    expect(modes).toEqual(["stream", "stream", "stream"]);
    expect(calls).toBe(10);
  } finally {
    storage.mockRestore();
    await lease.release();
    await f.close();
  }
});

test("later access steps see replacements; parameterless output is cached", async () => {
  const f = await fixture();
  const uploaded = await (await f.upload()).json();
  const path = new URL(uploaded.url).pathname;
  let checks = 0;
  f.app.plugins.register(
    definePlugin({
      defaultLocale: "en-US",
      messages: { "en-US": { "package.name": "Inspect" } },
      id: "test.inspect",
      kind: "processor",
      version: "1.0.0",
      apiVersion: 1,
      stages: {
        access: {
          configSchemaVersion: 1,
          configSchema: { type: "object", properties: {} } as const,
          async createInstance({ services }) {
            return {
              async process(input) {
                checks++;
                const file = await input.getFile();
                const bytes = await file.readBytes();
                const image = services.images
                  .sharp(Buffer.from(bytes))
                  .resize(7, 5)
                  .png();
                const output = await input.writeOutput(
                  Readable.toWeb(
                    image,
                  ) as unknown as ReadableStream<Uint8Array>,
                );
                return { status: "replace" as const, output };
              },
            };
          },
        },
      },
    }),
    { source: "external" },
  );
  f.app.plugins.register(
    definePlugin({
      defaultLocale: "en-US",
      messages: { "en-US": { "package.name": "Observe" } },
      id: "test.observe",
      kind: "processor",
      version: "1.0.0",
      apiVersion: 1,
      stages: {
        access: {
          configSchemaVersion: 1,
          configSchema: { type: "object", properties: {} } as const,
          async createInstance() {
            return {
              async process(input) {
                expect(input.metadata.width).toBe(7);
                expect((await input.getFile()).metadata.height).toBe(5);
                return { status: "pass" as const };
              },
            };
          },
        },
      },
    }),
    { source: "external" },
  );
  try {
    const access = (await f.app.configuration.pipelines()).find(
      (p) => p.kind === "access",
    )!;
    await f.app.configuration.savePipeline(
      {
        ...access,
        expectedVersion: access.configVersion,
        steps: ["test.inspect", "test.observe"].map((pluginId) => ({
          pluginId,
          version: "1.0.0",
          config: {},
          onNotApplicable: "abort",
        })),
      },
      access.id,
    );
    const first = await f.request(path);
    expect(first.status).toBe(200);
    const bytes = await first.arrayBuffer();
    const second = await f.request(path);
    expect(
      Buffer.from(await second.arrayBuffer()).equals(Buffer.from(bytes)),
    ).toBe(true);
    expect(checks).toBe(1);
  } finally {
    await f.close();
  }
});
