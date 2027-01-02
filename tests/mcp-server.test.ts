import { startRuntime } from "../src/runtime";
import { SITE_SCOPES } from "../shared/api";
import { tools } from "../src/mcp/registry";
import { expect, test, spyOn } from "bun:test";
import { handler } from "../src/http/app";
import { fixture } from "./helpers";
import { call, issue, request, rpc } from "./mcp-helpers";

test("MCP is opt-in, Bearer-only and uses current permissions on every request", async () => {
  const f = await fixture();
  try {
    const { token, id } = await issue(f, ["files:read"]);
    f.app.config.mcpEnabled = false;
    const serve = handler(f.app);
    expect((await serve(request(token, "tools/list"))).status).toBe(404);
    f.app.config.mcpEnabled = true;
    expect(
      (await serve(request("", "tools/list", {}, { cookie: f.cookie }))).status,
    ).toBe(401);
    expect(
      (
        await serve(
          request(token, "tools/list", {}, { origin: "https://other.test" }),
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await serve(
          request(token, "tools/list", {}, { "Mcp-Method": "tools/call" }),
        )
      ).status,
    ).toBe(400);
    const list = await rpc(f, token, "tools/list");
    expect(list.cacheScope).toBe("private");
    expect(list.ttlMs).toBe(0);
    expect(list.tools.map((t: { name: string }) => t.name)).toContain(
      "search_images",
    );
    const reply = await call(f, token, "search_images");
    expect(reply.structuredContent.items).toEqual([]);
    expect((await f.request("/api/tokens/" + id, "DELETE")).ok).toBe(true);
    expect((await serve(request(token, "tools/list"))).status).toBe(401);
    expect(
      (
        await serve(
          request(token, "tools/call", {
            name: "search_images",
            arguments: {},
          }),
        )
      ).status,
    ).toBe(401);
  } finally {
    await f.close();
  }
});

test("opening uploads to guests does not make MCP accept guest, expired or upload credentials", async () => {
  const f = await fixture();
  try {
    f.app.config.mcpEnabled = true;
    const serve = handler(f.app);
    const profile = await f.app.configuration.profileEditor(f.profileId);
    await f.app.configuration.saveProfileEditor(
      {
        ...profile,
        expectedVersion: profile.configVersion,
        allowGuestUpload: true,
      },
      f.profileId,
    );
    const chunk = await (
      await f.request("/api/uploads", "POST", {
        profileId: f.profileId,
        size: f.png.length,
      })
    ).json();
    expect(chunk.uploadKey).toBeString();
    const credentials: Record<string, string>[] = [
      {},
      { "x-upload-key": chunk.uploadKey },
      { authorization: "Bearer invalid", cookie: f.cookie },
    ];
    for (const headers of credentials) {
      const response = await serve(
        request(
          "",
          "tools/call",
          { name: "get_upload_options", arguments: {} },
          headers,
        ),
      );
      expect(response.status).toBe(401);
    }
    const expiresAt = Date.now() + 60000;
    const { token } = await (
      await f.request("/api/tokens", "POST", {
        name: "expiring",
        scopes: ["files:upload"],
        expiresAt,
      })
    ).json();
    expect((await serve(request(token, "tools/list"))).status).toBe(200);
    const clock = spyOn(Date, "now").mockReturnValue(expiresAt);
    try {
      expect((await serve(request(token, "tools/list"))).status).toBe(401);
    } finally {
      clock.mockRestore();
    }
  } finally {
    await f.close();
  }
});

test("MCP keeps concurrent accounts separate and rechecks permissions after demotion", async () => {
  const f = await fixture();
  try {
    const auth = f.app.auth;
    const owner = await auth.authenticate(
      new Request("http://localhost", { headers: { cookie: f.cookie } }),
    );
    const { id } = await auth.saveUser(owner, {
      username: "editor",
      password: "test-password",
      role: "admin",
    });
    const { secret } = await auth.login("editor", "test-password", "editor");
    const editor = await auth.authenticate(
      new Request("http://localhost", {
        headers: { cookie: "session=" + secret },
      }),
    );
    const reader = await auth.token(editor, "read", null, null, ["files:read"]);
    const manager = await auth.token(editor, "site", null, null, [
      "site:files",
    ]);
    const { token } = await issue(f, ["files:read"]);
    const image = await (await f.upload()).json();
    await f.app.files.sweep();
    f.app.config.mcpEnabled = true;
    const serve = handler(f.app);
    const search = (key: string) =>
      serve(
        request(key, "tools/call", { name: "search_images", arguments: {} }),
      );
    const [mine, other, site] = await Promise.all([
      search(token),
      search(reader.token),
      serve(request(manager.token, "tools/list")),
    ]);
    expect((await mine.json()).result.structuredContent.items[0].id).toBe(
      image.id,
    );
    expect((await other.json()).result.structuredContent.items).toEqual([]);
    expect((await site.json()).result.tools.length).toBeGreaterThan(4);
    await auth.saveUser(
      owner,
      {
        status: "active",
        role: "member",
        maxUploadBytes: null,
        dailyUploadLimit: null,
        profileIds: [f.profileId],
      },
      id,
    );
    expect((await search(manager.token)).status).toBe(403);
    expect((await search(reader.token)).status).toBe(200);
  } finally {
    await f.close();
  }
});

test("catalog follows grants and matches the management operations", async () => {
  const f = await fixture();
  try {
    const names = tools.map((t) => t.name);
    expect(new Set(names).size).toBe(26);
    expect(new Set(tools.flatMap((t) => t.operations)).size).toBe(54);
    const matrix = [
      [
        ["files:read"],
        ["find_categories", "get_image", "get_link_options", "search_images"],
      ],
      [["files:upload"], ["get_upload_options", "upload_from_url"]],
      [["files:organize"], ["create_category", "organize_images"]],
      [
        ["site:plugins"],
        [
          "install_extension",
          "list_extensions",
          "reload_plugin",
          "uninstall_extension",
        ],
      ],
      [
        ["site:themes"],
        [
          "configure_theme",
          "install_extension",
          "list_extensions",
          "set_theme_state",
          "uninstall_extension",
        ],
      ],
      [
        ["site:operations"],
        ["get_image_operations", "get_site_statistics", "get_site_status"],
      ],
      [["site:configuration"], ["diagnose_upload_profile", "list_extensions"]],
      [
        ["site:configuration", "site:secrets"],
        ["diagnose_upload_profile", "list_extensions", "upgrade_plugin_config"],
      ],
      [["site:backups"], []],
      [SITE_SCOPES, names],
    ] as const;
    await Promise.all(
      matrix.map(async ([scopes, expected]) => {
        const { token } = await issue(f, scopes);
        const catalog = await rpc(f, token, "tools/list");
        expect(catalog.tools.map((t: { name: string }) => t.name)).toEqual(
          expected,
        );
        expect(JSON.stringify(catalog)).not.toContain(token);
        if (scopes === SITE_SCOPES) {
          const permissions = await (
            await f.request("/api/auth/permissions", "GET", undefined, token)
          ).json();
          for (const t of tools) {
            const shown = catalog.tools.find(
              (entry: { name: string }) => entry.name === t.name,
            );
            expect(shown.annotations.readOnlyHint).toBe(t.readOnly);
            expect(shown.inputSchema.type).toBe("object");
            expect(shown.outputSchema.type).toBe("object");
            for (const id of t.operations)
              expect(permissions.operationIds).toContain(id);
          }
        }
      }),
    );
  } finally {
    await f.close();
  }
}, 15000);

test("legacy initialization and modern discovery share a stateless endpoint", async () => {
  const f = await fixture();
  try {
    const { token } = await issue(f, ["files:read"]);
    const discovery = await rpc(f, token, "server/discover");
    expect(discovery.capabilities.tools.listChanged).toBe(false);
    const serve = handler(f.app);
    const legacy = await serve(
      new Request("http://localhost/api/mcp", {
        method: "POST",
        headers: {
          authorization: "Bearer " + token,
          accept: "application/json, text/event-stream",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 31,
          method: "initialize",
          params: {
            protocolVersion: "2025-11-25",
            clientInfo: { name: "test", version: "1" },
            capabilities: {},
          },
        }),
      }),
    );
    expect(legacy.status).toBe(200);
    expect(legacy.headers.get("mcp-session-id")).toBeNull();
    expect(await legacy.text()).toContain("2025-11-25");
    const stream = await serve(
      new Request("http://localhost/api/mcp", {
        method: "POST",
        headers: {
          authorization: "Bearer " + token,
          accept: "application/json, text/event-stream",
          "content-type": "application/json",
          "mcp-protocol-version": "2025-11-25",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 32,
          method: "tools/call",
          params: { name: "search_images", arguments: { limit: 1 } },
        }),
      }),
    );
    expect(stream.headers.get("content-type")).toContain("text/event-stream");
    const data = (await stream.text())
      .split("\n")
      .find((line) => line.startsWith("data:"))!;
    expect(JSON.parse(data.slice(5)).result.structuredContent.items).toEqual(
      [],
    );
    const invalid = await serve(
      request(token, "tools/list", {}, { host: "other.example.test" }),
    );
    expect(invalid.status).toBe(403);
    const tooBig = await serve(
      request(token, "tools/call", {
        name: "search_images",
        arguments: { q: "x".repeat(131072) },
      }),
    );
    expect(tooBig.status).toBe(413);
    const bad = await call(f, token, "get_image", { id: "owners" });
    expect(bad.isError).toBe(true);
    expect(bad.structuredContent.code).toBe("INVALID_INPUT");
    expect(bad.structuredContent.requestId).toBeString();
  } finally {
    await f.close();
  }
});

