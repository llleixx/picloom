import { createHash } from "node:crypto";
import { isIP } from "node:net";
import { Readable, Writable } from "node:stream";
import { FileType } from "basic-ftp";
import {
  definePlugin,
  isPluginError,
  PluginError,
  type Locator,
} from "@picloom/plugin-sdk";
import { logicalKey as storageKey, retainStream } from "@picloom/plugin-sdk/fs";
import {
  decodeCursor,
  encodeCursor,
  scanScope,
} from "@picloom/plugin-sdk/scan";
import { hasKnownFileSize } from "./listing";
import {
  FtpPool,
  type FtpSession,
  isFtpError,
  mapFtpError,
  type ParsedBasePath,
} from "./pool";

const PART_SUFFIX = ".picloom-part";
const MAX_SCAN_DEPTH = 64;

function validateHost(value: string): string {
  if (!value || value.length > 255 || /[\x00-\x20\x7f/\\?#@[\]]/.test(value)) {
    throw new Error("Invalid FTP host");
  }
  const ipVersion = isIP(value);
  if (ipVersion === 4 || ipVersion === 6) return value;
  if (value.includes(":")) throw new Error("Invalid FTP host");
  const parsed = new URL(`http://${value}`);
  if (
    !parsed.hostname ||
    parsed.port !== "" ||
    parsed.pathname !== "/" ||
    parsed.username ||
    parsed.password
  ) {
    throw new Error("Invalid FTP host");
  }
  return value;
}

function parseBasePath(value: string): ParsedBasePath {
  if (value === "") return { absolute: false, segments: [] };
  if (/[\\\x00-\x1f\x7f]/.test(value)) {
    throw new Error("Invalid FTP base directory");
  }
  if (value === "/") return { absolute: true, segments: [] };
  const absolute = value.startsWith("/");
  const body = (absolute ? value.slice(1) : value).replace(/\/$/, "");
  if (!body) throw new Error("Invalid FTP base directory");
  const segments = body.split("/");
  if (
    segments.some(
      (part) =>
        !part || part === "." || part === ".." || part.endsWith(PART_SUFFIX),
    )
  ) {
    throw new Error("Invalid FTP base directory");
  }
  return { absolute, segments };
}

function validatePublicBaseUrl(value: string): URL {
  const url = new URL(value);
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.href.includes("?") ||
    url.href.includes("#")
  ) {
    throw new Error("Invalid public base URL");
  }
  return url;
}

function validKey(value: string): string {
  let normalized: string;
  try {
    normalized = storageKey(value);
  } catch {
    throw new PluginError("INVALID_INPUT", "Invalid FTP object path", {
      retryable: false,
    });
  }
  if (normalized.split("/").some((part) => part.endsWith(PART_SUFFIX))) {
    throw new PluginError("INVALID_INPUT", "Reserved FTP temporary path", {
      retryable: false,
    });
  }
  return normalized;
}

function splitDirAndName(relativeKey: string): {
  dir: string;
  fileName: string;
} {
  const slash = relativeKey.lastIndexOf("/");
  return slash === -1
    ? { dir: "", fileName: relativeKey }
    : {
        dir: relativeKey.slice(0, slash),
        fileName: relativeKey.slice(slash + 1),
      };
}

function tempFileName(
  operationId: string,
  relativeKey: string,
  fileName: string,
): string {
  const opHash = createHash("sha256")
    .update(`${operationId}\0${relativeKey}`)
    .digest("hex")
    .slice(0, 16);
  const safePrefix =
    Buffer.byteLength(fileName, "utf8") > 180
      ? createHash("sha256").update(fileName).digest("hex").slice(0, 32)
      : fileName;
  return `${safePrefix}.${opHash}${PART_SUFFIX}`;
}

class KeyLock {
  private readonly locks = new Map<string, Promise<void>>();

  async run<T>(
    key: string,
    signal: AbortSignal,
    fn: () => Promise<T>,
  ): Promise<T> {
    while (true) {
      signal.throwIfAborted();
      const pending = this.locks.get(key);
      if (!pending) break;
      await new Promise<void>((resolve, reject) => {
        const onAbort = () => reject(signal.reason);
        signal.addEventListener("abort", onAbort, { once: true });
        if (signal.aborted) {
          signal.removeEventListener("abort", onAbort);
          reject(signal.reason);
          return;
        }
        void pending.finally(() => {
          signal.removeEventListener("abort", onAbort);
          resolve();
        });
      });
    }
    signal.throwIfAborted();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.locks.set(key, gate);
    try {
      return await fn();
    } finally {
      if (this.locks.get(key) === gate) this.locks.delete(key);
      release();
    }
  }
}

/**
 * Shared across hot-reloaded instances of the same storage source ID (`${instanceId}\0${storageKey}`)
 * so draining writes on a retired runtime cannot race with writes on the newly activated runtime.
 */
const sharedKeyLocks = new KeyLock();

