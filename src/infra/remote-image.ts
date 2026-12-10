import { Readable } from "node:stream";
import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import { request as http } from "node:http";
import { request as https } from "node:https";
import { AppError, uploadError } from "../core/errors";
import packageJson from "../../package.json";
const blocked = new BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const)
  blocked.addSubnet(address, prefix, "ipv4");
const global6 = new BlockList();
global6.addSubnet("2000::", 3, "ipv6");
blocked.addSubnet("2001::", 23, "ipv6");
blocked.addSubnet("2002::", 16, "ipv6");
blocked.addSubnet("2001:db8::", 32, "ipv6");
blocked.addSubnet("3fff::", 20, "ipv6");
export function publicImageAddress(address: string): boolean {
  const family = isIP(address);
  return family === 4
    ? !blocked.check(address, "ipv4")
    : family === 6 &&
        global6.check(address, "ipv6") &&
        !blocked.check(address, "ipv6");
}
const invalid = () =>
  new AppError("REMOTE_IMAGE_FAILED", "Could not download this image URL", 400);

interface RemoteDownloadPolicy {
  protocols: readonly string[];
  limit: number;
  timeoutMs: number;
  accept: string;
  onInvalid: () => AppError;
  onHttpError: (status: number) => AppError;
  onTooLarge?: (size?: number) => AppError;
  tooLargeMessage: string;
}

async function downloadPublicStream<T>(
  value: string,
  parent: AbortSignal | undefined,
  policy: RemoteDownloadPolicy,
  consume: (
    stream: ReadableStream<Uint8Array>,
    name: string,
    signal: AbortSignal,
  ) => Promise<T>,
): Promise<T> {
  const timeout = AbortSignal.timeout(policy.timeoutMs);
  const signal = parent ? AbortSignal.any([parent, timeout]) : timeout;
  try {
    let url = new URL(value);
    for (let redirects = 0; redirects <= 5; redirects++) {
      signal.throwIfAborted();
      if (
        !policy.protocols.includes(url.protocol) ||
        url.username ||
        url.password
      )
        throw policy.onInvalid();
      const hostname = url.hostname.replace(/^\[|\]$/g, "");
      const addresses = isIP(hostname)
        ? [{ address: hostname, family: isIP(hostname) }]
        : await lookup(hostname, { all: true });
      if (
        !addresses.length ||
        addresses.some((a) => !publicImageAddress(a.address))
      )
        throw policy.onInvalid();
      const address = addresses[0]!;
      // Connect to the checked IP; preserve Host and TLS verification for the original hostname.
      const response = await new Promise<import("node:http").IncomingMessage>(
        (resolve, reject) => {
          const request = (url.protocol === "https:" ? https : http)(
            {
              protocol: url.protocol,
              hostname: address.address,
              family: address.family,
              port: url.port || undefined,
              path: url.pathname + url.search,
              servername: isIP(hostname) ? undefined : hostname,
              headers: {
                host: url.host,
                "user-agent": `Picloom/${packageJson.version}`,
                accept: policy.accept,
                "accept-encoding": "identity",
              },
              signal,
              agent: false,
            },
            resolve,
          );
          request.on("error", reject);
          request.end();
        },
      );
      if ([301, 302, 303, 307, 308].includes(response.statusCode ?? 0)) {
        const location = response.headers.location;
        response.destroy();
        if (!location || redirects === 5) throw policy.onInvalid();
        url = new URL(location, url);
        continue;
      }
      if (response.statusCode !== 200) {
        const code = response.statusCode ?? 0;
        response.destroy();
        throw policy.onHttpError(code);
      }
      const contentLength = Number(response.headers["content-length"]);
      if (contentLength > policy.limit) {
        response.destroy();
        throw policy.onTooLarge
          ? policy.onTooLarge(
              Number.isSafeInteger(contentLength) ? contentLength : undefined,
            )
          : new AppError("TOO_LARGE", policy.tooLargeMessage, 413);
      }
      try {
        const name = decodeURIComponent(
          url.pathname.split("/").pop() || "remote-image",
        );
        let size = 0;
        const stream = (
          Readable.toWeb(response) as unknown as ReadableStream<Uint8Array>
        ).pipeThrough(
          new TransformStream<Uint8Array, Uint8Array>({
            transform(chunk, controller) {
              size += chunk.byteLength;
              if (size > policy.limit)
                throw policy.onTooLarge
                  ? policy.onTooLarge()
                  : new AppError("TOO_LARGE", policy.tooLargeMessage, 413);
              controller.enqueue(chunk);
            },
            flush() {
              if (!size) throw policy.onInvalid();
            },
          }),
        );
        return await consume(stream, name, signal);
      } finally {
        response.destroy();
      }
    }
    throw policy.onInvalid();
  } catch (e) {
    if (e instanceof AppError) throw e;
    throw policy.onInvalid();
  }
}

export async function downloadImage<T>(
  value: string,
  limit: number,
  parent: AbortSignal,
  consume: (
    stream: ReadableStream<Uint8Array>,
    name: string,
    signal: AbortSignal,
  ) => Promise<T>,
): Promise<T> {
  return downloadPublicStream(
    value,
    parent,
    {
      protocols: ["http:", "https:"],
      limit,
      timeoutMs: 30_000,
      accept: "image/*",
      onInvalid: invalid,
      onHttpError: () =>
        new AppError(
          "REMOTE_IMAGE_HTTP",
          "Image host rejected the download",
          400,
        ),
      onTooLarge: (size) =>
        uploadError(
          "TOO_LARGE",
          "Remote image exceeds the upload limit",
          413,
          "FILE_TOO_LARGE",
          size !== undefined ? { size, limit } : { limit },
        ),
      tooLargeMessage: "Remote image exceeds the upload limit",
    },
    consume,
  );
}

export interface PublicHttpsDownloadOptions {
  maxBytes: number;
  timeoutMs?: number;
  accept?: string;
  signal?: AbortSignal;
}

export type PublicHttpsFetcher = (
  url: string,
  options: PublicHttpsDownloadOptions,
) => Promise<Uint8Array>;

export const downloadPublicHttpsBytes: PublicHttpsFetcher = async (
  value,
  options,
) => {
  const unavailable = () =>
    new AppError(
      "MARKETPLACE_UNAVAILABLE",
      "Could not reach extension marketplace",
      502,
    );
  return downloadPublicStream(
    value,
    options.signal,
    {
      protocols: ["https:"],
      limit: options.maxBytes,
      timeoutMs: options.timeoutMs ?? 30_000,
      accept: options.accept ?? "*/*",
      onInvalid: unavailable,
      onHttpError: (status) =>
        new AppError(
          "MARKETPLACE_HTTP",
          `Marketplace upstream returned HTTP ${status}`,
          502,
        ),
      tooLargeMessage: "Marketplace resource exceeds size limit",
    },
    async (stream) => {
      const reader = stream.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      try {
        for (;;) {
          const { done, value: chunk } = await reader.read();
          if (done) break;
          total += chunk.byteLength;
          chunks.push(chunk);
        }
      } finally {
        reader.releaseLock();
      }
      const out = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        out.set(chunk, offset);
        offset += chunk.byteLength;
      }
      return out;
    },
  );
};
