import { test, expect } from "bun:test";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  resolveLocalizedValue,
} from "@picloom/package-rules";
import {
  validateThemeConfig,
  validateThemeManifest,
} from "@picloom/package-rules/validate";
import { fixture } from "./helpers";
import { themePackage } from "./theme-fixtures";
import { zip } from "./package-fixtures";
import { handler } from "../src/http/app";

test("theme configuration, enabled URLs, default theme, concurrency and recovery", async () => {
  const f = await fixture();
  try {
    const manager = f.app.themes;
    expect(manager.active().manifest.id).toBe("builtin.default");
    const stage = await manager.inspect(themePackage());
    await expect(manager.install(stage.ticket, false)).rejects.toThrow();
    await manager.install(stage.ticket, true);
    expect(manager.active().manifest.id).toBe("builtin.default");
    expect(() => manager.resolve("example.theme@1.0.0")).toThrow();
    await manager.configure("example.theme", "1.0.0", {
      heading: "Published",
      count: 2,
    });
    await manager.activate({ id: "example.theme", version: "1.0.0" });
    await manager.configure("example.theme", "1.0.0", {
      heading: "Updated",
      count: 3,
    });
    expect(manager.active().config.heading).toBe("Updated");
    expect(manager.resolve("example.theme@1.0.0").config.heading).toBe(
      "Updated",
    );
    expect(manager.preview("example.theme", "1.0.0").config.heading).toBe(
      "Updated",
    );
    await expect(
      manager.setEnabled("example.theme", "1.0.0", false),
    ).rejects.toThrow();
    await expect(manager.uninstall("example.theme", "1.0.0")).rejects.toThrow();
    await expect(manager.inspect(themePackage())).rejects.toThrow();
    await expect(
      manager.configure("example.theme", "1.0.0", { count: 0 }),
    ).rejects.toThrow();
    await expect(
      manager.configure("example.theme", "1.0.0", { unexpected: true }),
    ).rejects.toThrow();
    const second = await manager.inspect(themePackage("2.0.0"));
    await manager.install(second.ticket, true);
    const operations = await Promise.allSettled([
      manager.activate({ id: "example.theme", version: "2.0.0" }),
      manager.uninstall("example.theme", "2.0.0"),
    ]);
    expect(operations.map((v) => v.status)).toEqual(["fulfilled", "rejected"]);
    await f.restart();
    expect(f.app.themes.active().manifest.version).toBe("2.0.0");
    // example.theme@1.0.0 remains enabled and publicly resolvable alongside 2.0.0
    expect(f.app.themes.resolve("example.theme@1.0.0").config.heading).toBe(
      "Updated",
    );
    await expect(
      f.app.themes.uninstall("example.theme", "1.0.0"),
    ).rejects.toThrow();
    await f.app.themes.setEnabled("example.theme", "1.0.0", false);
    expect(() => f.app.themes.resolve("example.theme@1.0.0")).toThrow();
    await f.app.themes.activate({ id: "builtin.default", version: "1.0.0" });
    await f.app.themes.uninstall("example.theme", "1.0.0");
    expect(
      f.app.themes.list().map((t) => `${t.manifest.id}@${t.manifest.version}`),
    ).toEqual(["builtin.default@1.0.0", "example.theme@2.0.0"]);
    await expect(
      f.app.themes.uninstall("builtin.default", "1.0.0"),
    ).rejects.toThrow();
    await f.restart();
    expect(f.app.themes.active().manifest.id).toBe("builtin.default");
  } finally {
    await f.close();
  }
});

test("theme packages reject traversal, missing entry, symlinks and unknown API", async () => {
  const f = await fixture();
  try {
    for (const bytes of [
      zip({ "../escape": "x" }),
      zip({ "entry.js": "x" }),
      zip({ "entry.js": "x" }, { mode: 0xa1ff }),
      zip({
        "theme.json": JSON.stringify({
          id: "example.bad",
          version: "1.0.0",
          messages: { "en-US": { "package.name": "x" } },
          apiVersion: 2,
          defaultLocale: "en-US",
          pages: { home: { entry: "missing.js" } },
        }),
      }),
    ])
      await expect(f.app.themes.inspect(bytes)).rejects.toThrow();
  } finally {
    await f.close();
  }
});

