import { test, expect, spyOn } from "bun:test";
import sharp from "sharp";
import { createTestServices } from "@picloom/plugin-sdk/testing";
import { fixture } from "./helpers";
import { identify, thumbnail } from "../src/infra/images";
import { scopedInput } from "../src/infra/files";
import { sharpProcessor } from "../src/builtins/processor/sharp/index";
import { pipelineData } from "../src/core/pipeline-data";
import { join } from "node:path";

test("internal image cancellation destroys Sharp and preserves the cancellation reason", async () => {
  const f = await fixture();
  const destroy = spyOn(sharp.prototype, "destroy");
  try {
    const path = join(f.root, "input.png");
    await Bun.write(path, f.png);
    for (const run of [
      (signal: AbortSignal) => identify(path, 1_000_000, signal),
      (signal: AbortSignal) => thumbnail(path, 1_000_000, 40, signal),
    ]) {
      destroy.mockClear();
      const controller = new AbortController();
      const reason = new Error("Cancelled by caller");
      const pending = run(controller.signal);
      controller.abort(reason);
      await expect(pending).rejects.toBe(reason);
      expect(destroy).toHaveBeenCalled();
    }
  } finally {
    destroy.mockRestore();
    await f.close();
  }
});

test("Sharp cancellation closes a blocked input without creating output", async () => {
  const runtime = await sharpProcessor.module.stages.upload!.createInstance({
    id: "cancel",
    config: {},
    services: createTestServices(),
  });
  let reading!: () => void;
  const started = new Promise<void>((resolve) => {
    reading = resolve;
  });
  let cancelled = false;
  const controller = new AbortController();
  const reason = new Error("Stop blocked input");
  const scoped = scopedInput(
    {
      metadata: {
        mimeType: "image/png",
        byteSize: null,
        width: 40,
        height: 20,
      },
      async openRead() {
        return new ReadableStream<Uint8Array>(
          {
            pull() {
              reading();
            },
            cancel() {
              cancelled = true;
            },
          },
          { highWaterMark: 0 },
        );
      },
    },
    controller.signal,
  );
  const processing = runtime.process(
    {
      record: {
        id: "test-image",
        createdAt: 1,
        origin: { kind: "upload", userId: null },
        ownerId: null,
        organization: { tags: [], collections: [] },
      },
      params: { w: 10 },
      limits: { maxDimension: 100, maxPixels: 10000 },
      file: scoped.file,
      async writeOutput() {
        throw new Error("Must not write output");
      },
    },
    {
      signal: controller.signal,
      requestId: "cancel",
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
      data: pipelineData(),
    },
  );
  await started;
  controller.abort(reason);
  await expect(processing).rejects.toThrow();
  await scoped.close();
  expect(cancelled).toBe(true);
});
