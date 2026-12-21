import * as sdkFs from "@picloom/plugin-sdk/fs";
import { isPluginError, PluginError } from "@picloom/plugin-sdk";
import { reservedPrefix } from "../../shared/web-routes";
import { mkdir, open, readFile } from "node:fs/promises";
import { join } from "node:path";
import { AppError } from "../core/errors";
import type { FileInput, Metadata } from "../plugins/api";

export function prefix(value: string) {
  if (!value.startsWith("/") || !value.endsWith("/") || reservedPrefix(value))
    throw new AppError("INVALID_PREFIX", "Invalid public prefix");
  logicalKey(value.slice(1, -1));
  return value;
}

export function publicPathKey(pathname: string) {
  let path: string;
  try {
    path = decodeURIComponent(pathname);
  } catch {
    throw new AppError("INVALID_PATH", "Malformed URL");
  }
  if (!path.startsWith("/"))
    throw new AppError("INVALID_PATH", "Invalid public path");
  for (const segment of path.slice(1).split("/")) logicalKey(segment);
  return path;
}

export function publicPath(p: string, key: string) {
  return p + key.split("/").map(encodeURIComponent).join("/");
}

async function readStreamToBytes(
  stream: ReadableStream<Uint8Array>,
  maxBytes: number | undefined,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  const reader = stream.getReader();
  const abort = () => {
    void reader.cancel(signal?.reason).catch(() => {});
  };
  signal?.addEventListener("abort", abort, { once: true });
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      signal?.throwIfAborted();
      const { done, value } = await reader.read();
      signal?.throwIfAborted();
      if (done) break;
      total += value.byteLength;
      if (maxBytes !== undefined && total > maxBytes) {
        throw new PluginError("RESOURCE_LIMIT", "File exceeds size limit");
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks, total);
  } finally {
    signal?.removeEventListener("abort", abort);
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export function fileInput(path: string, metadata: Metadata) {
  return {
    metadata: Object.freeze({ ...metadata }),
    async openRead() {
      return Bun.file(path).stream();
    },
  };
}

export function scopedInput(
  input: Pick<FileInput, "metadata" | "openRead">,
  parent: AbortSignal,
) {
  const controller = new AbortController();
  const completions: Promise<void>[] = [];
  const signal = AbortSignal.any([parent, controller.signal]);
  const openScoped = async () => {
    signal.throwIfAborted();
    const stream = await input.openRead();
    let done!: () => void;
    completions.push(
      new Promise<void>((resolve) => {
        done = resolve;
      }),
    );
    return sdkFs.retainStream(stream, done, signal);
  };
  const file: FileInput = {
    metadata: input.metadata,
    openRead: openScoped,
    async readBytes(options) {
      const readSignal = options?.signal
        ? AbortSignal.any([signal, options.signal])
        : signal;
      readSignal.throwIfAborted();
      if (
        options?.maxBytes !== undefined &&
        input.metadata.byteSize !== null &&
        input.metadata.byteSize > options.maxBytes
      ) {
        throw new PluginError("RESOURCE_LIMIT", "File exceeds size limit");
      }
      return readStreamToBytes(
        await openScoped(),
        options?.maxBytes,
        readSignal,
      );
    },
  };
  return {
    file,
    async close() {
      controller.abort();
      await Promise.all(completions);
    },
  };
}

export class SourceReadError extends Error {
  constructor() {
    super("Source download failed");
  }
}

export function sourceReadStream(stream: ReadableStream<Uint8Array>) {
  const reader = stream.getReader();
  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        try {
          const next = await reader.read();
          if (next.done) {
            reader.releaseLock();
            controller.close();
          } else controller.enqueue(next.value);
        } catch {
          await reader.cancel().catch(() => {});
          reader.releaseLock();
          controller.error(new SourceReadError());
        }
      },
      async cancel(reason) {
        try {
          await reader.cancel(reason);
        } finally {
          reader.releaseLock();
        }
      },
    },
    { highWaterMark: 0 },
  );
}

