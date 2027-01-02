import { expect, test, spyOn } from "bun:test";
import { createHash } from "node:crypto";
import { Conflict } from "../src/core/errors";
import { Marketplace } from "../src/core/marketplace";
import { startRuntime } from "../src/runtime";
import { fixture } from "./helpers";
import { call, issue, request, rpc, type Fixture } from "./mcp-helpers";
import { themePackage } from "./theme-fixtures";
import { demoPackage, demoManifest } from "./package-fixtures";

const theme = { kind: "theme", id: "example.theme", version: "1.2.0" };
const plugin = {
  kind: "plugin",
  id: demoManifest.id,
  version: demoManifest.version,
};

async function agent(f: Fixture, scope: string) {
  const { token } = await issue(f, [scope]);
  return (name: string, args: Record<string, unknown> = {}) =>
    call(f, token, name, args);
}

function registry(f: Fixture, themeVersion = theme.version) {
  const packages = [
    { ...theme, version: themeVersion, bytes: themePackage(themeVersion) },
    { ...plugin, bytes: demoPackage() },
  ];
  const base = "https://registry.example.test/";
  const manifest = packages.map(({ kind, id, version, bytes }, index) => ({
    type: kind,
    id,
    version,
    apiVersion: 1,
    publisher: "community",
    repo: "test/sample",
    downloadUrl: base + index + ".zip",
    sha256: createHash("sha256").update(bytes).digest("hex"),
    size: bytes.length,
    defaultLocale: "en-US",
    messages: { "en-US": { "package.name": "Sample " + kind } },
    ...(kind === "theme" ? { pages: ["home"] } : { kind: "path" }),
  }));
  const hits: string[] = [];
  f.app.marketplace = new Marketplace(
    base + "index.json",
    f.app.packages,
    f.app.themes,
    async (url) => {
      hits.push(url);
      const i = manifest.findIndex((item) => item.downloadUrl === url);
      if (i >= 0) return new Uint8Array(packages[i]!.bytes);
      expect(url).toBe(base + "index.json");
      return new TextEncoder().encode(
        JSON.stringify({
          format: 1,
          generatedAt: "2026-12-08T00:00:00.000Z",
          packages: manifest,
        }),
      );
    },
  );
  return hits;
}

test("MCP separates marketplace access from installed inventory and discovers updates without staging", async () => {
  const f = await fixture();
  try {
    const hits = registry(f);
    const themes = await agent(f, "site:themes");
    const plugins = await agent(f, "site:plugins");
    const config = await agent(f, "site:configuration");
    const inventory = await themes("list_extensions");
    expect(inventory.structuredContent?.items[0]).toMatchObject({
      type: "theme",
      active: true,
    });
    expect(JSON.stringify(inventory)).not.toContain("configSchema");
    expect((await themes("list_extensions", { kind: "plugin" })).isError).toBe(
      true,
    );
    expect(
      (await themes("list_extensions", { source: "updates", kind: "plugin" }))
        .isError,
    ).toBe(true);
    expect(
      (await config("list_extensions", { source: "market" })).isError,
    ).toBe(true);
    expect((await plugins("list_extensions", { kind: "theme" })).isError).toBe(
      true,
    );
    expect(hits).toHaveLength(0);
    const available = await themes("list_extensions", {
      source: "market",
      kind: "plugin",
      q: "Sample",
    });
    expect(available.structuredContent?.items[0]).toMatchObject({
      id: plugin.id,
      kind: "path",
      type: "plugin",
    });
    expect((await themes("install_extension", plugin)).isError).toBe(true);
    expect(
      (await themes("install_extension", theme)).structuredContent,
    ).toMatchObject({ status: "loaded", active: false, enabled: false });
    expect(
      (await themes("install_extension", theme)).structuredContent
        ?.alreadyInstalled,
    ).toBe(true);
    const updatedCatalog = registry(f, "1.10.0");
    const updates = await themes("list_extensions", {
      source: "updates",
      limit: 1,
    });
    expect(updates.structuredContent?.items).toMatchObject([
      { id: theme.id, version: "1.10.0", installedVersion: theme.version },
    ]);
    expect(hits).toHaveLength(2);
    expect(updatedCatalog).toHaveLength(1);
  } finally {
    await f.close();
  }
});

