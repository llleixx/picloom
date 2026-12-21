import { Client, FTPError, type FileInfo } from "basic-ftp";
import { isPluginError, PluginError } from "@picloom/plugin-sdk";
import { parseStrictFtpList } from "./listing";

export const MAX_LISTING_BYTES = 8 * 1024 * 1024;
const IDLE_TTL_MS = 30_000;
const HEALTH_CHECK_IDLE_MS = 2_000;

export interface ParsedBasePath {
  readonly absolute: boolean;
  readonly segments: readonly string[];
}

export interface FtpPoolOptions {
  readonly host: string;
  readonly port: number;
  readonly tls: "explicit" | "implicit" | "none";
  readonly tlsVerify: boolean;
  readonly basePath: ParsedBasePath;
  readonly username: string;
  readonly password: string;
  readonly maxConnections: number;
  readonly timeoutMs: number;
}

const TLS_CERT_ERROR_CODES = new Set([
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "SELF_SIGNED_CERT_IN_CHAIN",
  "CERT_HAS_EXPIRED",
  "CERT_NOT_YET_VALID",
  "ERR_TLS_CERT_ALTNAME_INVALID",
  "HOSTNAME_MISMATCH",
  "CERT_UNTRUSTED",
  "CERT_REVOKED",
  "INVALID_CA",
  "UNABLE_TO_GET_ISSUER_CERT",
  "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
]);

function isTlsCertificateError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = (error as { code?: unknown }).code;
  if (typeof code === "string" && TLS_CERT_ERROR_CODES.has(code)) return true;
  const message = (error as { message?: unknown }).message;
  return (
    typeof message === "string" &&
    /certificate|self[- ]signed|Hostname\/IP does not match|altname/i.test(
      message,
    )
  );
}

export function isFtpError(error: unknown): error is FTPError {
  return (
    error instanceof FTPError ||
    (!!error &&
      typeof error === "object" &&
      (error as { name?: unknown }).name === "FTPError" &&
      typeof (error as { code?: unknown }).code === "number")
  );
}

export function mapFtpError(
  operation: string,
  error: unknown,
  callerSignal?: AbortSignal,
): Error {
  if (isPluginError(error)) return error;
  if (callerSignal?.aborted) throw callerSignal.reason;

  const message =
    error && typeof error === "object" && "message" in error
      ? String((error as { message?: unknown }).message ?? "")
      : "";

  if (message.includes("StringWriter: Maximum bytes exceeded")) {
    return new PluginError(
      "RESOURCE_LIMIT",
      "FTP directory listing exceeds 8 MiB; narrow the scan scope or split the directory",
      { retryable: false },
    );
  }

  if (isTlsCertificateError(error)) {
    return new PluginError(
      "ACCESS_DENIED",
      `FTP TLS certificate verification failed during ${operation}`,
      { retryable: false },
    );
  }

  if (isFtpError(error)) {
    const { code } = error;
    if (code === 530 || code === 532 || code === 332) {
      return new PluginError(
        "ACCESS_DENIED",
        `FTP authentication or permission rejected during ${operation} (FTP ${code})`,
        { retryable: false },
      );
    }
    if (code === 552 || code === 452) {
      return new PluginError(
        "RESOURCE_LIMIT",
        `FTP storage quota or space exceeded during ${operation} (FTP ${code})`,
        { retryable: false },
      );
    }
    if (code === 421) {
      return new PluginError(
        "RATE_LIMITED",
        `FTP service temporarily unavailable or connection limit reached during ${operation} (FTP 421)`,
        { retryable: true },
      );
    }
    if (code >= 400 && code < 500) {
      return new PluginError(
        "SERVICE",
        `FTP temporary failure during ${operation} (FTP ${code})`,
        { retryable: true },
      );
    }
    return new PluginError("SERVICE", `FTP ${operation} failed (FTP ${code})`, {
      retryable: false,
    });
  }

  return new PluginError("NETWORK", `FTP ${operation} connection failed`, {
    retryable: true,
  });
}

function normalizeFtpPosixDir(dir: string): string {
  const parts = dir.replace(/\\/g, "/").split("/").filter(Boolean);
  return "/" + parts.join("/");
}

function joinFtpPosix(base: string, relative: string): string {
  if (!relative) return base;
  return base === "/" ? `/${relative}` : `${base}/${relative}`;
}

export class FtpSession {
  private broken = false;
  lastUsedAt = Date.now();