test("theme inspection rejects resources that the file server cannot serve", async () => {
  const f = await fixture();
  try {
    for (const path of ["entry#1.js", "entry\x7f.js"]) {
      const manifest = {
        id: "example.paths",
        version: "1.0.0",
        apiVersion: 1,
        defaultLocale: "en-US",
        messages: { "en-US": { "package.name": "Paths" } },
        pages: { home: { entry: path } },
      };
      await expect(
        f.app.themes.inspect(
          zip({
            "theme.json": JSON.stringify(manifest),
            [path]: "export default { mount() { return { dispose(){} }; } }",
          }),
        ),
      ).rejects.toThrow();
      manifest.pages.home.entry = "entry.js";
      await expect(
        f.app.themes.inspect(
          zip({
            "theme.json": JSON.stringify(manifest),
            "entry.js": "export default { mount() { return { dispose(){} }; } }",
            [path]: "unused",
          }),
        ),
      ).rejects.toThrow();
    }
  } finally {
    await f.close();
  }
});

test("theme HTTP enforces owner, CSRF and preview permissions; resources never serve HTML fallbacks", async () => {
  const f = await fixture();
  try {
    const handle = handler(f.app);
    const request = (
      path: string,
      method = "GET",
      body?: BodyInit,
      auth = true,
      csrf = true,
    ) =>
      handle(
        new Request("http://localhost" + path, {
          method,
          headers: {
            ...(auth ? { cookie: f.cookie } : {}),
            ...(csrf ? { "x-csrf-token": f.csrf } : {}),
          },
          body,
        }),
      );
    expect((await request("/api/theme", "GET", undefined, false)).status).toBe(
      200,
    );
    expect((await request("/api/themes", "GET", undefined, false)).status).toBe(
      401,
    );
    const makeForm = () => {
      const form = new FormData();
      form.set("file", new File([new Uint8Array(themePackage())], "theme.zip"));
      return form;
    };
    expect(
      (
        await request(
          "/api/themes/inspect",
          "POST",
          makeForm(),
          true,
          false,
        )
      ).status,
    ).toBe(403);
    const stage = await (
      await request("/api/themes/inspect", "POST", makeForm())
    ).json();
    expect(
      (
        await f.request("/api/themes/install", "POST", {
          ticket: stage.ticket,
          confirmTrusted: true,
        })
      ).status,
    ).toBe(201);
    const path = "/api/themes/example.theme/versions/1.0.0/preview";
    expect((await request(path, "GET", undefined, false)).status).toBe(401);
    expect((await request(path)).status).toBe(200);
    const resource = await request(
      "/assets/themes/example.theme/1.0.0/entry.js",
      "GET",
      undefined,
      false,
    );
    expect(resource.headers.get("content-type")).toContain("javascript");
    expect(resource.headers.get("x-content-type-options")).toBe("nosniff");
    expect(
      (await request("/assets/themes/example.theme/1.0.0/missing.js")).status,
    ).toBe(404);
    const user = await (
      await f.request("/api/users", "POST", {
        username: "theme-admin",
        password: "test-password-123",
        role: "admin",
        profileIds: [],
      })
    ).json();
    expect(user.id).toBeDefined();
    const logged = await handle(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          username: "theme-admin",
          password: "test-password-123",
        }),
      }),
    );
    const cookie = logged.headers.get("set-cookie")!.split(";")[0]!;
    expect(
      (
        await handle(
          new Request("http://localhost/api/themes", { headers: { cookie } }),
        )
      ).status,
    ).toBe(403);
  } finally {
    await f.close();
  }
});

