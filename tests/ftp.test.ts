import { execFileSync } from "node:child_process";
import net, { type AddressInfo } from "node:net";
import tls from "node:tls";
import { expect, test } from "bun:test";
import {
  type Config,
  type FileInput,
  type Locator,
  type StoragePlugin,
} from "@picloom/plugin-sdk";
import {
  createMemoryFile,
  createTestServices,
} from "@picloom/plugin-sdk/testing";
import { ftpStorage } from "../src/builtins/storage/ftp/index";

let cachedTls: { key: Buffer; cert: Buffer } | undefined;
function getTlsCredentials() {
  if (!cachedTls) {
    const key = execFileSync("openssl", ["genrsa", "2048"], {
      stdio: ["ignore", "pipe", "ignore"],
    });
    const cert = execFileSync(
      "openssl",
      [
        "req",
        "-new",
        "-x509",
        "-key",
        "/dev/stdin",
        "-subj",
        "/CN=127.0.0.1",
        "-days",
        "1",
      ],
      { input: key, stdio: ["pipe", "pipe", "ignore"] },
    );
    cachedTls = { key, cert };
  }
  return cachedTls;
}

const context = (signal = new AbortController().signal) => ({
  signal,
  requestId: "ftp-test",
  log() {},
});

const file = (text = "image bytes"): FileInput =>
  createMemoryFile(new TextEncoder().encode(text), { mimeType: "image/png" });

const baseServices = createTestServices();

async function runtime(
  port: number,
  config: Config = {},
  secrets: { username?: string; password?: string } = {},
  id = "ftp-test",
): Promise<StoragePlugin> {
  return ftpStorage.module.createInstance({
    id,
    config: {
      host: "127.0.0.1",
      port,
      tls: "none",
      tlsVerify: false,
      basePath: "",
      readMode: "proxy",
      maxConnections: 4,
      timeoutMs: 5000,
      ...(config as Record<string, unknown>),
    } as never,
    services: {
      ...baseServices,
      async readSecrets() {
        return {
          username: secrets.username ?? "测试-user",
          password: secrets.password ?? "secret:password",
        };
      },
    },
  });
}

function normalizePosix(path: string, cwd = "/"): string {
  const combined = path.startsWith("/") ? path : `${cwd}/${path}`;
  const out: string[] = [];
  for (const part of combined.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") out.pop();
    else out.push(part);
  }
  return "/" + out.join("/");
}

interface MockFtpOptions {
  mode?: "none" | "explicit" | "implicit";
  loginDir?: string;
  enableMlsd?: boolean;
  enableSize?: boolean;
  enableEpsv?: boolean;
}

