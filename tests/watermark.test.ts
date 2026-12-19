import { test, expect } from "bun:test";
import { sharp } from "../src/infra/images";
import { join } from "node:path";
import { definePlugin, type OutputToken } from "@picloom/plugin-sdk";
import { createTestServices } from "@picloom/plugin-sdk/testing";
import { fixture } from "./helpers";
import { watermark } from "../src/builtins/processor/watermark/index";
import { requestParameters } from "../src/core/request-params";

test("plugins share core Sharp and watermark works in upload and access pipelines", async () => {
  const f = await fixture();
  try {
    let received: unknown;
    f.app.plugins.register(
      definePlugin({
        defaultLocale: "en-US",
        messages: {
          "en-US": {
            "package.name": "Sharp service",
          },
        },
        id: "example.sharp-service",
        kind: "path",
        version: "1.0.0",
        apiVersion: 1,
        configSchemaVersion: 1,
        configSchema: { type: "object", properties: {} } as const,
        async createInstance({ services }) {
          received = services.images.sharp;
          return {
            async generate() {
              return { logicalKey: "test.png" };
            },
          };
        },
      }),
      { source: "external" },
    );
    await f.app.plugins.save({
      pluginId: "example.sharp-service",
      version: "1.0.0",
      name: "Test",
      config: {},
    });
    expect(received).toBe(sharp);
    const logo = join(f.root, "logo.png");
    await sharp({
      create: { width: 10, height: 10, channels: 4, background: "red" },
    })
      .png()
      .toFile(logo);
    const pipeline = await f.app.configuration.savePipeline({
      name: "Watermark",
      kind: "upload",
      steps: [
        {
          pluginId: "builtin.watermark",
          version: "1.0.0",
          config: {
            font: "sans",
            fontSizePercent: 3,
            marginPercent: 2,
            fontSize: 32,
            color: "#ffffff",
            widthPercent: 10,
            type: "image",
            sizeMode: "fixed",
            imagePath: logo,
            opacity: 100,
            imageWidth: 10,
            margin: 0,
            position: "bottom-right",
          },
          enabledParams: [
            "watermarkPosition",
            "watermarkImageWidth",
            "watermarkMargin",
            "watermarkOpacity",
          ],
          onNotApplicable: "abort",
        },
      ],
    });
    const profile = await f.app.configuration.profileEditor(f.profileId);
    await f.app.configuration.saveProfileEditor(
      {
        ...profile,
        expectedVersion: profile.configVersion,
        uploadPipelineId: pipeline.id,
      },
      profile.id,
    );
    const form = new FormData();
    form.set("profileId", profile.id);
    form.set(
      "file",
      new File([await Bun.file(logo).arrayBuffer()], "logo.png"),
    );
    form.set("params", JSON.stringify({ watermarkOpacity: 0 }));
    const skipped = await f.request("/api/files", "POST", form);
    expect(skipped.status).toBe(201);
    const skippedResult = await skipped.json();
    expect(
      Buffer.from(
        await (
          await f.request(new URL(skippedResult.url).pathname)
        ).arrayBuffer(),
      ),
    ).toEqual(Buffer.from(await Bun.file(logo).arrayBuffer()));
    const uploaded = await f.upload();
    expect(uploaded.status).toBe(201);
    const result = await uploaded.json();
    const originalPath = new URL(result.url).pathname;
    const bytes = await (await f.request(originalPath)).arrayBuffer();
    const pixels = await sharp(Buffer.from(bytes))
      .ensureAlpha()
      .raw()
      .toBuffer();
    expect([...pixels.subarray(pixels.length - 4)]).toEqual([255, 0, 0, 255]);
    expect((await sharp(Buffer.from(bytes)).metadata()).hasAlpha).toBe(true);
    const access = (await f.app.configuration.pipelines()).find(
      (p) => p.kind === "access",
    )!;
    await f.app.configuration.savePipeline(
      {
        ...access,
        expectedVersion: access.configVersion,
        steps: [
          {
            pluginId: "builtin.watermark",
            version: "1.0.0",
            config: {
              font: "sans",
              sizeMode: "relative",
              fontSizePercent: 3,
              marginPercent: 2,
              imageWidth: 128,
              widthPercent: 10,
              position: "bottom-right",
              opacity: 70,
              type: "text",
              text: "",
              fontSize: 12,
              color: "#000000",
              margin: 0,
            },
            enabledParams: ["watermarkOpacity", "watermarkText"],
            onNotApplicable: "abort",
          },
        ],
      },
      access.id,
    );
    const processed = await f.request(
      originalPath + "?watermarkText=A%26B%20%3Ctest%3E&watermarkOpacity=70",
    );
    expect(processed.status).toBe(200);
    const changed = await processed.arrayBuffer();
    expect(Buffer.from(changed).equals(Buffer.from(bytes))).toBe(false);
    const different = await f.request(
      originalPath + "?watermarkText=Different",
    );
    expect(different.status).toBe(200);
    expect(
      Buffer.from(await different.arrayBuffer()).equals(Buffer.from(changed)),
    ).toBe(false);
    const cached = await f.request(
      originalPath + "?watermarkText=A%26B%20%3Ctest%3E&watermarkOpacity=70",
    );
    expect(
      Buffer.from(await cached.arrayBuffer()).equals(Buffer.from(changed)),
    ).toBe(true);
    expect(
      Buffer.from(await (await f.request(originalPath)).arrayBuffer()).equals(
        Buffer.from(bytes),
      ),
    ).toBe(true);
    expect(
      Buffer.from(
        await (
          await f.request(originalPath + "?watermarkOpacity=0")
        ).arrayBuffer(),
      ).equals(Buffer.from(bytes)),
    ).toBe(true);
  } finally {
    await f.close();
  }
});
test("watermark allows blank text, skips unsupported inputs and honors opacity overrides", async () => {
  expect(
    await watermark.module.stages.upload!.validateConfig!({
      type: "text",
      text: " ",
    } as never),
  ).toHaveLength(0);
  expect(
    await watermark.module.stages.upload!.validateConfig!({
      type: "image",
      imagePath: " ",
    } as never),
  ).toHaveLength(1);
  const runtime = await watermark.module.stages.access!.createInstance({
    id: "test",
    config: {
      font: "sans",
      sizeMode: "relative",
      fontSizePercent: 3,
      marginPercent: 2,
      fontSize: 32,
      color: "#ffffff",
      imageWidth: 128,
      widthPercent: 10,
      position: "bottom-right",
      margin: 16,
      opacity: 70,
      type: "text",
      text: "hello",
    },
    services: createTestServices(),
  });
  const input = {
    params: {},
    async writeOutput(): Promise<OutputToken> {
      throw new Error("Must not write output");
    },
    limits: { maxDimension: 1000, maxPixels: 1_000_000 },
    file: {
      metadata: {
        mimeType: "image/svg+xml",
        byteSize: 20,
        width: 10,
        height: 10,
      },
      async openRead() {
        throw new Error("Must not read");
      },
      async readBytes() {
        throw new Error("Must not read");
      },
    },
  };
  const context = {
    signal: new AbortController().signal,
    requestId: "test",
    log() {},
    data: {
      set() {},
      get() {
        return undefined;
      },
    },
  };
  expect(
    (
      await runtime.process(
        {
          writeOutput: input.writeOutput,
          metadata: input.file.metadata,
          getFile: async () => input.file,
          params: input.params,
          limits: input.limits,
        },
        context,
      )
    ).status,
  ).toBe("unsupported");
  expect(
    (
      await runtime.process(
        {
          writeOutput: input.writeOutput,
          metadata: input.file.metadata,
          getFile: async () => {
            throw new Error("Must not load");
          },
          params: { watermarkOpacity: 0 },
          limits: input.limits,
        },
        context,
      )
    ).status,
  ).toBe("pass");
  expect(
    (
      await runtime.process(
        {
          ...input,
          writeOutput: input.writeOutput,
          metadata: input.file.metadata,
          getFile: async () => ({
            ...input.file,
            metadata: {
              ...input.file.metadata,
              mimeType: "image/webp",
              animated: true,
            },
          }),
        },
        context,
      )
    ).status,
  ).toBe("unsupported");
});

