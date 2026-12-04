import { expect, test } from "bun:test";
import { scopedInput } from "../src/infra/files";

test.each(["caller", "host"] as const)(
  "readBytes cancels a pending stream on %s abort",
  async (source) => {
    const host = new AbortController();
    const caller = new AbortController();
    let cancelled = false;
    const { promise: reading, resolve: started } =
      Promise.withResolvers<void>();
    const input = scopedInput(
      {
        metadata: { mimeType: null, byteSize: null, width: null, height: null },
        async openRead() {
          return new ReadableStream({
            pull() {
              started();
            },
            cancel() {
              cancelled = true;
            },
          });
        },
      },
      host.signal,
    );
    try {
      const pending = input.file.readBytes({
        maxBytes: 1024,
        signal: caller.signal,
      });
      await reading;
      (source === "host" ? host : caller).abort();
      await expect(pending).rejects.toThrow();
      expect(cancelled).toBe(true);
    } finally {
      await input.close();
    }
  },
);