  constructor(
    readonly client: Client,
    readonly loginDir: string,
    readonly rootDir: string,
    private readonly timeoutMs: number,
  ) {}

  get closed(): boolean {
    return this.broken || this.client.closed;
  }

  resolvePath(relativeKey: string): string {
    return joinFtpPosix(this.rootDir, relativeKey);
  }

  forceClose(): void {
    this.broken = true;
    try {
      this.client.close();
    } catch {}
  }

  async runStep<T>(
    operation: string,
    callerSignal: AbortSignal,
    fn: () => Promise<T>,
  ): Promise<T> {
    callerSignal.throwIfAborted();
    let timedOut = false;
    const onAbort = () => {
      this.forceClose();
    };
    const timer = setTimeout(() => {
      timedOut = true;
      onAbort();
    }, this.timeoutMs);
    timer.unref?.();
    callerSignal.addEventListener("abort", onAbort, { once: true });
    if (callerSignal.aborted) {
      clearTimeout(timer);
      callerSignal.removeEventListener("abort", onAbort);
      this.forceClose();
      throw callerSignal.reason;
    }
    try {
      const result = await fn();
      callerSignal.throwIfAborted();
      return result;
    } catch (error) {
      if (callerSignal.aborted) {
        this.forceClose();
        throw callerSignal.reason;
      }
      if (timedOut) {
        this.forceClose();
        throw new PluginError("NETWORK", `FTP ${operation} timed out`, {
          retryable: true,
        });
      }
      if (!isFtpError(error) && !isPluginError(error)) {
        this.forceClose();
      }
      throw error;
    } finally {
      clearTimeout(timer);
      callerSignal.removeEventListener("abort", onAbort);
    }
  }

  async listCurrentDirectory(callerSignal: AbortSignal): Promise<FileInfo[]> {
    return this.runStep("LIST", callerSignal, () => this.client.list());
  }
}

/**
 * Single-borrow handle isolating one caller's lifecycle from future borrows of the same FtpSession.
 * Once `release()` or `destroy()` completes, any late callbacks from the old borrow become strict no-ops.
 */
export interface FtpLease {
  readonly session: FtpSession;
  release(): void;
  destroy(): void;
}

interface IdleEntry {
  readonly session: FtpSession;
  readonly timer: ReturnType<typeof setTimeout>;
}

interface Waiter {
  readonly resolve: () => void;
  readonly reject: (reason: unknown) => void;
}

export class FtpPool {
  private readonly idle: IdleEntry[] = [];
  private readonly waiters: Waiter[] = [];
  private active = 0;
  private disposed = false;

  constructor(private readonly options: FtpPoolOptions) {}

  async acquire(callerSignal: AbortSignal): Promise<FtpLease> {
    callerSignal.throwIfAborted();
    if (this.disposed) {
      throw new PluginError("SERVICE", "FTP storage instance is disposed", {
        retryable: false,
      });
    }

    await this.acquireSlot(callerSignal);
    try {
      callerSignal.throwIfAborted();
      while (this.idle.length > 0) {
        const entry = this.idle.pop()!;
        clearTimeout(entry.timer);
        const { session } = entry;
        if (session.closed) {
          session.forceClose();
          continue;
        }
        if (Date.now() - session.lastUsedAt >= HEALTH_CHECK_IDLE_MS) {
          try {
            await session.runStep("NOOP", callerSignal, () =>
              session.client.send("NOOP"),
            );
          } catch {
            session.forceClose();
            if (callerSignal.aborted) throw callerSignal.reason;
            continue;
          }
        }
        if (callerSignal.aborted) {
          session.forceClose();
          throw callerSignal.reason;
        }
        return this.createLease(session);
      }

      const fresh = await this.connectNew(callerSignal);
      if (callerSignal.aborted) {
        fresh.forceClose();
        throw callerSignal.reason;
      }
      return this.createLease(fresh);
    } catch (error) {
      this.freeSlot();
      throw error;
    }
  }

  private createLease(session: FtpSession): FtpLease {
    let settled = false;
    return {
      session,
      release: () => {
        if (settled) return;
        settled = true;
        session.lastUsedAt = Date.now();
        this.returnSession(session, !session.closed);
      },
      destroy: () => {
        if (settled) return;
        settled = true;
        session.forceClose();
        this.returnSession(session, false);
      },
    };
  }

