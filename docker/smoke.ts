import { SITE_SCOPES } from "../shared/api";
import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { demoManifest, demoPackage } from "../tests/package-fixtures";

// Bun loads the developer's .env; do not let it override the isolated Compose env file.
const composeKeys = new Set([
  "ENCRYPTION_KEY",
  "INITIAL_OWNER_USERNAME",
  "INITIAL_OWNER_PASSWORD",
  "PUBLIC_ORIGIN",
  "MCP_ENABLED",
  "HTTP_PORT",
  "PUBLISH_ADDRESS",
  "POSTGRES_PASSWORD",
  "TRUSTED_PROXIES",
  "REGISTRY_URL",
  "COMPOSE_PROJECT_NAME",
  "COMPOSE_FILE",
]);
const childEnv = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => !composeKeys.has(key)),
);
// Deployment smoke test: packaged runtime, default setup and volume persistence.
async function command(args: string[]) {
  const p = Bun.spawn(args, { stdout: "pipe", stderr: "pipe", env: childEnv });
  const [out, err, code] = await Promise.all([
    new Response(p.stdout).text(),
    new Response(p.stderr).text(),
    p.exited,
  ]);
  if (code !== 0)
    throw new Error(`${args[0]} ${args[1]} failed (${code}): ${err}`);
  return out.trim();
}
const image = process.env.PICLOOM_TEST_IMAGE || "picloom:local";
if (process.env.PICLOOM_TEST_IMAGE) console.log(`Using local image ${image}`);
else {
  console.log(`Building ${image}`);
  await command(["docker", "build", "-t", image, "."]);
}
for (const backend of ["sqlite", "postgres"]) {
  const project = `picloom-smoke-${backend}-${crypto.randomUUID().slice(0, 8)}`;
  const temp = await mkdtemp(join(tmpdir(), "picloom-docker-"));
  const envFile = join(temp, ".env");
  const overrideFile = join(temp, "compose.test.json");
  await writeFile(
    overrideFile,
    JSON.stringify({
      volumes: {
        "test-data": {},
        ...(backend === "postgres" ? { "test-postgres": {} } : {}),
      },
      services: {
        picloom: {
          image,
          pull_policy: "never",
          volumes: [`test-data:/var/lib/picloom`],
        },
        ...(backend === "postgres"
          ? {
              postgres: {
                volumes: [`test-postgres:/var/lib/postgresql/data`],
              },
            }
          : {}),
      },
    }),
  );
  const probe = Bun.serve({ port: 0, fetch: () => new Response() });
  const port = probe.port;
  await probe.stop(true);
  const origin = `http://127.0.0.1:${port}`;
  const username = "smoke-owner";
  const password = crypto.randomUUID();
  await writeFile(
    envFile,
    `ENCRYPTION_KEY=${crypto.randomUUID().replaceAll("-", "")}${crypto.randomUUID().replaceAll("-", "")}
INITIAL_OWNER_USERNAME=${username}
INITIAL_OWNER_PASSWORD=${password}
POSTGRES_PASSWORD=${crypto.randomUUID().replaceAll("-", "")}
PUBLIC_ORIGIN=${origin}
MCP_ENABLED=true
HTTP_PORT=${port}
PUBLISH_ADDRESS=127.0.0.1
`,
    { mode: 0o600 },
  );
  const compose = (...args: string[]) =>
    command([
      "docker",
      "compose",
      "--env-file",
      envFile,
      "-p",
      project,
      "-f",
      `compose.${backend}.yml`,
      "-f",
      overrideFile,
      ...args,
    ]);
  let cookie = "",
    csrf = "";
  async function request(path: string, method = "GET", value?: unknown) {
    const headers = new Headers({ origin });
    if (cookie) headers.set("cookie", cookie);
    if (csrf) headers.set("x-csrf-token", csrf);
    let body: BodyInit | undefined;
    if (value instanceof FormData) body = value;
    else if (value !== undefined) {
      body = JSON.stringify(value);
      headers.set("content-type", "application/json");
    }
    return fetch(origin + path, {
      method,
      headers,
      body,
      signal: AbortSignal.timeout(30000),
    });
  }
  async function checkMcp(fileId: string) {
    const issued = await request("/api/tokens", "POST", {
      name: "Docker smoke test",
      scopes: SITE_SCOPES,
    });
    assert.equal(issued.status, 201);
    const { token } = await issued.json();
    for (const mode of ["legacy", "auto"] as const) {
      const sdk = new Client(
        { name: "picloom-smoke", version: "1" },
        { versionNegotiation: { mode } },
      );
      try {
        await sdk.connect(
          new StreamableHTTPClientTransport(new URL("/api/mcp", origin), {
            requestInit: { headers: { Authorization: "Bearer " + token } },
          }),
        );
        const { tools } = await sdk.listTools();
        assert.equal(tools.length, 26);
        async function call(name: string, args: Record<string, unknown> = {}) {
          const result = await sdk.callTool({ name, arguments: args });
          assert.notEqual(result.isError, true, name);
          assert.ok(result.structuredContent, name);
          return result.structuredContent as Record<string, unknown>;
        }
        const data = await call("search_images", { limit: 1 });
        assert.ok(Array.isArray(data.items));
        assert.equal(data.items[0]?.id, fileId);
        if (mode === "auto") {
          await call("list_extensions");
          await call("list_processing_options");
          await call("get_site_status");
          const installed = await call("install_extension", {
            kind: "plugin",
            id: demoManifest.id,
            version: demoManifest.version,
          });
          assert.equal(installed.alreadyInstalled, true);
          const tag = await call("create_category", {
            kind: "tag",
            name: "MCP smoke",
          });
          assert.equal(typeof tag.id, "string");
          const batch = await call("organize_images", {
            kind: "tag",
            ids: [fileId, "missing"],
            add: [tag.id],
          });
          assert.deepEqual(batch.succeeded, [fileId]);
          assert.ok(batch.requestId);
          const detail = await sdk.callTool({
            name: "get_image",
            arguments: { id: fileId, includeThumbnail: true },
          });
          assert.ok(
            Array.isArray(detail.content) &&
              detail.content.some(
                (part) =>
                  part.type === "image" && part.mimeType === "image/webp",
              ),
          );
        }
      } finally {
        await sdk.close();
      }
    }
    console.log(backend + ": both MCP clients found the uploaded image");
  }
  async function login() {
    const result = await request("/api/auth/login", "POST", {
      username,
      password,
    });
    assert.equal(result.status, 200, await result.clone().text());
    assert.equal((await result.json()).user.role, "owner");
    cookie = result.headers.get("set-cookie")!.split(";")[0]!;
    csrf = (await (await request("/api/auth/session")).json()).csrfToken;
  }
  try {
    console.log(`${backend}: starting isolated deployment`);
    await compose("up", "-d", "--no-build", "--wait", "--wait-timeout", "180");
    assert.equal((await request("/")).status, 200);
    assert.equal((await request("/app/images")).status, 200);
    await login();
    const plugin = new FormData();
    plugin.set("file", new File([new Uint8Array(demoPackage())], "plugin.zip"));
    const inspected = await request("/api/plugins/inspect", "POST", plugin);
    assert.equal(inspected.status, 200, await inspected.clone().text());
    const installed = await request("/api/plugins/install", "POST", {
      ticket: (await inspected.json()).ticket,
      confirmTrusted: true,
    });
    assert.equal(installed.status, 201, await installed.clone().text());
    assert.equal((await installed.json()).status, "loaded");
    const png = await sharp({
      create: { width: 320, height: 160, channels: 3, background: "#42b883" },
    })
      .png()
      .toBuffer();
    const form = new FormData();
    form.set("file", new File([new Uint8Array(png)], "sample.png"));
    const uploaded = await request("/api/files", "POST", form);
    assert.equal(uploaded.status, 201, await uploaded.clone().text());
    const file = await uploaded.json();
    await checkMcp(file.id);
    const thumbnail = await request(`/api/files/${file.id}/thumbnail`);
    assert.equal(thumbnail.status, 200);
    const metadata = await sharp(await thumbnail.arrayBuffer()).metadata();
    assert.equal(metadata.format, "webp");
    const path = new URL(file.url).pathname;
    assert.deepEqual(
      Buffer.from(await (await request(path)).arrayBuffer()),
      png,
    );
    const backup = await request("/api/system/backups", "POST");
    assert.equal(backup.status, 201, await backup.clone().text());
    const restore = await fetch(
      origin + "/api/system/backups/" + (await backup.json()).id + "/restore",
      {
        method: "POST",
        headers: {
          origin,
          cookie,
          "x-csrf-token": csrf,
          "x-confirm-restore": "restore",
        },
        signal: AbortSignal.timeout(30000),
      },
    );
    assert.equal(restore.status, 200, await restore.text());
    assert.equal((await request("/api/auth/session")).status, 401);
    // The offline CLI must open the existing database with the server stopped.
    await compose("stop", "picloom");
    assert.match(
      await compose(
        "run",
        "--rm",
        "--no-deps",
        "picloom",
        "/app/picloom",
        "init-db",
      ),
      /Database initialized/,
    );
    // Recreate containers and their networks, retaining the test volumes.
    await writeFile(
      envFile,
      (await readFile(envFile, "utf8")).replace(
        "MCP_ENABLED=true",
        "MCP_ENABLED=false",
      ),
    );
    await compose("down");
    await compose("up", "-d", "--no-build", "--wait", "--wait-timeout", "180");
    await login();
    assert.equal((await request("/api/mcp", "POST", {})).status, 404);
    const plugins = await (await request("/api/plugins")).json();
    assert.ok(
      plugins.some(
        (p: { id: string; status: string }) =>
          p.id === demoManifest.id && p.status === "loaded",
      ),
    );
    assert.equal(
      (await (await request("/api/files/" + file.id)).json()).id,
      file.id,
    );
    assert.deepEqual(
      Buffer.from(await (await request(path)).arrayBuffer()),
      png,
    );
    console.log(
      `${backend}: startup, login, upload, thumbnail, original, backup, restore, offline CLI and plugin reload passed`,
    );
  } finally {
    // Only this test's isolated project and temporary directories are disposable.
    await compose("down", "--volumes", "--remove-orphans");
    await rm(temp, { recursive: true, force: true });
  }
}