test("watermark overrides validate merged sizing and leave instance settings unchanged", async () => {
  for (const [stageManifest, stage] of [
    [watermark.manifest.stages!.upload!, watermark.module.stages.upload!],
    [watermark.manifest.stages!.access!, watermark.module.stages.access!],
  ] as const) {
    const config = {
      type: "text" as const,
      text: "Default",
      font: "sans" as const,
      color: "#ffffff",
      sizeMode: "relative" as const,
      fontSizePercent: 3,
      marginPercent: 2,
      position: "bottom-right" as const,
      opacity: 70,
    };
    const runtime = await stage.createInstance({
      id: "overrides",
      config,
      services: createTestServices(),
    });
    const png = await sharp({
      create: { width: 100, height: 100, channels: 3, background: "#000000" },
    })
      .png()
      .toBuffer();
    const context = { signal: new AbortController().signal };
    const file = {
      metadata: { mimeType: "image/png" },
      async openRead() {
        return new Blob([new Uint8Array(png)]).stream();
      },
      async readBytes() {
        return new Uint8Array(png);
      },
    };
    const input = {
      async writeOutput(source: ReadableStream<Uint8Array> | Uint8Array) {
        if (!(source instanceof Uint8Array)) {
          await new Response(source).arrayBuffer();
        }
        return { __outputToken: "output" } as unknown as OutputToken;
      },
      file,
      metadata: file.metadata,
      getFile: async () => file,
      limits: { maxDimension: 1000, maxPixels: 1_000_000 },
    };
    const check = (params: Record<string, string | number>) =>
      runtime.process({ ...input, params } as any, context as any);
    expect(stageManifest.paramsSchema!.properties).not.toHaveProperty(
      "watermark",
    );
    expect(
      requestParameters(
        stageManifest.paramsSchema,
        ["watermarkOpacity"],
        { watermarkOpacity: 0, watermarkText: "Ignored" },
        "body",
      ),
    ).toEqual({ watermarkOpacity: 0 });
    expect(() =>
      requestParameters(
        stageManifest.paramsSchema,
        ["watermarkOpacity"],
        { watermarkOpacity: 101 },
        "body",
      ),
    ).toThrow();
    expect((await check({ watermarkText: " " })).status).toBe("pass");
    expect(
      (await check({ watermarkText: "", watermarkSizeMode: "fixed" })).status,
    ).toBe("pass");
    await expect(check({ watermarkSizeMode: "fixed" })).rejects.toThrow(
      "fontSize",
    );
    await expect(
      check({ watermarkSizeMode: "fixed", watermarkFontSize: 12 }),
    ).rejects.toThrow("margin");
    expect(
      (
        await check({
          watermarkSizeMode: "fixed",
          watermarkFontSize: 12,
          watermarkMargin: 0,
        })
      ).status,
    ).toBe("replace");
    expect((await check({ watermarkOpacity: 0 })).status).toBe("pass");
    expect((await check({})).status).toBe("replace");
    expect(config).toMatchObject({
      text: "Default",
      opacity: 70,
      sizeMode: "relative",
    });
    expect(config).not.toHaveProperty("fontSize");
    const { text: _, ...withoutText } = config;
    expect(await stage.validateConfig!(withoutText as never)).toEqual([]);
    const empty = await stage.createInstance({
      id: "empty",
      config: withoutText as never,
      services: createTestServices(),
    });
    expect(
      (await empty.process({ ...input, params: {} } as any, context as any))
        .status,
    ).toBe("pass");
    expect(
      (
        await empty.process(
          { ...input, params: { watermarkText: "From request" } } as any,
          context as any,
        )
      ).status,
    ).toBe("replace");
  }
});