async function startFtpServer(options: MockFtpOptions = {}) {
  const mode = options.mode ?? "none";
  const loginDir = normalizePosix(options.loginDir ?? "/home/picloom");
  const enableMlsd = options.enableMlsd ?? true;
  const enableSize = options.enableSize ?? true;
  const enableEpsv = options.enableEpsv ?? true;

  const directories = new Set<string>(["/"]);
  {
    let cur = "";
    for (const part of loginDir.split("/").filter(Boolean)) {
      cur += "/" + part;
      directories.add(cur);
    }
  }
  const files = new Map<string, Uint8Array>();
  const symlinks = new Map<string, string>();
  const commands: string[] = [];
  const sockets = new Set<net.Socket>();
  const passiveServers = new Set<net.Server>();

  const faults = {
    bannerCode: 0,
    storCode: 0,
    retrCode: 0,
    listCode: 0,
    deleDeniedPaths: new Set<string>(),
    retrDeniedPaths: new Set<string>(),
    cwdDeniedPaths: new Set<string>(),
    listOversize: false,
    rawListingOverride: null as string | null,
    onCommand: null as
      ((verb: string, arg: string) => Promise<void> | void) | null,
  };

  let connectionsOpened = 0;

  const parentOf = (p: string): { dir: string; name: string } => {
    const idx = p.lastIndexOf("/");
    return {
      dir: idx <= 0 ? "/" : p.slice(0, idx),
      name: p.slice(idx + 1),
    };
  };

  const listChildren = (dir: string) => {
    const prefix = dir === "/" ? "/" : dir + "/";
    const entries: Array<{
      name: string;
      kind: "file" | "dir" | "symlink";
      size: number;
      target?: string;
    }> = [];
    for (const d of directories) {
      if (d !== dir && d.startsWith(prefix)) {
        const rest = d.slice(prefix.length);
        if (!rest.includes("/")) {
          entries.push({ name: rest, kind: "dir", size: 0 });
        }
      }
    }
    for (const [f, bytes] of files) {
      if (f.startsWith(prefix)) {
        const rest = f.slice(prefix.length);
        if (!rest.includes("/")) {
          entries.push({ name: rest, kind: "file", size: bytes.byteLength });
        }
      }
    }
    for (const [s, target] of symlinks) {
      if (s.startsWith(prefix)) {
        const rest = s.slice(prefix.length);
        if (!rest.includes("/")) {
          entries.push({ name: rest, kind: "symlink", size: 0, target });
        }
      }
    }
    return entries;
  };

  const attachSession = (initialSocket: net.Socket, initialTls: boolean) => {
    connectionsOpened++;
    sockets.add(initialSocket);
    initialSocket.on("close", () => sockets.delete(initialSocket));
    initialSocket.on("error", () => {});

    let control: net.Socket = initialSocket;
    let usingTls = initialTls;
    let loggedIn = false;
    let pendingUser = "";
    let cwd = loginDir;
    let renameFrom: string | null = null;
    let pendingData: Promise<net.Socket> | null = null;

    const send = (line: string) => {
      if (!control.destroyed) control.write(line + "\r\n");
    };

    if (faults.bannerCode) {
      send(`${faults.bannerCode} Service unavailable`);
      control.end();
      return;
    }
    send("220 Picloom Mock FTP Ready");

    let buffer = "";
    let queue = Promise.resolve();

    const openPassive = async (kind: "epsv" | "pasv") => {
      const dataServer = net.createServer();
      passiveServers.add(dataServer);
      pendingData = new Promise<net.Socket>((resolve) => {
        dataServer.once("connection", (rawData) => {
          passiveServers.delete(dataServer);
          dataServer.close();
          sockets.add(rawData);
          rawData.on("close", () => sockets.delete(rawData));
          rawData.on("error", () => {});
          if (usingTls) {
            const creds = getTlsCredentials();
            const tlsData = new tls.TLSSocket(rawData, {
              isServer: true,
              key: creds.key,
              cert: creds.cert,
            });
            sockets.add(tlsData);
            tlsData.on("close", () => sockets.delete(tlsData));
            tlsData.on("error", () => {});
            resolve(tlsData);
          } else {
            resolve(rawData);
          }
        });
      });
      await new Promise<void>((resolve) =>
        dataServer.listen(0, "127.0.0.1", resolve),
      );
      const port = (dataServer.address() as AddressInfo).port;
      if (kind === "epsv") {
        send(`229 Entering Extended Passive Mode (|||${port}|)`);
      } else {
        const hi = (port >> 8) & 0xff;
        const lo = port & 0xff;
        send(`227 Entering Passive Mode (127,0,0,1,${hi},${lo})`);
      }
    };

    const handleLine = async (line: string) => {
      const space = line.indexOf(" ");
      const verb = (space === -1 ? line : line.slice(0, space)).toUpperCase();
      const arg = space === -1 ? "" : line.slice(space + 1);
      commands.push(verb === "PASS" ? "PASS ***" : line);
      if (faults.onCommand) await faults.onCommand(verb, arg);

      if (verb === "AUTH" && arg.toUpperCase() === "TLS") {
        if (mode !== "explicit") {
          send("502 TLS not enabled");
          return;
        }
        control.removeAllListeners("data");
        await new Promise<void>((resolve) =>
          control.write("234 AUTH TLS OK\r\n", () => resolve()),
        );
        const creds = getTlsCredentials();
        const upgraded = new tls.TLSSocket(control, {
          isServer: true,
          key: creds.key,
          cert: creds.cert,
        });
        sockets.add(upgraded);
        upgraded.on("close", () => sockets.delete(upgraded));
        upgraded.on("error", () => {});
        control = upgraded;
        usingTls = true;
        buffer = "";
        bindData(control);
        return;
      }

      if (verb === "QUIT") {
        send("221 Goodbye");
        control.end();
        return;
      }

      if (verb === "FEAT") {
        const feats = [
          "211-Features:",
          " UTF8",
          ...(enableMlsd ? [" MLST type*;size*;modify*;"] : []),
          ...(enableSize ? [" SIZE"] : []),
          " PBSZ",
          " PROT",
          "211 End",
        ];
        send(feats.join("\r\n"));
        return;
      }

      if (verb === "OPTS" || verb === "PBSZ" || verb === "PROT") {
        send("200 OK");
        return;
      }

      if (verb === "USER") {
        pendingUser = arg;
        send("331 Password required");
        return;
      }

      if (verb === "PASS") {
        if (pendingUser === "测试-user" && arg === "secret:password") {
          loggedIn = true;
          cwd = loginDir;
          send("230 Logged in");
        } else {
          send("530 Login incorrect");
        }
        return;
      }

      if (!loggedIn) {
        send("530 Please login with USER and PASS");
        return;
      }

      if (verb === "NOOP" || verb === "TYPE" || verb === "STRU") {
        send("200 OK");
        return;
      }

      if (verb === "PWD") {
        send(`257 "${cwd}" is the current directory`);
        return;
      }

      if (verb === "CWD") {
        const target = normalizePosix(arg, cwd);
        if (faults.cwdDeniedPaths.has(target) || !directories.has(target)) {
          send("550 Failed to change directory");
          return;
        }
        cwd = target;
        send("250 Directory changed");
        return;
      }

      if (verb === "CDUP") {
        cwd = parentOf(cwd).dir;
        send("250 Directory changed");
        return;
      }

      if (verb === "MKD") {
        const target = normalizePosix(arg, cwd);
        const { dir } = parentOf(target);
        if (
          directories.has(target) ||
          files.has(target) ||
          !directories.has(dir)
        ) {
          send("550 Create directory operation failed");
          return;
        }
        directories.add(target);
        send(`257 "${target}" created`);
        return;
      }

      if (verb === "SIZE") {
        if (!enableSize) {
          send("502 Command SIZE not implemented");
          return;
        }
        const target = normalizePosix(arg, cwd);
        const content = files.get(target);
        if (!content) {
          send("550 Could not get file size");
          return;
        }
        send(`213 ${content.byteLength}`);
        return;
      }

      if (verb === "DELE") {
        const target = normalizePosix(arg, cwd);
        if (faults.deleDeniedPaths.has(target) || !files.has(target)) {
          send("550 Delete operation failed");
          return;
        }
        files.delete(target);
        send("250 Delete operation successful");
        return;
      }

      if (verb === "RNFR") {
        const target = normalizePosix(arg, cwd);
        if (!files.has(target)) {
          send("550 RNFR target does not exist");
          return;
        }
        renameFrom = target;
        send("350 Ready for RNTO");
        return;
      }

      if (verb === "RNTO") {
        if (!renameFrom || !files.has(renameFrom)) {
          send("503 Bad sequence of commands");
          return;
        }
        const target = normalizePosix(arg, cwd);
        const { dir } = parentOf(target);
        if (!directories.has(dir) || directories.has(target)) {
          renameFrom = null;
          send("550 Rename failed");
          return;
        }
        const data = files.get(renameFrom)!;
        files.delete(renameFrom);
        files.set(target, data);
        renameFrom = null;
        send("250 Rename successful");
        return;
      }

      if (verb === "EPSV") {
        if (!enableEpsv) {
          send("502 EPSV disabled");
          return;
        }
        await openPassive("epsv");
        return;
      }

      if (verb === "PASV") {
        await openPassive("pasv");
        return;
      }

      if (verb === "MLSD" || verb === "LIST") {
        if (verb === "MLSD" && !enableMlsd) {
          send("502 MLSD not supported");
          return;
        }
        if (faults.listCode) {
          if (pendingData) {
            void pendingData.then((ds) => ds.destroy());
            pendingData = null;
          }
          send(`${faults.listCode} Temporary list error`);
          return;
        }
        const cleanArg =
          verb === "LIST" && (arg === "-a" || arg.startsWith("-a "))
            ? arg.slice(2).trim()
            : arg;
        const target = cleanArg ? normalizePosix(cleanArg, cwd) : cwd;
        if (!directories.has(target) || faults.cwdDeniedPaths.has(target)) {
          send("550 Directory not readable");
          return;
        }
        if (!pendingData) {
          send("425 Use PASV or EPSV first");
          return;
        }
        const dataConn = pendingData;
        pendingData = null;
        send("150 Here comes the directory listing");
        const ds = await dataConn;
        if (faults.listOversize) {
          ds.end("x".repeat(8 * 1024 * 1024 + 1024));
          send("226 Directory send OK");
          return;
        }
        if (faults.rawListingOverride !== null) {
          const overridePayload = faults.rawListingOverride;
          await new Promise<void>((resolve) =>
            ds.end(overridePayload, () => resolve()),
          );
          send("226 Directory send OK");
          return;
        }
        const items = listChildren(target);
        let payload = "";
        if (verb === "MLSD") {
          payload = items
            .map((item) => {
              const type =
                item.kind === "dir"
                  ? "dir"
                  : item.kind === "symlink"
                    ? "OS.unix=symlink"
                    : "file";
              return `type=${type};size=${item.size}; ${item.name}\r\n`;
            })
            .join("");
        } else {
          payload =
            [
              "drwxr-xr-x 2 ftp ftp 4096 Jan 01 00:00 .",
              "drwxr-xr-x 2 ftp ftp 4096 Jan 01 00:00 ..",
              ...items.map((item) => {
                if (item.kind === "dir") {
                  return `drwxr-xr-x 2 ftp ftp 4096 Jan 01 00:00 ${item.name}`;
                }
                if (item.kind === "symlink") {
                  return `lrwxrwxrwx 1 ftp ftp 4 Jan 01 00:00 ${item.name} -> ${item.target ?? "target"}`;
                }
                return `-rw-r--r-- 1 ftp ftp ${item.size} Jan 01 00:00 ${item.name}`;
              }),
            ].join("\r\n") + "\r\n";
        }
        await new Promise<void>((resolve) => ds.end(payload, () => resolve()));
        send("226 Directory send OK");
        return;
      }

      if (verb === "STOR") {
        const target = normalizePosix(arg, cwd);
        const { dir } = parentOf(target);
        if (faults.storCode) {
          if (pendingData) {
            void pendingData.then((ds) => ds.destroy());
            pendingData = null;
          }
          send(`${faults.storCode} STOR fault`);
          return;
        }
        if (!directories.has(dir) || directories.has(target)) {
          send("550 Cannot create file");
          return;
        }
        if (!pendingData) {
          send("425 Use PASV or EPSV first");
          return;
        }
        const dataConn = pendingData;
        pendingData = null;
        // Simulate standard FTP server creating target entry as soon as STOR starts.
        files.set(target, new Uint8Array(0));
        send("150 Ok to send data");
        const ds = await dataConn;
        const chunks: Buffer[] = [];
        await new Promise<void>((resolve) => {
          ds.on("data", (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
          ds.once("end", () => resolve());
          ds.once("close", () => resolve());
          ds.once("error", () => resolve());
        });
        files.set(target, new Uint8Array(Buffer.concat(chunks)));
        if (!control.destroyed) send("226 Transfer complete");
        return;
      }

      if (verb === "RETR") {
        const target = normalizePosix(arg, cwd);
        if (faults.retrCode) {
          if (pendingData) {
            void pendingData.then((ds) => ds.destroy());
            pendingData = null;
          }
          send(`${faults.retrCode} RETR fault`);
          return;
        }
        if (faults.retrDeniedPaths.has(target) || !files.has(target)) {
          send("550 Failed to open file");
          return;
        }
        if (!pendingData) {
          send("425 Use PASV or EPSV first");
          return;
        }
        const dataConn = pendingData;
        pendingData = null;
        const bytes = files.get(target)!;
        send("150 Opening BINARY mode data connection");
        const ds = await dataConn;
        await new Promise<void>((resolve) =>
          ds.end(Buffer.from(bytes), () => resolve()),
        );
        if (!control.destroyed) send("226 Transfer complete");
        return;
      }

      send("502 Command not implemented");
    };

    const bindData = (sock: net.Socket) => {
      sock.on("data", (chunk: Buffer | string) => {
        buffer += typeof chunk === "string" ? chunk : chunk.toString("utf8");
        let idx: number;
        while ((idx = buffer.indexOf("\r\n")) !== -1) {
          const line = buffer.slice(0, idx);
          buffer = buffer.slice(idx + 2);
          if (!line) continue;
          queue = queue
            .then(() => handleLine(line))
            .catch((err) => {
              console.error("Mock FTP server handler error:", err);
              control.destroy();
            });
        }
      });
    };

    bindData(control);
  };

  const server =
    mode === "implicit"
      ? (() => {
          const creds = getTlsCredentials();
          return tls.createServer(
            { key: creds.key, cert: creds.cert },
            (tlsSock) => attachSession(tlsSock, true),
          );
        })()
      : net.createServer((sock) => attachSession(sock, false));

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;

  return {
    port,
    directories,
    files,
    symlinks,
    commands,
    faults,
    get connectionsOpened() {
      return connectionsOpened;
    },
    async close() {
      for (const ps of passiveServers) ps.close();
      for (const s of sockets) s.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

test("FTP validates config, marks immutable/secret/advanced fields, and initializes lazily", async () => {
  const properties = ftpStorage.manifest.configSchema!.properties!;
  expect(properties.host?.["x-immutable"]).toBe(true);
  expect(properties.port?.["x-immutable"]).toBe(true);
  expect(properties.basePath?.["x-immutable"]).toBe(true);
  expect(properties.username?.["x-immutable"]).toBe(true);
  expect(properties.username?.["x-sensitive"]).toBe(true);
  expect(properties.password?.["x-sensitive"]).toBe(true);
  expect(properties.tlsVerify?.["x-ui"]?.advanced).toBe(true);
  expect(properties.maxConnections?.["x-ui"]?.advanced).toBe(true);
  expect(properties.timeoutMs?.["x-ui"]?.advanced).toBe(true);

  for (const host of [
    "",
    "ftp://example.com",
    "example.com:21",
    "example.com/dir",
    "bad host",
    "user@example.com",
    "[::1]",
    "bad\nhost",
  ]) {
    expect(
      await ftpStorage.module.validateConfig!({ host } as never),
    ).toContainEqual({ path: "/host", message: "Invalid FTP host" });
  }

  for (const host of ["ftp.example.com", "127.0.0.1", "::1"]) {
    expect(
      await ftpStorage.module.validateConfig!({ host, basePath: "" } as never),
    ).toEqual([]);
  }

  for (const basePath of [
    "../escape",
    "a/../b",
    "./a",
    "//double",
    "a//b",
    "a\\b",
    "bad\r\ndir",
    "dir/temp.picloom-part",
  ]) {
    expect(
      await ftpStorage.module.validateConfig!({
        host: "ftp.example.com",
        basePath,
      } as never),
    ).toContainEqual({ path: "/basePath", message: "Invalid base directory" });
  }

  for (const basePath of [
    "",
    "/",
    "uploads",
    "uploads/2026",
    "/var/www/img/",
  ]) {
    expect(
      await ftpStorage.module.validateConfig!({
        host: "ftp.example.com",
        basePath,
      } as never),
    ).toEqual([]);
  }

  for (const publicBaseUrl of [
    "ftp://example.com/pub",
    "https://user:pass@example.com",
    "https://example.com?token=1",
    "https://example.com#frag",
  ]) {
    expect(
      await ftpStorage.module.validateConfig!({
        host: "ftp.example.com",
        publicBaseUrl,
      } as never),
    ).toContainEqual({
      path: "/publicBaseUrl",
      message: "Invalid public base URL",
    });
  }

  // Lazy initialization: creating and disposing an instance against an unreachable port performs no network I/O.
  const unusedInstance = await runtime(1);
  await unusedInstance.dispose?.();
});

test("FTP writes via temporary .picloom-part + RNTO, prevents overwrites/concurrent conflicts, streams reads, and deletes", async () => {
  const ftp = await startFtpServer({ loginDir: "/home/picloom" });
  const storage = await runtime(ftp.port, {
    basePath: "uploads",
    maxConnections: 2,
  });
  try {
    const key = "中文 folder/100%/photo.png";
    const expectedRemote = "/home/picloom/uploads/中文 folder/100%/photo.png";

    const written = await storage.write(
      {
        operationId: "op-1",
        fileId: "file-1",
        storageKey: key,
        file: file("image bytes"),
      },
      context(),
    );
    expect(written.locator).toEqual({ key });
    expect(ftp.files.get(expectedRemote)).toEqual(
      new TextEncoder().encode("image bytes"),
    );
    // Ensure temporary file was renamed and no .picloom-part remains.
    expect([...ftp.files.keys()]).toEqual([expectedRemote]);
    expect(
      ftp.commands.some(
        (c) => c.startsWith("RNFR ") && c.endsWith(".picloom-part"),
      ),
    ).toBe(true);

    for (const mode of ["auto", "stream"] as const) {
      const result = await storage.read(
        { storageKey: key, locator: written.locator!, mode },
        context(),
      );
      expect(result.type).toBe("stream");
      if (result.type === "stream") {
        expect(await new Response(result.stream).text()).toBe("image bytes");
      }
    }

    // Duplicate write is rejected with CONFLICT without overwriting content.
    await expect(
      storage.write(
        {
          operationId: "op-2",
          fileId: "file-2",
          storageKey: key,
          file: file("different bytes"),
        },
        context(),
      ),
    ).rejects.toMatchObject({ code: "CONFLICT", retryable: false });
    expect(new TextDecoder().decode(ftp.files.get(expectedRemote))).toBe(
      "image bytes",
    );

    // Concurrent writes to the same new key: exactly 1 succeeds and 1 fails with CONFLICT.
    const concurrentResults = await Promise.allSettled(
      ["first", "second"].map((payload) =>
        storage.write(
          {
            operationId: `concurrent-${payload}`,
            fileId: "file-c",
            storageKey: "race/item.png",
            file: file(payload),
          },
          context(),
        ),
      ),
    );
    expect(
      concurrentResults.filter((r) => r.status === "fulfilled"),
    ).toHaveLength(1);
    const rejected = concurrentResults.find((r) => r.status === "rejected");
    expect(rejected?.status === "rejected" && rejected.reason.code).toBe(
      "CONFLICT",
    );

    // Delete requires confirmed locator, distinguishes permission error from missing file, and is idempotent.
    await expect(
      storage.delete(
        { operationId: "del-0", storageKey: key, locator: null },
        context(),
      ),
    ).rejects.toMatchObject({ code: "INVALID_INPUT", retryable: false });

    ftp.faults.deleDeniedPaths.add(expectedRemote);
    await expect(
      storage.delete(
        {
          operationId: "del-denied",
          storageKey: key,
          locator: written.locator!,
        },
        context(),
      ),
    ).rejects.toMatchObject({ code: "ACCESS_DENIED", retryable: false });
    ftp.faults.deleDeniedPaths.delete(expectedRemote);

    await storage.delete(
      { operationId: "del-1", storageKey: key, locator: written.locator! },
      context(),
    );
    await storage.delete(
      { operationId: "del-2", storageKey: key, locator: written.locator! },
      context(),
    );

    await expect(
      storage.read(
        { storageKey: key, locator: written.locator!, mode: "stream" },
        context(),
      ),
    ).rejects.toMatchObject({ code: "NOT_FOUND", retryable: false });
  } finally {
    await storage.dispose?.();
    await ftp.close();
  }
});

test("FTP public readMode redirects auto reads without FTP connections and streams internal reads", async () => {
  const ftp = await startFtpServer();
  const storage = await runtime(ftp.port, {
    basePath: "/var/www/html",
    readMode: "public",
    publicBaseUrl: "https://cdn.example.com/static/",
    maxConnections: 1,
  });
  try {
    const key = "2026/中文 a&b.png";
    // auto read redirects immediately before connecting to FTP
    const redirect = await storage.read(
      { storageKey: key, locator: { key }, mode: "auto" },
      context(),
    );
    expect(redirect).toEqual({
      type: "redirect",
      url: "https://cdn.example.com/static/2026/%E4%B8%AD%E6%96%87%20a%26b.png",
    });
    expect(ftp.connectionsOpened).toBe(0);

    await storage.write(
      {
        operationId: "pub-1",
        fileId: "f1",
        storageKey: key,
        file: file("raw"),
      },
      context(),
    );
    expect(ftp.files.has(`/var/www/html/${key}`)).toBe(true);

    // mode="stream" still fetches bytes over FTP for processing pipelines, including mid-stream cancel recovery
    const firstStream = await storage.read(
      { storageKey: key, locator: { key }, mode: "stream" },
      context(),
    );
    expect(firstStream.type).toBe("stream");
    if (firstStream.type === "stream") {
      await firstStream.stream.cancel();
    }

    // With maxConnections=1, pool slot must be cleanly recovered after stream cancellation
    const secondStream = await storage.read(
      { storageKey: key, locator: { key }, mode: "stream" },
      context(),
    );
    expect(secondStream.type).toBe("stream");
    if (secondStream.type === "stream") {
      expect(await new Response(secondStream.stream).text()).toBe("raw");
    }
  } finally {
    await storage.dispose?.();
    await ftp.close();
  }
});

test("FTP failed or incomplete writes release input lock, clean up .picloom-part, and allow clean retry", async () => {
  const ftp = await startFtpServer();
  const storage = await runtime(ftp.port);
  try {
    for (const badLocator of [
      { key: "../escape" },
      { key: "/abs" },
      { key: "a\\b" },
      { key: "file.picloom-part" },
      "raw-string" as unknown as Locator,
    ]) {
      await expect(
        storage.read(
          { storageKey: "x.png", locator: badLocator, mode: "stream" },
          context(),
        ),
      ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    }

    let source: ReadableStream<Uint8Array> | undefined;
    const shortFile: FileInput = {
      ...file("short"),
      metadata: { ...file("short").metadata, byteSize: 100 },
      async openRead() {
        source = new Blob(["short"]).stream();
        return source;
      },
    };
    await expect(
      storage.write(
        {
          operationId: "retry-op",
          fileId: "f-retry",
          storageKey: "retry/target.png",
          file: shortFile,
        },
        context(),
      ),
    ).rejects.toMatchObject({ code: "INVALID_DATA", retryable: false });
    expect(source?.locked).toBe(false);
    // Target path was never created, so a subsequent retry does not hit false CONFLICT!
    expect(ftp.files.has("/home/picloom/retry/target.png")).toBe(false);

    const ok = await storage.write(
      {
        operationId: "retry-op",
        fileId: "f-retry",
        storageKey: "retry/target.png",
        file: file("complete payload"),
      },
      context(),
    );
    expect(ok.locator).toEqual({ key: "retry/target.png" });
    expect(
      new TextDecoder().decode(ftp.files.get("/home/picloom/retry/target.png")),
    ).toBe("complete payload");
    expect([...ftp.files.keys()].some((k) => k.endsWith(".picloom-part"))).toBe(
      false,
    );
  } finally {
    await storage.dispose?.();
    await ftp.close();
  }
});

test("FTP supports Explicit FTPS, Implicit FTPS, and TLS certificate verification enforcement", async () => {
  for (const mode of ["explicit", "implicit"] as const) {
    const ftp = await startFtpServer({ mode, loginDir: "/" });
    const strictStorage = await runtime(ftp.port, {
      tls: mode,
      tlsVerify: true,
    });
    const trustedStorage = await runtime(ftp.port, {
      tls: mode,
      tlsVerify: false,
    });
    try {
      // Self-signed cert is rejected as non-retryable ACCESS_DENIED when tlsVerify=true
      await expect(
        strictStorage.write(
          {
            operationId: "tls-deny",
            fileId: "f",
            storageKey: "sec.png",
            file: file("encrypted"),
          },
          context(),
        ),
      ).rejects.toMatchObject({ code: "ACCESS_DENIED", retryable: false });

      // Succeeds when tlsVerify=false
      const res = await trustedStorage.write(
        {
          operationId: "tls-ok",
          fileId: "f",
          storageKey: "sec/img.png",
          file: file("encrypted-bytes"),
        },
        context(),
      );
      const read = await trustedStorage.read(
        { storageKey: "sec/img.png", locator: res.locator!, mode: "stream" },
        context(),
      );
      expect(read.type).toBe("stream");
      if (read.type === "stream") {
        expect(await new Response(read.stream).text()).toBe("encrypted-bytes");
      }
    } finally {
      await strictStorage.dispose?.();
      await trustedStorage.dispose?.();
      await ftp.close();
    }
  }
});

test("FTP listFiles supports MLSD and Unix LIST/PASV fallback, skips symlinks & .picloom-part, and bounds empty scans", async () => {
  const ftp = await startFtpServer({
    loginDir: "/srv",
    enableMlsd: false,
    enableSize: false,
    enableEpsv: false,
  });
  const storage = await runtime(ftp.port, { basePath: "gallery" });
  try {
    ftp.directories.add("/srv/gallery");
    ftp.directories.add("/srv/gallery/album");
    ftp.directories.add("/srv/gallery/album/子 dir");
    ftp.files.set("/srv/gallery/album/z.png", new Uint8Array(5));
    ftp.files.set("/srv/gallery/album/a.png", new Uint8Array(11));
    ftp.files.set(
      "/srv/gallery/album/inprogress.1234.picloom-part",
      new Uint8Array(99),
    );
    ftp.files.set("/srv/gallery/album/子 dir/nested.png", new Uint8Array(7));
    ftp.symlinks.set("/srv/gallery/album/link.png", "/etc/passwd");

    const found: Array<{ key: string; size?: number }> = [];
    let cursor: string | undefined;
    do {
      const page = await storage.listFiles!(
        { scope: "album", limit: 1, cursor },
        context(),
      );
      for (const item of page.items) {
        found.push({ key: item.storageKey, size: item.byteSize });
      }
      cursor = page.nextCursor ?? undefined;
    } while (cursor);

    expect(found).toEqual([
      { key: "album/a.png", size: 11 },
      { key: "album/z.png", size: 5 },
      { key: "album/子 dir/nested.png", size: 7 },
    ]);

    // Missing scope -> NOT_FOUND; file scope -> INVALID_INPUT
    await expect(
      storage.listFiles!({ scope: "nonexistent", limit: 10 }, context()),
    ).rejects.toMatchObject({ code: "NOT_FOUND", retryable: false });

    await expect(
      storage.listFiles!({ scope: "album/a.png", limit: 10 }, context()),
    ).rejects.toMatchObject({ code: "INVALID_INPUT", retryable: false });

    // Oversized directory listing -> RESOURCE_LIMIT
    ftp.faults.listOversize = true;
    await expect(
      storage.listFiles!({ scope: "album", limit: 10 }, context()),
    ).rejects.toMatchObject({ code: "RESOURCE_LIMIT", retryable: false });
    ftp.faults.listOversize = false;

    // Cursor escape validation before network calls
    for (const badDir of ["../outside", "/outside", "other"]) {
      const badCursor = Buffer.from(
        JSON.stringify({
          v: 1,
          scope: "album",
          state: [{ directory: badDir, after: "" }],
        }),
      ).toString("base64url");
      await expect(
        storage.listFiles!(
          { scope: "album", cursor: badCursor, limit: 10 },
          context(),
        ),
      ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    }

    // Empty-directory scan bounded to 8 directory listings per page
    ftp.directories.add("/srv/gallery/empty-root");
    for (let i = 0; i < 12; i++) {
      ftp.directories.add(
        `/srv/gallery/empty-root/d${String(i).padStart(2, "0")}`,
      );
    }
    const beforeLists = ftp.commands.filter((c) => c.startsWith("LIST")).length;
    const firstEmpty = await storage.listFiles!(
      { scope: "empty-root", limit: 100 },
      context(),
    );
    const afterLists = ftp.commands.filter((c) => c.startsWith("LIST")).length;
    expect(firstEmpty.items).toEqual([]);
    // 1 parent listing to verify `empty-root` is not a symlink + 8 bounded directory scan listings
    expect(afterLists - beforeLists).toBe(9);
    expect(firstEmpty.nextCursor).not.toBeNull();
    const secondEmpty = await storage.listFiles!(
      { scope: "empty-root", cursor: firstEmpty.nextCursor!, limit: 100 },
      context(),
    );
    expect(secondEmpty).toEqual({ items: [], nextCursor: null });
  } finally {
    await storage.dispose?.();
    await ftp.close();
  }
});

test("FTP maps stalled sockets, auth errors, rate limits, and quota limits accurately", async () => {
  // Stalled TCP server bounds timeoutMs to NETWORK
  const stalledSockets = new Set<net.Socket>();
  const stalled = net.createServer((sock) => {
    stalledSockets.add(sock);
    sock.on("close", () => stalledSockets.delete(sock));
    sock.on("error", () => {});
  });
  await new Promise<void>((r) => stalled.listen(0, "127.0.0.1", r));
  const stalledStorage = await runtime(
    (stalled.address() as AddressInfo).port,
    { timeoutMs: 120 },
  );
  try {
    await expect(
      stalledStorage.write(
        { operationId: "t", fileId: "f", storageKey: "a.png", file: file() },
        context(),
      ),
    ).rejects.toMatchObject({ code: "NETWORK", retryable: true });
  } finally {
    await stalledStorage.dispose?.();
    for (const s of stalledSockets) s.destroy();
    await new Promise<void>((r) => stalled.close(() => r()));
  }

  const ftp = await startFtpServer();
  const badAuth = await runtime(
    ftp.port,
    {},
    { username: "wrong", password: "wrong" },
  );
  const normal = await runtime(ftp.port, { maxConnections: 1 });
  try {
    await expect(
      badAuth.write(
        { operationId: "auth", fileId: "f", storageKey: "a.png", file: file() },
        context(),
      ),
    ).rejects.toMatchObject({ code: "ACCESS_DENIED", retryable: false });

    ftp.faults.storCode = 552;
    await expect(
      normal.write(
        {
          operationId: "quota",
          fileId: "f",
          storageKey: "a.png",
          file: file(),
        },
        context(),
      ),
    ).rejects.toMatchObject({ code: "RESOURCE_LIMIT", retryable: false });
    ftp.faults.storCode = 0;

    await normal.dispose?.();
    ftp.faults.bannerCode = 421;
    const rateLimited = await runtime(ftp.port);
    try {
      await expect(
        rateLimited.write(
          { operationId: "rl", fileId: "f", storageKey: "a.png", file: file() },
          context(),
        ),
      ).rejects.toMatchObject({ code: "RATE_LIMITED", retryable: true });
    } finally {
      await rateLimited.dispose?.();
    }
  } finally {
    await badAuth.dispose?.();
    await ftp.close();
  }
});

test("FTP stream lease isolation prevents completed/cancelled old stream from disrupting reused connection", async () => {
  const ftp = await startFtpServer({ loginDir: "/" });
  const storage = await runtime(ftp.port, { maxConnections: 1 });
  try {
    await storage.write(
      {
        operationId: "w1",
        fileId: "f1",
        storageKey: "a.png",
        file: file("hello"),
      },
      context(),
    );
    await storage.write(
      {
        operationId: "w2",
        fileId: "f2",
        storageKey: "b.png",
        file: file("world"),
      },
      context(),
    );

    // Read A completes its small FTP transfer immediately, returning the single pooled session
    // while `readA.stream` is still unconsumed in memory.
    const readA = await storage.read(
      { storageKey: "a.png", locator: { key: "a.png" }, mode: "stream" },
      context(),
    );
    expect(readA.type).toBe("stream");

    // Pause the reused connection inside DELE on request B, then cancel/consume readA while B owns the session!
    let deleEntered!: () => void;
    const deleStarted = new Promise<void>((r) => {
      deleEntered = r;
    });
    let releaseDele!: () => void;
    const deleGate = new Promise<void>((r) => {
      releaseDele = r;
    });
    ftp.faults.onCommand = async (verb) => {
      if (verb === "DELE") {
        deleEntered();
        await deleGate;
      }
    };

    const deletingB = storage.delete(
      { operationId: "d1", storageKey: "b.png", locator: { key: "b.png" } },
      context(),
    );
    await deleStarted;

    // Cancelling the buffered stream A must NOT release or close the session currently executing DELE for B,
    // nor allow a concurrent third call C to hijack B's active session.
    if (readA.type === "stream") {
      await readA.stream.cancel();
    }
    const listingC = storage.listFiles!({ limit: 10 }, context());
    releaseDele();

    await deletingB;
    const pageC = await listingC;
    expect(pageC.items.map((i) => i.storageKey)).toEqual(["a.png"]);
    expect(ftp.connectionsOpened).toBe(1);
  } finally {
    ftp.faults.onCommand = null;
    await storage.dispose?.();
    await ftp.close();
  }
});

test("FTP shares same-key write locks across hot-reloaded instances of the same storage source ID", async () => {
  const ftp = await startFtpServer({ loginDir: "/" });
  const oldInstance = await runtime(ftp.port, {}, {}, "same-source-id");
  const newInstance = await runtime(ftp.port, {}, {}, "same-source-id");
  try {
    const results = await Promise.allSettled([
      oldInstance.write(
        {
          operationId: "old-op",
          fileId: "f-old",
          storageKey: "shared/photo.png",
          file: file("from-old"),
        },
        context(),
      ),
      newInstance.write(
        {
          operationId: "new-op",
          fileId: "f-new",
          storageKey: "shared/photo.png",
          file: file("from-new"),
        },
        context(),
      ),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((r) => r.status === "rejected");
    expect(rejected?.status === "rejected" && rejected.reason.code).toBe(
      "CONFLICT",
    );
  } finally {
    await oldInstance.dispose?.();
    await newInstance.dispose?.();
    await ftp.close();
  }
});

test("FTP strict listing rejects unparseable lines, handles xattr/DOS/MLSD missing size, blocks symlink scopes, and preserves 4xx errors", async () => {
  const ftp = await startFtpServer({
    loginDir: "/",
    enableSize: false,
    enableMlsd: false,
  });
  const storage = await runtime(ftp.port);
  try {
    // 1. Corrupt listing line must NOT be silently dropped (prevents overwriting existing file or false delete success)
    ftp.files.set("/existing.png", new TextEncoder().encode("precious"));
    ftp.faults.rawListingOverride =
      "CORRUPT UNPARSEABLE LINE\r\n-rw-r--r-- 1 ftp ftp 4 Jan 01 00:00 other.png\r\n";

    await expect(
      storage.write(
        {
          operationId: "no-overwrite",
          fileId: "f",
          storageKey: "existing.png",
          file: file("clobber"),
        },
        context(),
      ),
    ).rejects.toMatchObject({ code: "INVALID_DATA", retryable: false });
    expect(new TextDecoder().decode(ftp.files.get("/existing.png"))).toBe(
      "precious",
    );

    ftp.faults.deleDeniedPaths.add("/existing.png");
    await expect(
      storage.delete(
        {
          operationId: "no-false-del",
          storageKey: "existing.png",
          locator: { key: "existing.png" },
        },
        context(),
      ),
    ).rejects.toMatchObject({ code: "INVALID_DATA", retryable: false });

    // 2. macOS '@' and SELinux '.' extended attribute markers in Unix LIST are parsed rather than dropped
    ftp.faults.rawListingOverride =
      [
        "-rw-r--r--@ 1 ftp ftp 8 Jan 01 00:00 existing.png",
        "-rw-r--r--. 1 ftp ftp 0 Jan 01 00:00 zero.png",
      ].join("\r\n") + "\r\n";
    await expect(
      storage.write(
        {
          operationId: "xattr-conflict",
          fileId: "f",
          storageKey: "existing.png",
          file: file("clobber"),
        },
        context(),
      ),
    ).rejects.toMatchObject({ code: "CONFLICT", retryable: false });

    const unixPage = await storage.listFiles!({ limit: 10 }, context());
    expect(unixPage.items).toEqual([
      {
        storageKey: "existing.png",
        locator: { key: "existing.png" },
        byteSize: 8,
      },
      { storageKey: "zero.png", locator: { key: "zero.png" }, byteSize: 0 },
    ]);

    // 3. DOS LIST format parsing
    ftp.faults.rawListingOverride =
      [
        "01-15-26  03:04PM       <DIR>          sub",
        "01-15-26  03:05PM                 2048 dos.png",
      ].join("\r\n") + "\r\n";
    const dosPage = await storage.listFiles!({ limit: 1 }, context());
    expect(dosPage.items).toEqual([
      { storageKey: "dos.png", locator: { key: "dos.png" }, byteSize: 2048 },
    ]);

    // 4. Transient 450 during DELE 550 confirmation stays retryable SERVICE (not permanent ACCESS_DENIED)
    ftp.faults.rawListingOverride = null;
    ftp.faults.listCode = 450;
    await expect(
      storage.delete(
        {
          operationId: "transient-450",
          storageKey: "existing.png",
          locator: { key: "existing.png" },
        },
        context(),
      ),
    ).rejects.toMatchObject({ code: "SERVICE", retryable: true });
    ftp.faults.listCode = 0;
    ftp.faults.deleDeniedPaths.clear();

    // 5. Symlink directory explicitly passed as scan `scope` is rejected
    ftp.directories.add("/outside");
    ftp.files.set("/outside/secret.png", new Uint8Array(10));
    ftp.directories.add("/linked"); // server might allow CWD if symlink points to directory
    ftp.symlinks.set("/linked-alias", "/outside");
    await expect(
      storage.listFiles!({ scope: "linked-alias", limit: 10 }, context()),
    ).rejects.toMatchObject({ code: "INVALID_INPUT", retryable: false });
  } finally {
    await storage.dispose?.();
    await ftp.close();
  }

  // 6. MLSD missing `size` fact keeps byteSize undefined rather than 0, while explicit size=0 keeps 0
  const mlsdFtp = await startFtpServer({ loginDir: "/", enableMlsd: true });
  const mlsdStorage = await runtime(mlsdFtp.port);
  try {
    mlsdFtp.faults.rawListingOverride =
      [
        "type=cdir; .",
        "type=pdir; ..",
        "type=file; nosize.png",
        "type=file;size=0; empty.png",
        "type=file;size=42; sized.png",
      ].join("\r\n") + "\r\n";
    const page = await mlsdStorage.listFiles!({ limit: 10 }, context());
    expect(page.items).toEqual([
      { storageKey: "empty.png", locator: { key: "empty.png" }, byteSize: 0 },
      {
        storageKey: "nosize.png",
        locator: { key: "nosize.png" },
        byteSize: undefined,
      },
      { storageKey: "sized.png", locator: { key: "sized.png" }, byteSize: 42 },
    ]);
  } finally {
    await mlsdStorage.dispose?.();
    await mlsdFtp.close();
  }
});

test("FTP propagates AbortController cancellation during upload and pool queue wait without leaking slots or stream locks", async () => {
  const ftp = await startFtpServer({ loginDir: "/" });
  const storage = await runtime(ftp.port, { maxConnections: 1 });
  try {
    let uploadStarted!: () => void;
    const inFlight = new Promise<void>((r) => {
      uploadStarted = r;
    });
    let trackedStream: ReadableStream<Uint8Array> | undefined;
    const slowFile: FileInput = {
      ...file(),
      metadata: { ...file().metadata, byteSize: 65536 },
      async openRead() {
        trackedStream = new ReadableStream<Uint8Array>({
          start(c) {
            c.enqueue(new Uint8Array(32));
            uploadStarted();
          },
          pull() {
            return new Promise(() => {});
          },
        });
        return trackedStream;
      },
    };

    const firstAbort = new AbortController();
    const writing1 = storage.write(
      {
        operationId: "ab-1",
        fileId: "f1",
        storageKey: "slow.png",
        file: slowFile,
      },
      context(firstAbort.signal),
    );
    await inFlight;

    // Queue a second caller while maxConnections=1 is saturated, then abort the queued caller
    const queuedAbort = new AbortController();
    const queuedRead = storage.read(
      { storageKey: "slow.png", locator: { key: "slow.png" }, mode: "stream" },
      context(queuedAbort.signal),
    );
    queuedAbort.abort(new Error("Queued caller cancelled"));
    await expect(queuedRead).rejects.toThrow("Queued caller cancelled");

    // Abort the in-flight upload
    firstAbort.abort(new Error("Upload cancelled"));
    await expect(writing1).rejects.toThrow("Upload cancelled");
    expect(trackedStream?.locked).toBe(false);
    expect(ftp.files.has("/slow.png")).toBe(false);

    // Pool slot must be healthy and available for subsequent operations
    await storage.write(
      {
        operationId: "after-abort",
        fileId: "f2",
        storageKey: "healthy.png",
        file: file("ok"),
      },
      context(),
    );
    const check = await storage.read(
      {
        storageKey: "healthy.png",
        locator: { key: "healthy.png" },
        mode: "stream",
      },
      context(),
    );
    expect(check.type).toBe("stream");
    if (check.type === "stream") {
      expect(await new Response(check.stream).text()).toBe("ok");
    }
  } finally {
    await storage.dispose?.();
    await ftp.close();
  }
});