test("theme localized values decouple from site locale changes and resolve fallbacks cleanly", async () => {
  const f = await fixture();
  try {
    const base = {
      id: "language.theme",
      defaultLocale: "en-US",
      messages: { "en-US": { "package.name": "Languages", hello: "Hello" } },
      version: "1.0.0",
      apiVersion: 1,
      pages: { home: { entry: "entry.js" } },
      configSchema: {
        type: "object" as const,
        properties: {
          title: {
            type: "string" as const,
            "x-localized": true,
            default: { "en-US": "Default" },
          },
        },
      },
    };
    for (const extra of [
      { defaultLocale: undefined },
      { nameKey: undefined },
      { nameKey: "missing" },
      { descriptionKey: "missing" },
      { messages: { "zh-CN": { hello: "你好" } } },
      { messages: { "en-US": { hello: " " } } },
      { messages: { "en-US": {}, "zh-CN": { toString: "Text" } } },
      { defaultLocale: "zh-CN" },
      ...[
        { labelKey: "missing" },
        { widget: "unknown" },
        { advanced: "yes" },
        { enumKeys: ["package.name"] },
      ].map((ui) => ({
        configSchema: {
          type: "object",
          properties: { text: { type: "string", "x-ui": ui } },
        },
      })),
    ])
      expect(() => validateThemeManifest({ ...base, ...extra })).toThrow();

    const m = validateThemeManifest({
      ...base,
      messages: { ...base.messages, "zh-CN": { "package.name": "语言主题" } },
    });
    expect(m.messages["zh-CN"]?.["package.name"]).toBe("语言主题");
    expect(
      validateThemeConfig(m.configSchema, { title: { "en-US": "" } }),
    ).toEqual({ ok: true, value: { title: { "en-US": "" } } });

    const stage = await f.app.themes.inspect(
      zip({
        "theme.json": JSON.stringify(base),
        "entry.js": "export default { mount(){ return { dispose(){} }; } }",
      }),
    );
    await f.app.themes.install(stage.ticket, true);
    await f.app.themes.configure(base.id, base.version, {
      title: { "en-US": "Hello World" },
    });
    // Changing site defaultLocale never invalidates or blocks activating a theme.
    await f.app.delivery.save({
      ...f.app.delivery.get(),
      defaultLocale: "zh-CN",
    });
    await f.app.themes.activate({ id: base.id, version: base.version });
    expect(f.app.themes.active().manifest.id).toBe(base.id);
    expect(
      resolveLocalizedValue(
        f.app.themes.active().config.title,
        "zh-CN",
        ["zh-CN", base.defaultLocale],
      ),
    ).toBe("Hello World");
    await f.restart();
    expect(f.app.themes.active().manifest.id).toBe(base.id);
    expect(f.app.delivery.get().defaultLocale).toBe("zh-CN");
  } finally {
    await f.close();
  }
});

test("theme installation persists defaults once; reads and activation never refill cleared values", async () => {
  const f = await fixture();
  try {
    const manager = f.app.themes;
    const stage = await manager.inspect(themePackage());
    await manager.install(stage.ticket, true);
    const saved = await Bun.file(join(f.root, "site-settings.json")).json();
    expect(saved.themes.configs["example.theme@1.0.0"]).toEqual({
      heading: "Original",
      count: 1,
      welcome: { "en-US": "Welcome", "zh-CN": "欢迎" },
    });
    await manager.configure("example.theme", "1.0.0", {
      heading: "",
      welcome: {},
    });
    await f.restart();
    expect(f.app.themes.preview("example.theme", "1.0.0").config).toEqual({
      heading: "",
      welcome: {},
    });
    await f.app.themes.activate({ id: "example.theme", version: "1.0.0" });
    expect(f.app.themes.active().config).toEqual({ heading: "", welcome: {} });
  } finally {
    await f.close();
  }
});

test("configuration validation does not initialize defaults implicitly or accept missing required groups", () => {
  const schema = {
    type: "object" as const,
    properties: {
      text: { type: "string" as const, default: "Initial" },
      group: {
        type: "object" as const,
        properties: { label: { type: "string" as const, default: "Nested" } },
      },
    },
  };
  expect(validateThemeConfig(schema, {})).toEqual({ ok: true, value: {} });
  expect(validateThemeConfig(schema, {}, { initialize: true })).toEqual({
    ok: true,
    value: {
      text: "Initial",
      group: { label: "Nested" },
    },
  });
  expect(validateThemeConfig({ ...schema, required: ["group"] }, {}).ok).toBe(
    false,
  );
  expect(
    validateThemeConfig(schema, { text: "", group: { label: "" } }),
  ).toEqual({
    ok: true,
    value: { text: "", group: { label: "" } },
  });
});

test("failed theme default persistence rolls back installation and permits retry", async () => {
  const f = await fixture();
  const { rename, mkdir, rm } = await import("node:fs/promises");
  const path = join(f.root, "site-settings.json");
  try {
    const staged = await f.app.themes.inspect(themePackage());
    await rename(path, path + ".saved");
    await mkdir(path);
    await expect(f.app.themes.install(staged.ticket, true)).rejects.toThrow();
    expect(
      f.app.themes.list().filter((t) => t.source === "external"),
    ).toHaveLength(0);
    await rm(path, { recursive: true });
    await rename(path + ".saved", path);
    await f.app.themes.install(staged.ticket, true);
    expect(f.app.themes.preview("example.theme", "1.0.0").config.heading).toBe(
      "Original",
    );
  } finally {
    await f.close();
  }
});