test("relative text and margin scale with the short side; fixed mode preserves pixel size", async () => {
  const f = await fixture();
  try {
    async function bounds(
      width: number,
      height: number,
      mode: "relative" | "fixed",
    ) {
      const runtime = await watermark.module.stages.upload!.createInstance({
        id: "size",
        config: {
          font: "sans",
          imageWidth: 128,
          widthPercent: 10,
          position: "bottom-right",
          type: "text",
          text: "Star",
          sizeMode: mode,
          fontSize: 20,
          fontSizePercent: 10,
          margin: 4,
          marginPercent: 5,
          opacity: 100,
          color: "#ffffff",
        },
        services: createTestServices(),
      });
      const source = await sharp({
        create: {
          width,
          height,
          channels: 4,
          background: { r: 0, g: 0, b: 0, alpha: 0 },
        },
      })
        .png()
        .toBuffer();
      const path = join(f.root, `size-${width}-${height}-${mode}.png`);
      await runtime.process(
        {
          record: {
            id: "test-image",
            createdAt: 1,
            origin: { kind: "upload", userId: null },
            ownerId: null,
            organization: { tags: [], collections: [] },
          },
          file: {
            metadata: {
              mimeType: "image/png",
              width,
              height,
              byteSize: source.length,
            },
            async openRead() {
              return new Blob([new Uint8Array(source)]).stream();
            },
            async readBytes() {
              return new Uint8Array(source);
            },
          },
          params: {},
          limits: { maxDimension: 2000, maxPixels: 4_000_000 },
          async writeOutput(stream) {
            await Bun.write(
              path,
              stream instanceof Uint8Array
                ? stream
                : await new Response(stream).bytes(),
            );
            return { __outputToken: "output" } as unknown as OutputToken;
          },
        },
        {
          signal: new AbortController().signal,
          requestId: "size",
          organization: {
            async listTags() {
              return { items: [], total: 0 };
            },
            async listCollections() {
              return { items: [], total: 0 };
            },
            async ensureTag() {
              throw Error("Unexpected create");
            },
            async ensureCollection() {
              throw Error("Unexpected create");
            },
          },
          log() {},
          data: {
            get() {
              return undefined;
            },
            set() {},
          },
        },
      );
      const pixels = await sharp(path).ensureAlpha().raw().toBuffer();
      const points = [];
      for (let i = 3; i < pixels.length; i += 4)
        if (pixels[i]! > 0) points.push((i - 3) / 4);
      const xs = points.map((p) => p % width),
        ys = points.map((p) => Math.floor(p / width));
      return {
        width: Math.max(...xs) - Math.min(...xs) + 1,
        margin: height - 1 - Math.max(...ys),
      };
    }
    const small = await bounds(400, 200, "relative"),
      large = await bounds(800, 400, "relative");
    expect(large.width / small.width).toBeGreaterThan(1.8);
    expect(small.margin).toBe(10);
    expect(large.margin).toBe(20);
    const fixed = await bounds(800, 400, "fixed");
    expect(fixed.width).toBe(small.width);
    expect(fixed.margin).toBe(4);
    expect((await bounds(200, 400, "relative")).width).toBe(small.width);
  } finally {
    await f.close();
  }
});