export async function prefetchStream(
  stream: ReadableStream<Uint8Array>,
  signal: AbortSignal,
) {
  const reader = stream.getReader();
  const abort = () => {
    void reader.cancel(signal.reason).catch(() => {});
  };
  signal.addEventListener("abort", abort, { once: true });
  let first: Awaited<ReturnType<typeof reader.read>>;
  try {
    signal.throwIfAborted();
    first = await reader.read();
    signal.throwIfAborted();
  } catch (error) {
    await reader.cancel(error).catch(() => {});
    reader.releaseLock();
    throw error;
  } finally {
    signal.removeEventListener("abort", abort);
  }
  if (first.done) {
    reader.releaseLock();
    return new ReadableStream<Uint8Array>({
      start(c) {
        c.close();
      },
    });
  }
  return new ReadableStream<Uint8Array>(
    {
      start(c) {
        c.enqueue(first.value!);
      },
      async pull(c) {
        try {
          const next = await reader.read();
          if (next.done) {
            reader.releaseLock();
            c.close();
          } else c.enqueue(next.value);
        } catch (error) {
          reader.releaseLock();
          c.error(error);
        }
      },
      async cancel(reason) {
        try {
          await reader.cancel(reason);
        } finally {
          reader.releaseLock();
        }
      },
    },
    { highWaterMark: 0 },
  );
}

async function processIdentity(pid: number): Promise<string | undefined> {
  if (process.platform !== "linux") return undefined;
  try {
    const stat = await readFile(`/proc/${pid}/stat`, "utf8");
    const start = stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19];
    const boot = (
      await readFile("/proc/sys/kernel/random/boot_id", "utf8")
    ).trim();
    return `${boot}:${start}`;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

export async function workLock(root: string) {
  await mkdir(root, { recursive: true });
  const path = join(root, "service.lock");
  const token = crypto.randomUUID();
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const f = await open(path, "wx");
      try {
        await f.writeFile(
          JSON.stringify({
            pid: process.pid,
            token,
            processIdentity: await processIdentity(process.pid),
          }),
        );
      } finally {
        await f.close();
      }
      return async () => {
        try {
          const saved = JSON.parse(await readFile(path, "utf8"));
          if (saved.token === token) await remove(path);
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
        }
      };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      let saved: { pid: number; processIdentity?: string };
      try {
        saved = JSON.parse(await readFile(path, "utf8"));
      } catch {
        throw new Error(
          "Unreadable service.lock; verify no service is running before removing it",
        );
      }
      if (
        saved.processIdentity &&
        saved.processIdentity !== (await processIdentity(saved.pid))
      ) {
        await remove(path);
        continue;
      }
      try {
        process.kill(saved.pid, 0);
        throw new Error("Data directory is already in use", { cause: e });
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== "ESRCH") throw err;
      }
      await remove(path);
    }
  }
  throw new Error("Could not acquire data directory lock");
}

function fileError(error: unknown): never {
  if (isPluginError(error)) {
    const tooLarge =
      error.code === "TOO_LARGE" || error.code === "RESOURCE_LIMIT";
    throw new AppError(
      tooLarge ? "TOO_LARGE" : error.code,
      error.message,
      tooLarge ? 413 : 400,
    );
  }
  throw error;
}

export function logicalKey(key: string) {
  try {
    return sdkFs.logicalKey(key);
  } catch (error) {
    fileError(error);
  }
}

export function contained(root: string, key: string) {
  try {
    return sdkFs.contained(root, key);
  } catch (error) {
    fileError(error);
  }
}

export async function safePath(
  root: string,
  key: string,
  createParents = false,
) {
  try {
    return await sdkFs.safePath(root, key, createParents);
  } catch (error) {
    fileError(error);
  }
}

export async function writeStream(
  ...args: Parameters<typeof sdkFs.writeStream>
) {
  try {
    return await sdkFs.writeStream(...args);
  } catch (error) {
    fileError(error);
  }
}

export const remove = sdkFs.remove;
export const retainStream = sdkFs.retainStream;