interface ParsedEntry {
  readonly name: string;
  readonly directory: boolean;
  readonly byteSize?: number;
}

function classifyDirectoryError(
  operation: string,
  error: unknown,
  signal: AbortSignal,
): Error {
  if (signal.aborted) throw signal.reason;
  if (isPluginError(error)) return error;
  if (
    isFtpError(error) &&
    (error.code === 550 ||
      error.code === 530 ||
      error.code === 532 ||
      error.code === 332)
  ) {
    return new PluginError("ACCESS_DENIED", "FTP directory access denied", {
      retryable: false,
    });
  }
  return mapFtpError(operation, error, signal);
}

export const ftpStorage = definePlugin({
  id: "builtin.ftp",
  version: "1.0.0",
  kind: "storage",
  defaultLocale: "en-US",
  messages: {
    "en-US": {
      "package.name": "FTP Storage",
      "package.description":
        "Store and read files over FTP or FTPS with passive-mode streaming.",
      "settings.host.label": "FTP host",
      "settings.host.description":
        "Server hostname or IP address without scheme, port, or path.",
      "settings.port.label": "Port",
      "settings.tls.label": "Encryption",
      "settings.tls.options.explicit": "Explicit FTPS (AUTH TLS)",
      "settings.tls.options.implicit": "Implicit FTPS",
      "settings.tls.options.none": "Plain FTP (unencrypted)",
      "settings.basePath.label": "Base directory",
      "settings.basePath.description":
        "Directory relative to the login directory, or an absolute path starting with /. Leave empty to use the login directory.",
      "settings.username.label": "Username",
      "settings.password.label": "Password",
      "settings.readMode.label": "Read mode",
      "settings.readMode.options.proxy": "Application proxy",
      "settings.readMode.options.public": "Public URL redirect",
      "settings.publicBaseUrl.label": "Public base URL",
      "settings.publicBaseUrl.description":
        "Public HTTP(S) root URL corresponding to the base directory. Files must already be publicly accessible.",
      "settings.tlsVerify.label": "Verify TLS certificate",
      "settings.tlsVerify.description":
        "Validate the server certificate when FTPS is enabled. Disable only for trusted self-signed certificates.",
      "settings.maxConnections.label": "Max concurrent connections",
      "settings.timeoutMs.label": "Timeout (ms)",
    },
    "zh-CN": {
      "package.name": "FTP 存储",
      "package.description":
        "通过被动模式 FTP 或 FTPS 保存并以流式方式读取文件。",
      "settings.host.label": "FTP 主机",
      "settings.host.description":
        "服务器域名或 IP 地址，不含协议前缀、端口或路径。",
      "settings.port.label": "端口",
      "settings.tls.label": "加密方式",
      "settings.tls.options.explicit": "显式 FTPS（AUTH TLS）",
      "settings.tls.options.implicit": "隐式 FTPS",
      "settings.tls.options.none": "明文 FTP（不加密）",
      "settings.basePath.label": "基础目录",
      "settings.basePath.description":
        "相对于登录初始目录的子目录，或以 / 开头的绝对路径；留空使用登录初始目录。",
      "settings.username.label": "用户名",
      "settings.password.label": "密码",
      "settings.readMode.label": "读取方式",
      "settings.readMode.options.proxy": "应用转发",
      "settings.readMode.options.public": "公开地址重定向",
      "settings.publicBaseUrl.label": "公开访问基础 URL",
      "settings.publicBaseUrl.description":
        "与基础目录对应的公开 HTTP(S) 根地址；文件需已允许通过该地址公开访问。",
      "settings.tlsVerify.label": "校验 TLS 证书",
      "settings.tlsVerify.description":
        "启用 FTPS 时验证服务端证书；仅在受信任的自签名证书环境下关闭。",
      "settings.maxConnections.label": "最大并发连接数",
      "settings.timeoutMs.label": "超时（毫秒）",
    },
  },
  configSchemaVersion: 1,
  configSchema: {
    type: "object",
    properties: {
      host: {
        "x-ui": {
          labelKey: "settings.host.label",
          descriptionKey: "settings.host.description",
        },
        type: "string",
        minLength: 1,
        maxLength: 255,
        "x-immutable": true,
      },
      port: {
        "x-ui": { labelKey: "settings.port.label" },
        type: "integer",
        minimum: 1,
        maximum: 65535,
        default: 21,
        "x-immutable": true,
      },
      tls: {
        "x-ui": {
          labelKey: "settings.tls.label",
          enumKeys: [
            "settings.tls.options.explicit",
            "settings.tls.options.implicit",
            "settings.tls.options.none",
          ],
        },
        type: "string",
        enum: ["explicit", "implicit", "none"],
        default: "explicit",
      },
      basePath: {
        "x-ui": {
          labelKey: "settings.basePath.label",
          descriptionKey: "settings.basePath.description",
        },
        type: "string",
        default: "",
        "x-immutable": true,
      },
      username: {
        "x-ui": { labelKey: "settings.username.label" },
        type: "string",
        minLength: 1,
        pattern: "^[^\\u0000-\\u001f\\u007f]+$",
        "x-sensitive": true,
        "x-immutable": true,
      },
      password: {
        "x-ui": { labelKey: "settings.password.label" },
        type: "string",
        minLength: 1,
        pattern: "^[^\\u0000-\\u001f\\u007f]+$",
        "x-sensitive": true,
      },
      readMode: {
        "x-ui": {
          labelKey: "settings.readMode.label",
          enumKeys: [
            "settings.readMode.options.proxy",
            "settings.readMode.options.public",
          ],
        },
        type: "string",
        enum: ["proxy", "public"],
        default: "proxy",
      },
      publicBaseUrl: {
        "x-ui": {
          labelKey: "settings.publicBaseUrl.label",
          descriptionKey: "settings.publicBaseUrl.description",
          visibleWhen: { path: "/readMode", equals: "public" },
        },
        type: "string",
        format: "uri",
      },
      tlsVerify: {
        "x-ui": {
          labelKey: "settings.tlsVerify.label",
          descriptionKey: "settings.tlsVerify.description",
          advanced: true,
        },
        type: "boolean",
        default: true,
      },
      maxConnections: {
        "x-ui": { labelKey: "settings.maxConnections.label", advanced: true },
        type: "integer",
        minimum: 1,
        maximum: 16,
        default: 4,
      },
      timeoutMs: {
        "x-ui": { labelKey: "settings.timeoutMs.label", advanced: true },
        type: "integer",
        minimum: 100,
        maximum: 120000,
        default: 30000,
      },
    },
    allOf: [
      {
        if: {
          properties: { readMode: { const: "public" } },
          required: ["readMode"],
        },
        then: { required: ["publicBaseUrl"] },
      },
    ],
    required: [
      "host",
      "port",
      "tls",
      "username",
      "password",
      "readMode",
      "tlsVerify",
      "maxConnections",
      "timeoutMs",
    ],
    additionalProperties: false,
  },
  async validateConfig(config) {
    const errors: Array<{ path: string; message: string }> = [];
    try {
      validateHost(String(config.host ?? ""));
    } catch {
      errors.push({ path: "/host", message: "Invalid FTP host" });
    }
    try {
      parseBasePath(String(config.basePath ?? ""));
    } catch {
      errors.push({ path: "/basePath", message: "Invalid base directory" });
    }
    if (config.publicBaseUrl !== undefined) {
      try {
        validatePublicBaseUrl(String(config.publicBaseUrl));
      } catch {
        errors.push({
          path: "/publicBaseUrl",
          message: "Invalid public base URL",
        });
      }
    }
    return errors;
  },
  async createInstance({ id: instanceId, config, services }) {
    const secrets = await services.readSecrets();
    const host = validateHost(String(config.host));
    const basePath = parseBasePath(String(config.basePath ?? ""));
    const publicBase =
      config.readMode === "public"
        ? validatePublicBaseUrl(String(config.publicBaseUrl))
        : null;
    const pool = new FtpPool({
      host,
      port: Number(config.port),
      tls: config.tls as "explicit" | "implicit" | "none",
      tlsVerify: Boolean(config.tlsVerify),
      basePath,
      username: String(secrets.username),
      password: String(secrets.password),
      maxConnections: Number(config.maxConnections),
      timeoutMs: Number(config.timeoutMs),
    });

    const key = (logical: string, locator: Locator): string => {
      if (locator === null) return validKey(logical);
      if (typeof locator === "object" && typeof locator.key === "string") {
        return validKey(locator.key);
      }
      throw new PluginError("INVALID_INPUT", "Invalid FTP locator", {
        retryable: false,
      });
    };

    const readParsedDirectory = async (
      session: FtpSession,
      signal: AbortSignal,
    ): Promise<{
      entries: ParsedEntry[];
      symlinks: Set<string>;
    }> => {
      let rawEntries;
      try {
        rawEntries = await session.listCurrentDirectory(signal);
      } catch (listErr) {
        throw mapFtpError("LIST", listErr, signal);
      }
      const seen = new Set<string>();
      const symlinks = new Set<string>();
      const entries: ParsedEntry[] = [];
      for (const raw of rawEntries) {
        if (raw.name === "." || raw.name === "..") continue;
        if (seen.has(raw.name)) {
          throw new PluginError(
            "INVALID_DATA",
            "FTP server returned duplicate directory entries",
            { retryable: false },
          );
        }
        seen.add(raw.name);
        if (raw.type === FileType.SymbolicLink) {
          symlinks.add(raw.name);
          continue;
        }
        if (raw.type === FileType.Directory) {
          if (raw.name.endsWith(PART_SUFFIX)) continue;
          entries.push({ name: raw.name, directory: true });
        } else if (raw.type === FileType.File) {
          if (raw.name.endsWith(PART_SUFFIX)) continue;
          const knownSize = hasKnownFileSize(raw);
          if (
            knownSize &&
            (raw.size === undefined ||
              !Number.isSafeInteger(raw.size) ||
              raw.size < 0)
          ) {
            throw new PluginError(
              "INVALID_DATA",
              "FTP server returned an invalid file size",
              { retryable: false },
            );
          }
          entries.push({
            name: raw.name,
            directory: false,
            byteSize: knownSize ? raw.size : undefined,
          });
        } else {
          throw new PluginError(
            "INVALID_DATA",
            "FTP server returned an unrecognized entry type",
            { retryable: false },
          );
        }
      }
      entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
      return { entries, symlinks };
    };

    const ensureDirectory = async (
      session: FtpSession,
      relativeDir: string,
      signal: AbortSignal,
    ): Promise<void> => {
      const fullTargetDir = session.resolvePath(relativeDir);
      try {
        await session.runStep("CWD", signal, () =>
          session.client.cd(fullTargetDir),
        );
        return;
      } catch (error) {
        if (!isFtpError(error) || (error.code !== 550 && error.code !== 553)) {
          throw mapFtpError("CWD", error, signal);
        }
      }

      const anchor = basePath.absolute ? "/" : session.loginDir;
      const segments = [
        ...basePath.segments,
        ...(relativeDir ? relativeDir.split("/") : []),
      ];
      let current = anchor;
      await session
        .runStep("CWD", signal, () => session.client.cd(current))
        .catch((error) => {
          throw mapFtpError("CWD", error, signal);
        });

      for (const segment of segments) {
        current = current === "/" ? `/${segment}` : `${current}/${segment}`;
        try {
          await session.runStep("CWD", signal, () =>
            session.client.cd(current),
          );
        } catch (cwdErr) {
          if (
            !isFtpError(cwdErr) ||
            (cwdErr.code !== 550 && cwdErr.code !== 553)
          ) {
            throw mapFtpError("CWD", cwdErr, signal);
          }
          let mkdError: unknown;
          try {
            await session.runStep("MKD", signal, () =>
              session.client.send(`MKD ${current}`),
            );
          } catch (mkdErr) {
            if (
              !isFtpError(mkdErr) ||
              (mkdErr.code !== 550 &&
                mkdErr.code !== 521 &&
                mkdErr.code !== 553)
            ) {
              throw mapFtpError("MKD", mkdErr, signal);
            }
            mkdError = mkdErr;
          }
          try {
            await session.runStep("CWD", signal, () =>
              session.client.cd(current),
            );
          } catch (verifyErr) {
            throw mapFtpError("MKD", mkdError ?? verifyErr, signal);
          }
        }
      }
    };

    const checkExistsInDir = async (
      session: FtpSession,
      fullPath: string,
      fullDir: string,
      fileName: string,
      signal: AbortSignal,
      alreadyInDir: boolean,
    ): Promise<boolean> => {
      try {
        await session.runStep("SIZE", signal, () =>
          session.client.size(fullPath),
        );
        return true;
      } catch (error) {
        if (!isFtpError(error) || ![500, 502, 504, 550].includes(error.code)) {
          throw mapFtpError("SIZE", error, signal);
        }
      }
      if (!alreadyInDir) {
        try {
          await session.runStep("CWD", signal, () =>
            session.client.cd(fullDir),
          );
        } catch (cwdErr) {
          throw mapFtpError("CWD", cwdErr, signal);
        }
      }
      let entries;
      try {
        entries = await session.listCurrentDirectory(signal);
      } catch (listErr) {
        throw mapFtpError("LIST", listErr, signal);
      }
      return entries.some(
        (entry) =>
          entry.name !== "." && entry.name !== ".." && entry.name === fileName,
      );
    };

    const inspectMissingTarget = async (
      session: FtpSession,
      relativeKey: string,
      signal: AbortSignal,
      expectDirectory = false,
    ): Promise<"absent" | "exists" | "not_directory"> => {
      const fullTarget = session.resolvePath(relativeKey);
      if (!expectDirectory) {
        try {
          await session.runStep("SIZE", signal, () =>
            session.client.size(fullTarget),
          );
          return "exists";
        } catch (error) {
          if (
            !isFtpError(error) ||
            ![500, 502, 504, 550].includes(error.code)
          ) {
            throw mapFtpError("SIZE", error, signal);
          }
        }
      }

      try {
        await session.runStep("CWD", signal, () =>
          session.client.cd(session.rootDir),
        );
      } catch (rootErr) {
        if (isFtpError(rootErr) && rootErr.code === 550) {
          const slash = session.rootDir.lastIndexOf("/");
          const parentOfRoot =
            slash <= 0 ? "/" : session.rootDir.slice(0, slash);
          const rootName = session.rootDir.slice(slash + 1);
          if (!rootName) throw classifyDirectoryError("CWD", rootErr, signal);
          try {
            await session.runStep("CWD", signal, () =>
              session.client.cd(parentOfRoot),
            );
            const parentEntries = await session.listCurrentDirectory(signal);
            const foundRoot = parentEntries.find((e) => e.name === rootName);
            if (!foundRoot) return "absent";
            if (!foundRoot.isDirectory) return "not_directory";
          } catch (e) {
            throw classifyDirectoryError("LIST", e, signal);
          }
          throw new PluginError(
            "ACCESS_DENIED",
            "FTP directory access denied",
            {
              retryable: false,
            },
          );
        }
        throw mapFtpError("CWD", rootErr, signal);
      }

      if (!relativeKey) return "exists";
      const parts = relativeKey.split("/");
      const fileName = parts.pop()!;
      let current = session.rootDir;
      for (const dirSegment of parts) {
        const next =
          current === "/" ? `/${dirSegment}` : `${current}/${dirSegment}`;
        try {
          await session.runStep("CWD", signal, () => session.client.cd(next));
          current = next;
        } catch (dirErr) {
          if (isFtpError(dirErr) && dirErr.code === 550) {
            let listing;
            try {
              listing = await session.listCurrentDirectory(signal);
            } catch (listErr) {
              throw classifyDirectoryError("LIST", listErr, signal);
            }
            const found = listing.find((e) => e.name === dirSegment);
            if (!found || !found.isDirectory) return "absent";
            throw new PluginError(
              "ACCESS_DENIED",
              "FTP directory access denied",
              { retryable: false },
            );
          }
          throw mapFtpError("CWD", dirErr, signal);
        }
      }

      try {
        const entries = await session.listCurrentDirectory(signal);
        const found = entries.find((e) => e.name === fileName);
        if (!found) return "absent";
        if (expectDirectory && !found.isDirectory) return "not_directory";
        return "exists";
      } catch (listErr) {
        throw classifyDirectoryError("LIST", listErr, signal);
      }
    };

    const verifyNonSymlinkAncestors = async (
      session: FtpSession,
      relativeDir: string,
      signal: AbortSignal,
    ): Promise<void> => {
      if (!relativeDir) return;
      try {
        await session.runStep("CWD", signal, () =>
          session.client.cd(session.rootDir),
        );
      } catch (rootErr) {
        if (isFtpError(rootErr) && rootErr.code === 550) {
          const status = await inspectMissingTarget(session, "", signal, true);
          if (status === "absent") {
            throw new PluginError(
              "NOT_FOUND",
              "FTP scan directory does not exist",
              { retryable: false },
            );
          }
          if (status === "not_directory") {
            throw new PluginError(
              "INVALID_INPUT",
              "FTP base path is not a directory",
              { retryable: false },
            );
          }
        }
        throw classifyDirectoryError("CWD", rootErr, signal);
      }

      let current = session.rootDir;
      for (const segment of relativeDir.split("/")) {
        const { entries, symlinks } = await readParsedDirectory(
          session,
          signal,
        );
        if (symlinks.has(segment)) {
          throw new PluginError(
            "INVALID_INPUT",
            "FTP scan scope cannot traverse symbolic links",
            { retryable: false },
          );
        }
        const match = entries.find((e) => e.name === segment);
        if (!match) {
          throw new PluginError(
            "NOT_FOUND",
            "FTP scan directory does not exist",
            { retryable: false },
          );
        }
        if (!match.directory) {
          throw new PluginError(
            "INVALID_INPUT",
            "FTP scan scope is not a directory",
            { retryable: false },
          );
        }
        current = current === "/" ? `/${segment}` : `${current}/${segment}`;
        try {
          await session.runStep("CWD", signal, () =>
            session.client.cd(current),
          );
        } catch (cwdErr) {
          throw classifyDirectoryError("CWD", cwdErr, signal);
        }
      }
    };

    return {
      async listFiles({ scope: inputScope, cursor, limit }, ctx) {
        ctx.signal.throwIfAborted();
        const scope = scanScope(inputScope);
        if (scope) validKey(scope);
        type Frame = { directory: string; after: string };
        const stack = decodeCursor<Frame[]>(cursor, scope) ?? [
          { directory: scope, after: "" },
        ];
        if (
          !Number.isSafeInteger(limit) ||
          limit < 1 ||
          limit > 1000 ||
          !Array.isArray(stack) ||
          !stack.length ||
          stack.length > MAX_SCAN_DEPTH ||
          stack.some(
            (frame) =>
              !frame ||
              typeof frame.directory !== "string" ||
              typeof frame.after !== "string" ||
              frame.after.includes("/") ||
              frame.after.includes("\\") ||
              /[\x00-\x1f\x7f]/.test(frame.after) ||
              (scope &&
                frame.directory !== scope &&
                !frame.directory.startsWith(scope + "/")),
          )
        ) {
          throw new PluginError(
            "INVALID_INPUT",
            "Invalid scan cursor or limit",
            { retryable: false },
          );
        }
        for (let i = 0; i < stack.length; i++) {
          const frame = stack[i]!;
          if (frame.directory) validKey(frame.directory);
          if (i > 0) {
            const parentDir = stack[i - 1]!.directory;
            const expectedPrefix = parentDir ? `${parentDir}/` : "";
            if (
              !frame.directory.startsWith(expectedPrefix) ||
              frame.directory.slice(expectedPrefix.length).includes("/")
            ) {
              throw new PluginError("INVALID_INPUT", "Invalid scan cursor", {
                retryable: false,
              });
            }
          }
        }

        const lease = await pool.acquire(ctx.signal);
        const { session } = lease;
        try {
          const deepestInitial = stack.at(-1)!.directory;
          if (deepestInitial) {
            await verifyNonSymlinkAncestors(
              session,
              deepestInitial,
              ctx.signal,
            );
          }

          const pages = new Map<Frame, ParsedEntry[]>();
          const items: Array<{
            storageKey: string;
            locator: { key: string };
            byteSize?: number;
          }> = [];
          let requests = 0;

          while (stack.length && items.length < limit) {
            ctx.signal.throwIfAborted();
            const frame = stack.at(-1)!;
            let entries = pages.get(frame);
            if (!entries) {
              if (requests++ >= 8) break;
              const targetDir = session.resolvePath(frame.directory);
              try {
                await session.runStep("CWD", ctx.signal, () =>
                  session.client.cd(targetDir),
                );
              } catch (cwdErr) {
                if (isFtpError(cwdErr) && cwdErr.code === 550) {
                  const status = await inspectMissingTarget(
                    session,
                    frame.directory,
                    ctx.signal,
                    true,
                  );
                  if (status === "absent") {
                    throw new PluginError(
                      "NOT_FOUND",
                      "FTP scan directory does not exist",
                      { retryable: false },
                    );
                  }
                  if (status === "not_directory") {
                    throw new PluginError(
                      "INVALID_INPUT",
                      "FTP scan scope is not a directory",
                      { retryable: false },
                    );
                  }
                  throw new PluginError(
                    "ACCESS_DENIED",
                    "FTP scan directory is not accessible",
                    { retryable: false },
                  );
                }
                throw mapFtpError("CWD", cwdErr, ctx.signal);
              }

              entries = (await readParsedDirectory(session, ctx.signal))
                .entries;
              pages.set(frame, entries);
            }

            let descended = false;
            for (const entry of entries) {
              if (entry.name <= frame.after) continue;
              frame.after = entry.name;
              const path = validKey(
                frame.directory
                  ? `${frame.directory}/${entry.name}`
                  : entry.name,
              );
              if (entry.directory) {
                if (stack.length >= MAX_SCAN_DEPTH) {
                  throw new PluginError(
                    "INVALID_INPUT",
                    "Scan is too deep; choose a narrower scope",
                    { retryable: false },
                  );
                }
                stack.push({ directory: path, after: "" });
                descended = true;
                break;
              }
              items.push({
                storageKey: path,
                locator: { key: path },
                byteSize: entry.byteSize,
              });
              if (items.length >= limit) break;
            }
            if (!descended && items.length < limit) {
              stack.pop();
              pages.delete(frame);
            }
          }

          const nextCursor = stack.length ? encodeCursor(scope, stack) : null;
          return { items, nextCursor };
        } finally {
          lease.release();
        }
      },

      async write({ operationId, storageKey: logical, file }, ctx) {
        ctx.signal.throwIfAborted();
        const size = file.metadata.byteSize;
        if (size === null || !Number.isSafeInteger(size) || size < 0) {
          throw new PluginError(
            "INVALID_INPUT",
            "FTP upload requires a known non-negative file size",
            { retryable: false },
          );
        }
        const path = validKey(logical);
        const { dir, fileName } = splitDirAndName(path);
        const tempName = tempFileName(operationId, path, fileName);
        const tempRelative = dir ? `${dir}/${tempName}` : tempName;

        return sharedKeyLocks.run(
          `${instanceId}\0${path}`,
          ctx.signal,
          async () => {
            const lease = await pool.acquire(ctx.signal);
            const { session } = lease;
            let tempCreated = false;
            try {
              ctx.signal.throwIfAborted();
              await ensureDirectory(session, dir, ctx.signal);
              const fullDir = session.resolvePath(dir);
              const fullTarget = session.resolvePath(path);
              const fullTemp = session.resolvePath(tempRelative);

              if (
                await checkExistsInDir(
                  session,
                  fullTarget,
                  fullDir,
                  fileName,
                  ctx.signal,
                  true,
                )
              ) {
                throw new PluginError("CONFLICT", "FTP object already exists", {
                  retryable: false,
                });
              }

              ctx.signal.throwIfAborted();
              const reader = (await file.openRead()).getReader();
              let bytes = 0;
              let complete = false;
              let streamError: unknown;

              const abortTransfer = () => {
                void reader.cancel(ctx.signal.reason).catch(() => {});
                lease.destroy();
              };
              ctx.signal.addEventListener("abort", abortTransfer, {
                once: true,
              });

              const source = new Readable({
                async read() {
                  try {
                    ctx.signal.throwIfAborted();
                    const chunk = await reader.read();
                    ctx.signal.throwIfAborted();
                    if (chunk.done) {
                      if (bytes !== size) {
                        const err = new PluginError(
                          "INVALID_DATA",
                          "Incomplete FTP upload input",
                          { retryable: false },
                        );
                        streamError = err;
                        this.destroy(err);
                        return;
                      }
                      complete = true;
                      this.push(null);
                    } else {
                      bytes += chunk.value.byteLength;
                      if (bytes > size) {
                        const err = new PluginError(
                          "INVALID_DATA",
                          "Oversized FTP upload input",
                          { retryable: false },
                        );
                        streamError = err;
                        this.destroy(err);
                        return;
                      }
                      this.push(
                        Buffer.from(
                          chunk.value.buffer,
                          chunk.value.byteOffset,
                          chunk.value.byteLength,
                        ),
                      );
                    }
                  } catch (err) {
                    streamError = err;
                    this.destroy(
                      err instanceof Error ? err : new Error(String(err)),
                    );
                  }
                },
              });

              try {
                if (ctx.signal.aborted) {
                  abortTransfer();
                  throw ctx.signal.reason;
                }
                tempCreated = true;
                await session.client.uploadFrom(source, fullTemp);
                ctx.signal.throwIfAborted();
                if (streamError) throw streamError;
                if (!complete || bytes !== size) {
                  throw new PluginError(
                    "INVALID_DATA",
                    "FTP server accepted an incomplete upload",
                    { retryable: false },
                  );
                }
              } catch (uploadErr) {
                if (ctx.signal.aborted) throw ctx.signal.reason;
                if (streamError && isPluginError(streamError)) {
                  throw streamError;
                }
                throw mapFtpError("STOR", uploadErr, ctx.signal);
              } finally {
                ctx.signal.removeEventListener("abort", abortTransfer);
                source.destroy();
                await reader.cancel().catch(() => {});
                reader.releaseLock();
              }

              if (
                await checkExistsInDir(
                  session,
                  fullTarget,
                  fullDir,
                  fileName,
                  ctx.signal,
                  false,
                )
              ) {
                throw new PluginError("CONFLICT", "FTP object already exists", {
                  retryable: false,
                });
              }

              try {
                await session.runStep("RNTO", ctx.signal, () =>
                  session.client.rename(fullTemp, fullTarget),
                );
                tempCreated = false;
              } catch (renameErr) {
                if (
                  isFtpError(renameErr) &&
                  (renameErr.code === 550 || renameErr.code === 553)
                ) {
                  const existsNow = await checkExistsInDir(
                    session,
                    fullTarget,
                    fullDir,
                    fileName,
                    ctx.signal,
                    false,
                  ).catch(() => false);
                  if (existsNow) {
                    throw new PluginError(
                      "CONFLICT",
                      "FTP object already exists",
                      { retryable: false },
                    );
                  }
                }
                throw mapFtpError("RNTO", renameErr, ctx.signal);
              }

              return { locator: { key: path } };
            } catch (error) {
              if (tempCreated && !session.closed && !ctx.signal.aborted) {
                const fullTemp = session.resolvePath(tempRelative);
                await session
                  .runStep("DELE", ctx.signal, () =>
                    session.client.remove(fullTemp, true),
                  )
                  .catch(() => {});
              }
              throw error;
            } finally {
              lease.release();
            }
          },
        );
      },

      async read({ storageKey: logical, locator, mode }, ctx) {
        ctx.signal.throwIfAborted();
        const targetKey = key(logical, locator);
        if (mode === "auto" && publicBase !== null) {
          const encoded = targetKey
            .split("/")
            .map(encodeURIComponent)
            .join("/");
          return {
            type: "redirect",
            url: publicBase.href.replace(/\/+$/, "") + "/" + encoded,
          };
        }

        const lease = await pool.acquire(ctx.signal);
        const { session } = lease;
        if (ctx.signal.aborted) {
          lease.destroy();
          throw ctx.signal.reason;
        }
        const remotePath = session.resolvePath(targetKey);

        let streamController!: ReadableStreamDefaultController<Uint8Array>;
        let pendingWrite:
          | { chunk: Uint8Array; callback: (error?: Error | null) => void }
          | undefined;
        let dataFinished = false;
        let downloadOk = false;
        let terminated = false;

        let startSettled = false;
        let resolveStart!: () => void;
        let rejectStart!: (reason: unknown) => void;
        const started = new Promise<void>((resolve, reject) => {
          resolveStart = () => {
            if (!startSettled) {
              startSettled = true;
              resolve();
            }
          };
          rejectStart = (reason) => {
            if (!startSettled) {
              startSettled = true;
              reject(reason);
            }
          };
        });

        const maybeCloseStream = () => {
          if (terminated || pendingWrite || !dataFinished || !downloadOk) {
            return;
          }
          terminated = true;
          lease.release();
          try {
            streamController.close();
          } catch {}
        };

        const abortRead = (reason: unknown) => {
          if (terminated) return;
          terminated = true;
          if (pendingWrite) {
            const { callback } = pendingWrite;
            pendingWrite = undefined;
            callback(new Error("Stream aborted"));
          }
          destination.destroy();
          lease.destroy();
          rejectStart(reason);
        };

        const destination = new Writable({
          write(chunk: Buffer, _encoding, callback) {
            if (terminated) {
              callback();
              return;
            }
            const copy = new Uint8Array(chunk.byteLength);
            copy.set(chunk);
            resolveStart();
            if ((streamController.desiredSize ?? 0) > 0) {
              streamController.enqueue(copy);
              callback();
            } else {
              pendingWrite = { chunk: copy, callback };
            }
          },
          final(callback) {
            dataFinished = true;
            callback();
          },
        });

        const webStream = new ReadableStream<Uint8Array>(
          {
            start(controller) {
              streamController = controller;
            },
            pull(controller) {
              if (pendingWrite) {
                const { chunk, callback } = pendingWrite;
                pendingWrite = undefined;
                controller.enqueue(chunk);
                callback();
              }
              maybeCloseStream();
            },
            cancel() {
              abortRead(new Error("Stream cancelled"));
            },
          },
          { highWaterMark: 4 },
        );

        const onSignalAbort = () => {
          abortRead(ctx.signal.reason);
        };
        ctx.signal.addEventListener("abort", onSignalAbort, { once: true });
        if (ctx.signal.aborted) {
          ctx.signal.removeEventListener("abort", onSignalAbort);
          onSignalAbort();
          throw ctx.signal.reason;
        }

        void session.client
          .downloadTo(destination, remotePath)
          .then(
            () => {
              downloadOk = true;
              resolveStart();
              maybeCloseStream();
            },
            (err) => {
              if (!startSettled) {
                rejectStart(err);
                return;
              }
              if (terminated) return;
              terminated = true;
              lease.destroy();
              try {
                if (!ctx.signal.aborted) {
                  streamController.error(mapFtpError("RETR", err, ctx.signal));
                }
              } catch {}
            },
          )
          .finally(() => {
            ctx.signal.removeEventListener("abort", onSignalAbort);
          });

        try {
          await started;
        } catch (err) {
          ctx.signal.removeEventListener("abort", onSignalAbort);
          if (ctx.signal.aborted) {
            lease.destroy();
            throw ctx.signal.reason;
          }
          if (isFtpError(err) && err.code === 550 && !session.closed) {
            try {
              const status = await inspectMissingTarget(
                session,
                targetKey,
                ctx.signal,
              );
              lease.release();
              if (status === "absent") {
                throw new PluginError("NOT_FOUND", "FTP object not found", {
                  retryable: false,
                });
              }
              throw new PluginError("ACCESS_DENIED", "FTP read access denied", {
                retryable: false,
              });
            } catch (inspectErr) {
              lease.release();
              if (isPluginError(inspectErr)) throw inspectErr;
              throw mapFtpError("RETR", inspectErr, ctx.signal);
            }
          }
          lease.destroy();
          throw mapFtpError("RETR", err, ctx.signal);
        }

        return {
          type: "stream",
          stream: retainStream(
            webStream,
            () => {
              if (downloadOk && dataFinished) lease.release();
              else lease.destroy();
            },
            ctx.signal,
          ),
        };
      },

      async delete({ storageKey: logical, locator }, ctx) {
        ctx.signal.throwIfAborted();
        if (locator === null) {
          throw new PluginError(
            "INVALID_INPUT",
            "Missing confirmed FTP locator",
            { retryable: false },
          );
        }
        const targetKey = key(logical, locator);
        const lease = await pool.acquire(ctx.signal);
        const { session } = lease;
        try {
          const remotePath = session.resolvePath(targetKey);
          await session.runStep("DELE", ctx.signal, () =>
            session.client.remove(remotePath),
          );
        } catch (error) {
          if (ctx.signal.aborted) throw ctx.signal.reason;
          if (isFtpError(error) && error.code === 550 && !session.closed) {
            const status = await inspectMissingTarget(
              session,
              targetKey,
              ctx.signal,
            );
            if (status === "absent") return;
            throw new PluginError(
              "ACCESS_DENIED",
              "FTP delete permission denied",
              { retryable: false },
            );
          }
          throw mapFtpError("DELE", error, ctx.signal);
        } finally {
          lease.release();
        }
      },

      dispose() {
        pool.dispose();
      },
    };
  },
});