test("maintenance drains a live MCP operation and rebuilds its application", async () => {
  const f = await fixture();
  const entered = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  let runtime: Awaited<ReturnType<typeof startRuntime>> | undefined;
  try {
    const { token } = await issue(f, SITE_SCOPES);
    await f.app.close();
    runtime = await startRuntime(
      { ...f.overrides, mcpEnabled: true },
      { sweep: false },
    );
    const original = runtime.app;
    const options = original.files.processing.presets;
    const read = options.options.bind(options);
    spyOn(options, "options").mockImplementationOnce(async (actor) => {
      entered.resolve();
      await resume.promise;
      return read(actor);
    });
    const call = runtime
      .fetch(
        request(token, "tools/call", {
          name: "list_processing_options",
          arguments: {},
        }),
      )
      .then((r) => r.json());
    await entered.promise;
    const backup = runtime.fetch(
      new Request("http://localhost/api/system/backups", {
        method: "POST",
        headers: { authorization: "Bearer " + token },
      }),
    );
    let status = 0;
    try {
      for (let i = 0; i < 40 && status !== 503; i++) {
        await Bun.sleep(5);
        const pending = await runtime.fetch(request(token, "tools/list"));
        status = pending.status;
        await pending.arrayBuffer();
      }
    } finally {
      resume.resolve();
    }
    const finished = await call;
    const response = await backup;
    await response.arrayBuffer();
    expect(status).toBe(503);
    expect(finished.result.isError).not.toBe(true);
    expect(response.status).toBe(201);
    expect(runtime.app).not.toBe(original);
    const after = await runtime.fetch(
      request(token, "tools/call", { name: "search_images", arguments: {} }),
    );
    expect((await after.json()).result.structuredContent.items).toEqual([]);
  } finally {
    resume.resolve();
    await runtime?.close();
    await f.close();
  }
}, 20000);

test("permission-scoped schemas stay reusable across requests without retaining identities", () => {
  for (const t of tools) {
    const scope = t.scope;
    if (!scope) continue;
    for (const permitted of [false, true]) {
      const first = scope(t.input, () => permitted);
      const another = scope(t.input, () => permitted);
      expect(another).toBe(first);
    }
  }
});