test("watermark positions use EXIF-oriented dimensions without a raw base image", async () => {
  const f = await fixture();
  try {
    const logo = join(f.root, "oriented-mark.png");
    await sharp({
      create: { width: 6, height: 6, channels: 3, background: "red" },
    })
      .png()
      .toFile(logo);
    const pipeline = await f.app.configuration.savePipeline({
      name: "Oriented",
      kind: "upload",
      steps: [
        {
          pluginId: "builtin.watermark",
          enabledParams: [
            "watermarkPosition",
            "watermarkImageWidth",
            "watermarkMargin",
          ],
          onNotApplicable: "abort",
          version: "1.0.0",
          config: {
            font: "sans",
            fontSizePercent: 3,
            marginPercent: 2,
            fontSize: 32,
            color: "#ffffff",
            widthPercent: 10,
            type: "image",
            sizeMode: "fixed",
            imagePath: logo,
            imageWidth: 2,
            margin: 0,
            opacity: 100,
            position: "top-left",
          },
        },
      ],
    });
    const profile = await f.app.configuration.profileEditor(f.profileId);
    await f.app.configuration.saveProfileEditor(
      {
        ...profile,
        uploadPipelineId: pipeline.id,
        expectedVersion: profile.configVersion,
      },
      profile.id,
    );
    const source = await sharp({
      create: { width: 40, height: 20, channels: 3, background: "black" },
    })
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toBuffer();
    const form = new FormData();
    form.set("profileId", profile.id);
    form.set("file", new File([new Uint8Array(source)], "oriented.jpg"));
    form.set(
      "params",
      JSON.stringify({
        watermarkPosition: "bottom-right",
        watermarkImageWidth: 6,
        watermarkMargin: 0,
      }),
    );
    const response = await f.request("/api/files", "POST", form);
    expect(response.status).toBe(201);
    const uploaded = await response.json();
    const result = await f.request(new URL(uploaded.url).pathname);
    const { data, info } = await sharp(await result.arrayBuffer())
      .raw()
      .toBuffer({ resolveWithObject: true });
    expect([info.width, info.height]).toEqual([20, 40]);
    const offset =
      ((info.height - 3) * info.width + info.width - 3) * info.channels;
    expect(data[offset]!).toBeGreaterThan(200);
    expect(data[offset + 1]!).toBeLessThan(50);
    expect(data[0]!).toBeLessThan(20);
  } finally {
    await f.close();
  }
});