test("MCP edits only selected theme fields, verifies activation and reports uninstall conflicts", async () => {
  const f = await fixture();
  try {
    registry(f);
    const use = await agent(f, "site:themes");
    await use("install_extension", theme);
    const target = { id: theme.id, version: theme.version };
    const saved = await use("configure_theme", {
      ...target,
      changes: { welcome: { "en-US": "Hello" }, count: 3 },
    });
    expect(saved.isError).not.toBe(true);
    const item = (
      await use("list_extensions", { ...theme, detail: "settings" })
    ).structuredContent?.items[0];
    expect(item.settings).toMatchObject({
      welcome: { "en-US": "Hello", "zh-CN": "欢迎" },
      count: 3,
      heading: "Original",
    });
    expect(item.configSchema.properties.count.minimum).toBe(1);
    expect(
      (await use("configure_theme", { ...target, changes: { count: 0 } }))
        .isError,
    ).toBe(true);
    expect(
      (await use("configure_theme", { ...target, changes: { unknown: "new" } }))
        .isError,
    ).toBe(true);
    expect(
      (await use("list_extensions", { ...theme, detail: "preview" }))
        .structuredContent?.items[0].preview.baseUrl,
    ).toBeTruthy();
    const active = await use("set_theme_state", { ...target, state: "active" });
    expect(active.structuredContent).toMatchObject({
      active: true,
      enabled: true,
      id: theme.id,
    });
    const blocked = await use("uninstall_extension", theme);
    expect(blocked.isError).toBe(true);
    expect(blocked.structuredContent?.active).toBe(true);
    expect(
      (await use("set_theme_state", { id: null, state: "active" }))
        .structuredContent,
    ).toMatchObject({ source: "builtin", active: true });
    expect(
      (await use("set_theme_state", { ...target, state: "disabled" }))
        .structuredContent?.enabled,
    ).toBe(false);
    expect(
      (await use("uninstall_extension", theme)).structuredContent?.removed,
    ).toBe(true);
    expect(await use("uninstall_extension", theme)).toMatchObject({
      isError: true,
      structuredContent: {
        code: "NOT_FOUND",
        message: expect.stringContaining("not installed"),
      },
    });
  } finally {
    await f.close();
  }
});

test("MCP distinguishes failed plugin loads, reloads, and exposes references only on demand", async () => {
  const f = await fixture();
  try {
    registry(f);
    const use = await agent(f, "site:plugins");
    const first = spyOn(f.app.plugins, "loadPackage").mockRejectedValueOnce(
      new Error("private loader failure"),
    );
    const failed = await use("install_extension", plugin);
    first.mockRestore();
    expect(failed.structuredContent?.status).toBe("failed");
    expect(failed.isError).toBe(true);
    expect(JSON.stringify(failed)).not.toContain("private loader");
    expect(
      (await use("reload_plugin", { id: plugin.id, version: plugin.version }))
        .structuredContent?.status,
    ).toBe("loaded");
    const reloaded = await use("reload_plugin", {
      id: plugin.id,
      version: plugin.version,
    });
    expect(reloaded).toMatchObject({
      isError: true,
      structuredContent: {
        code: "CONFLICT",
        message: expect.stringContaining("already loaded"),
      },
    });
    const profile = await f.app.configuration.profileEditor(f.profileId);
    const next = await f.app.configuration.saveProfileEditor(
      {
        ...profile,
        expectedVersion: profile.configVersion,
        path: { pluginId: plugin.id, version: plugin.version, config: {} },
      },
      f.profileId,
    );
    const config = await agent(f, "site:configuration");
    const listed = await config("list_extensions", {
      ...plugin,
      detail: "references",
    });
    expect(listed.structuredContent?.items[0].references).toMatchObject([
      { key: next.path.key, ownerId: f.profileId },
    ]);
    const denied = await use("uninstall_extension", plugin);
    expect(denied.isError).toBe(true);
    expect(denied.structuredContent?.references).toMatchObject([
      { ownerType: "profile" },
    ]);
  } finally {
    await f.close();
  }
});

test("shutdown drains an interrupted inspection without starting installation", async () => {
  const f = await fixture();
  const release = Promise.withResolvers<void>();
  let runtime: Awaited<ReturnType<typeof startRuntime>> | undefined;
  try {
    const { token } = await issue(f, ["site:plugins"]);
    await f.app.close();
    runtime = await startRuntime(
      { ...f.overrides, mcpEnabled: true },
      { sweep: false },
    );
    const { app } = runtime;
    const controller = new AbortController();
    const cancel = spyOn(app.packages, "cancel");
    const install = spyOn(app.packages, "install");
    const pause = spyOn(app.files.tasks, "pause");
    spyOn(app.marketplace, "stagePlugin").mockImplementationOnce(async () => {
      const inspected = await app.packages.inspect(demoPackage());
      controller.abort();
      await release.promise;
      return inspected;
    });
    const req = request(token, "tools/call", {
      name: "install_extension",
      arguments: plugin,
    });
    const response = await runtime.fetch(
      new Request(req, { signal: controller.signal }),
    );
    await response.arrayBuffer();
    const closing = runtime.close();
    runtime = undefined;
    await Bun.sleep(0);
    const premature = pause.mock.calls.length;
    release.resolve();
    await closing;
    expect(premature).toBe(0);
    expect(install).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalledTimes(1);
  } finally {
    release.resolve();
    await runtime?.close();
    await f.close();
  }
}, 15000);