test("invalid existing settings are rejected rather than treated as a fresh installation", async () => {
  const { SiteSettings } = await import("../src/infra/site-settings");
  const { mkdtemp, rm, readFile } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const root = await mkdtemp(join(tmpdir(), "theme-settings-validation-"));
  try {
    for (const contents of [
      "null",
      "false",
      JSON.stringify({
        format: 1,
        themes: { drafts: {}, active: null },
      }),
    ]) {
      await writeFile(join(root, "site-settings.json"), contents);
      await expect(new SiteSettings(root).load()).rejects.toThrow(
        "Invalid site settings",
      );
      expect(await readFile(join(root, "site-settings.json"), "utf8")).toBe(
        contents,
      );
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("theme with unpopulated required fields installs cleanly and validates single-pass before preview or apply", async () => {
  const f = await fixture();
  try {
    const manifest = {
      id: "required.theme",
      defaultLocale: "en-US",
      messages: { "en-US": { "package.name": "Required" }, "zh-CN": {} },
      version: "1.0.0",
      apiVersion: 1,
      pages: { home: { entry: "entry.js" } },
      configSchema: {
        type: "object",
        required: ["title", "group", "localized"],
        properties: {
          title: { type: "string", minLength: 2, maxLength: 10 },
          optional: { type: "string", default: "Initial" },
          localized: { type: "string", "x-localized": true, minLength: 1 },
          group: {
            type: "object",
            required: ["count"],
            properties: { count: { type: "integer", minimum: 1 } },
          },
        },
      },
    };
    const staged = await f.app.themes.inspect(
      zip({
        "theme.json": JSON.stringify(manifest),
        "entry.js": "export default { mount(){ return { dispose(){} }; } }",
      }),
    );
    await f.app.themes.install(staged.ticket, true);
    const installed = f.app.themes
      .list()
      .find((t) => t.manifest.id === manifest.id)!;
    expect(installed.config.optional).toBe("Initial");
    expect(() => f.app.themes.preview(manifest.id, "1.0.0")).toThrow();

    const url = "/api/themes/required.theme/versions/1.0.0";
    expect(
      (await f.request(url + "/config", "PUT", { config: {} })).status,
    ).toBe(400);
    expect((await f.request(url + "/preview")).status).toBe(400);
    expect(
      (await f.request(url + "/enabled", "PUT", { enabled: true })).status,
    ).toBe(400);
    expect(
      (
        await f.request("/api/theme", "PUT", {
          id: manifest.id,
          version: "1.0.0",
        })
      ).status,
    ).toBe(400);
    expect(f.app.themes.active().manifest.id).toBe("builtin.default");

    for (const title of ["", "x", "too long a title", 7])
      await expect(
        f.app.themes.configure(manifest.id, "1.0.0", { title }),
      ).rejects.toThrow();

    // Single-pass localized validation: any non-empty BCP-47 dictionary satisfies required x-localized!
    await f.app.themes.configure(manifest.id, "1.0.0", {
      title: "OK",
      group: { count: 1 },
      localized: { "en-US": "Hello" },
      optional: "",
    });
    expect(f.app.themes.preview(manifest.id, "1.0.0").config.optional).toBe("");
    await f.app.themes.activate({ id: manifest.id, version: "1.0.0" });
    expect(f.app.themes.active().config.optional).toBe("");

    await f.app.themes.configure(manifest.id, "1.0.0", {
      title: "Changed",
      group: { count: 2 },
      localized: { "en-US": "Hello", "zh-CN": "你好" },
      optional: "",
    });
    expect(f.app.themes.active().config.title).toBe("Changed");
    await f.restart();
    expect(
      f.app.themes.list().find((t) => t.manifest.id === manifest.id)!.config
        .title,
    ).toBe("Changed");
    expect(f.app.themes.active().config.title).toBe("Changed");
  } finally {
    await f.close();
  }
});

test("legacy object active theme in site-settings.json upgrades seamlessly", async () => {
  const { SiteSettings } = await import("../src/infra/site-settings");
  const { mkdtemp, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const root = await mkdtemp(join(tmpdir(), "theme-legacy-settings-"));
  try {
    await writeFile(
      join(root, "site-settings.json"),
      JSON.stringify({
        format: 1,
        delivery: { publicOrigin: "" },
        themes: {
          configs: { "example.theme@1.0.0": { heading: "Draft" } },
          active: {
            id: "example.theme",
            version: "1.0.0",
            config: { heading: "Live" },
          },
        },
      }),
    );
    const store = new SiteSettings(root);
    await store.load();
    expect(store.get().themes).toEqual({
      configs: { "example.theme@1.0.0": { heading: "Live" } },
      active: "example.theme@1.0.0",
      enabled: ["example.theme@1.0.0"],
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
