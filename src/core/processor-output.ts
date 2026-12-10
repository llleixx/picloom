import type { OutputToken } from "../plugins/api";
import type { UploadErrorReason } from "../../shared/api";
import type { TemporarySpace } from "../infra/temporary-space";
import { AppError } from "./errors";

function toStream(
  source: ReadableStream<Uint8Array> | Uint8Array,
): ReadableStream<Uint8Array> {
  if (source instanceof Uint8Array) {
    return new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(source);
        controller.close();
      },
    });
  }
  if (source && typeof (source as ReadableStream<Uint8Array>).getReader === "function") {
    return source;
  }
  throw new AppError("PLUGIN_OUTPUT", "Invalid output source", 500);
}

/** Outputs belong to one processor invocation, including all pending writes. */
export function processorOutputs(
  temporary: TemporarySpace,
  owned: Set<string>,
  maxBytes: number,
  signal: AbortSignal,
  tooLargeReason?: UploadErrorReason,
) {
  let active = true;
  const created = new Map<OutputToken, string>();
  const writes: Promise<void>[] = [];
  return {
    async writeOutput(
      source: ReadableStream<Uint8Array> | Uint8Array,
    ): Promise<OutputToken> {
      signal.throwIfAborted();
      if (!active) {
        throw new AppError("PLUGIN_OUTPUT", "Output scope has ended", 500);
      }
      const path = temporary.create();
      owned.add(path);
      const stream = toStream(source);
      const pending = temporary
        .write(path, stream, maxBytes, signal, tooLargeReason)
        .then(() => {});
      writes.push(pending);
      void pending.catch(() => {});
      await pending;
      const token = Object.freeze({}) as OutputToken;
      created.set(token, path);
      return token;
    },
    async accept(value: OutputToken) {
      const path = created.get(value);
      if (!path) {
        throw new AppError(
          "PLUGIN_OUTPUT",
          "Plugin returned an unowned output",
          500,
        );
      }
      await Promise.all(writes);
      signal.throwIfAborted();
      return path;
    },
    async close() {
      active = false;
      await Promise.allSettled(writes);
    },
  };
}