test("MCP cancels inspection on a rejected install and does not expose the ticket", async () => {
  const f = await fixture();
  try {
    registry(f);
    const use = await agent(f, "site:plugins");
    const cancel = spyOn(f.app.packages, "cancel");
    const install = spyOn(f.app.packages, "install").mockRejectedValueOnce(
      new Conflict(),
    );
    const failed = await use("install_extension", plugin);
    expect(failed.isError).toBe(true);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(failed)).not.toContain(cancel.mock.calls[0]![0]);
    cancel.mockRestore();
    install.mockRestore();
    expect(
      (await use("install_extension", plugin)).structuredContent?.status,
    ).toBe("loaded");
  } finally {
    await f.close();
  }
});

test("MCP only advertises available extension inputs and branches", async () => {
  const f = await fixture();
  try {
    async function schema(scopes: string[], name: string) {
      const { token } = await issue(f, scopes);
      const { tools } = await rpc(f, token, "tools/list");
      return tools.find((t: { name: string }) => t.name === name)?.inputSchema;
    }
    const { token } = await issue(f, ["site:plugins", "site:themes"]);
    const { tools } = await rpc(f, token, "tools/list");
    const listing = tools.find(
      (t: { name: string }) => t.name === "list_extensions",
    );
    expect(
      listing.outputSchema.properties.items.items.properties,
    ).toMatchObject({
      status: { type: "string" },
      active: { type: "boolean" },
      references: {
        type: "array",
        items: {
          properties: { key: { type: "string" }, ownerId: { type: "string" } },
        },
      },
      nextReferenceOffset: { anyOf: [{ type: "integer" }, { type: "null" }] },
      configSchema: { type: "object" },
      settings: { type: "object" },
      preview: {
        properties: { baseUrl: { type: "string" }, pages: { type: "object" } },
      },
    });
    expect(await schema(["files:read"], "list_extensions")).toBeUndefined();
    const configuration = await schema(
      ["site:configuration"],
      "list_extensions",
    );
    expect(configuration.properties).toMatchObject({
      source: { const: "installed" },
      kind: { const: "plugin" },
      detail: { const: "references" },
    });
    expect(configuration.properties.refresh).toBeUndefined();
    const themes = await schema(["site:themes"], "list_extensions");
    expect(themes.properties.detail.enum).toEqual(["settings", "preview"]);
    expect(themes.anyOf[1].properties.kind.const).toBe("theme");
    expect(
      (await schema(["site:themes"], "install_extension")).properties.kind
        .const,
    ).toBe("theme");
    expect(
      (await schema(["site:plugins"], "uninstall_extension")).properties.kind
        .const,
    ).toBe("plugin");
    expect(
      (await schema(["site:plugins", "site:themes"], "install_extension"))
        .properties.kind.enum,
    ).toEqual(["plugin", "theme"]);
  } finally {
    await f.close();
  }
});

test("MCP recovers committed installs, carries a chosen heading and switches the actual default version", async () => {
  const f = await fixture();
  try {
    registry(f);
    const use = await agent(f, "site:themes");
    const { id, version } = theme;
    await use("install_extension", theme);
    await use("configure_theme", {
      id,
      version,
      changes: { heading: "Photography", count: 2 },
    });
    await use("set_theme_state", { id, version, state: "active" });
    const next = { ...theme, version: "1.10.0" };
    const hits = registry(f, next.version);
    const install = f.app.themes.install.bind(f.app.themes);
    const interrupted = spyOn(f.app.themes, "install").mockImplementationOnce(
      async (...args) => {
        await install(...args);
        throw new Conflict();
      },
    );
    const recovered = await use("install_extension", next);
    interrupted.mockRestore();
    expect(hits).toHaveLength(2);
    expect(recovered.structuredContent).toMatchObject({
      id,
      version: next.version,
      status: "loaded",
      active: false,
    });
    async function settings(input: typeof theme) {
      return (await use("list_extensions", { ...input, detail: "settings" }))
        .structuredContent?.items[0];
    }
    const old = await settings(theme);
    expect(old.active).toBe(true);
    await use("configure_theme", {
      id,
      version: next.version,
      changes: { heading: old.settings.heading },
    });
    const changed = await use("set_theme_state", {
      id,
      version: next.version,
      state: "active",
    });
    expect(changed.structuredContent).toMatchObject({
      active: true,
      version: next.version,
    });
    expect((await settings(next)).settings).toMatchObject({
      heading: "Photography",
      count: 1,
    });
    expect((await settings(theme)).active).toBe(false);
  } finally {
    await f.close();
  }
});