  private acquireSlot(callerSignal: AbortSignal): Promise<void> {
    callerSignal.throwIfAborted();
    if (this.active < this.options.maxConnections) {
      this.active++;
      return Promise.resolve();
    }
    return new Promise<void>((resolve, reject) => {
      let settled = false;
      const removeWaiter = () => {
        const idx = this.waiters.indexOf(waiter);
        if (idx !== -1) this.waiters.splice(idx, 1);
      };
      const cleanup = () => {
        clearTimeout(timer);
        callerSignal.removeEventListener("abort", onAbort);
      };
      const onAbort = () => {
        if (settled) return;
        settled = true;
        cleanup();
        removeWaiter();
        reject(callerSignal.reason);
      };
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        removeWaiter();
        reject(
          new PluginError("NETWORK", "Timed out waiting for FTP connection", {
            retryable: true,
          }),
        );
      }, this.options.timeoutMs);
      timer.unref?.();
      const waiter: Waiter = {
        resolve: () => {
          if (settled) return;
          settled = true;
          cleanup();
          this.active++;
          resolve();
        },
        reject: (reason) => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(reason);
        },
      };
      callerSignal.addEventListener("abort", onAbort, { once: true });
      if (callerSignal.aborted) {
        onAbort();
        return;
      }
      this.waiters.push(waiter);
    });
  }

  private freeSlot(): void {
    this.active--;
    if (this.waiters.length > 0 && !this.disposed) {
      this.waiters.shift()!.resolve();
    }
  }

  private returnSession(session: FtpSession, healthy: boolean): void {
    if (this.disposed || !healthy || session.closed) {
      session.forceClose();
      this.freeSlot();
      return;
    }
    this.pushIdle(session);
    this.freeSlot();
  }

  private pushIdle(session: FtpSession): void {
    const timer = setTimeout(() => {
      const idx = this.idle.findIndex((item) => item.session === session);
      if (idx !== -1) this.idle.splice(idx, 1);
      session.forceClose();
    }, IDLE_TTL_MS);
    timer.unref?.();
    this.idle.push({ session, timer });
  }

  private async connectNew(callerSignal: AbortSignal): Promise<FtpSession> {
    callerSignal.throwIfAborted();
    const client = new Client(this.options.timeoutMs, {
      allowSeparateTransferHost: false,
      maxListingBytes: MAX_LISTING_BYTES,
    });
    client.parseList = parseStrictFtpList;
    let timedOut = false;
    const onAbort = () => {
      try {
        client.close();
      } catch {}
    };
    const timer = setTimeout(() => {
      timedOut = true;
      onAbort();
    }, this.options.timeoutMs);
    timer.unref?.();
    callerSignal.addEventListener("abort", onAbort, { once: true });
    if (callerSignal.aborted) {
      clearTimeout(timer);
      callerSignal.removeEventListener("abort", onAbort);
      onAbort();
      throw callerSignal.reason;
    }
    try {
      const secure =
        this.options.tls === "implicit"
          ? "implicit"
          : this.options.tls === "explicit";
      await client.access({
        host: this.options.host,
        port: this.options.port,
        user: this.options.username,
        password: this.options.password,
        secure,
        secureOptions:
          this.options.tls === "none"
            ? undefined
            : { rejectUnauthorized: this.options.tlsVerify },
      });
      callerSignal.throwIfAborted();
      const rawPwd = await client.pwd();
      callerSignal.throwIfAborted();
      const loginDir = normalizeFtpPosixDir(rawPwd);
      const anchor = this.options.basePath.absolute ? "/" : loginDir;
      const rootDir = joinFtpPosix(
        anchor,
        this.options.basePath.segments.join("/"),
      );
      return new FtpSession(client, loginDir, rootDir, this.options.timeoutMs);
    } catch (error) {
      try {
        client.close();
      } catch {}
      if (callerSignal.aborted) throw callerSignal.reason;
      if (timedOut) {
        throw new PluginError("NETWORK", "FTP connect timed out", {
          retryable: true,
        });
      }
      throw mapFtpError("CONNECT", error, callerSignal);
    } finally {
      clearTimeout(timer);
      callerSignal.removeEventListener("abort", onAbort);
    }
  }

  dispose(): void {
    this.disposed = true;
    while (this.idle.length > 0) {
      const entry = this.idle.pop()!;
      clearTimeout(entry.timer);
      entry.session.forceClose();
    }
    while (this.waiters.length > 0) {
      const waiter = this.waiters.shift()!;
      waiter.reject(
        new PluginError("SERVICE", "FTP storage instance was disposed", {
          retryable: false,
        }),
      );
    }
  }
}
