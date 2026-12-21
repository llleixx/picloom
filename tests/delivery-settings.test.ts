import { settings } from "../src/config";
import { defaultLocalization } from "../shared/locales";
import { runtimeDefaults } from "../shared/runtime-settings";
import { test, expect } from "bun:test";
import { fixture } from "./helpers";
import { handler } from "../src/http/app";
import { resolveRequestOrigin } from "../src/http/origin";
import { rename, mkdir, rm } from "node:fs/promises";
import { join } from "node:path";

test("delivery settings require admin/CSRF, validate, apply live and survive restart", async () => {
  const f = await fixture();
  try {
    const handle = handler(f.app);
    expect(
      (await handle(new Request("http://localhost/api/settings"))).status,
    ).toBe(401);
    const token = await (
      await f.request("/api/tokens", "POST", { name: "upload" })
    ).json();
    expect(
      (await f.request("/api/settings", "GET", undefined, token.token)).status,
    ).toBe(403);
    expect(
      (await f.request("/api/settings", "PUT", {}, token.token)).status,
    ).toBe(403);
    const value = {
      ...runtimeDefaults,
      ...defaultLocalization(),
      guestMaxUploadBytes: null,
      guestDailyUploadLimit: null,
      cacheBytes: 1048576,
      cacheTtlMs: 60000,
      publicOrigin: "http://localhost",
      trustedProxies: [],
      imageOrigin: "https://images.example.com/",
      blockedImageUrl: "https://cdn.example.com/blocked.png",
      imageCacheMaxAge: 600,
      hotlinkEnabled: true,
      hotlinkAllowedHosts: ["EXAMPLE.COM", "*.example.com", "example.com"],
      hotlinkAllowEmpty: false,
    };
    expect(
      (
        await handle(
          new Request("http://localhost/api/settings", {
            method: "PUT",
            headers: { cookie: f.cookie },
            body: JSON.stringify(value),
          }),
        )
      ).status,
    ).toBe(403);
    for (const changes of [
      { cacheBytes: 0 },
      { cacheTtlMs: -1 },
      { publicOrigin: "https://user:pass@example.com" },
      { publicOrigin: "https://example.com/path" },
      { imageOrigin: "https://example.com/path" },
      { imageOrigin: "https://user:secret@example.com" },
      { blockedImageUrl: "/assets/picloom.svg" },
      { blockedImageUrl: "https://user:secret@example.com/image.png" },
      { blockedImageUrl: "data:image/png;base64,AA" },
      { hotlinkEnabled: "true" },
      { hotlinkAllowedHosts: ["https://example.com"] },
      { hotlinkAllowedHosts: ["-bad.com"] },
      { encryptionKey: "no" },
      { imageCacheMaxAge: -1 },
      { imageCacheMaxAge: 1.5 },
      { imageCacheMaxAge: "600" },
    ]) {
      const response = await f.request("/api/settings", "PUT", {
        ...value,
        ...changes,
      });
      expect(response.status).toBe(400);
      expect((await response.json()).error.fields.length).toBeGreaterThan(0);
    }
    const saved = await f.request("/api/settings", "PUT", value);
    expect(saved.status).toBe(200);
    const normalized = await saved.json();
    expect(normalized.imageOrigin).toBe("https://images.example.com");
    expect(normalized.hotlinkAllowedHosts).toEqual([
      "example.com",
      "*.example.com",
    ]);
    const uploaded = await (await f.upload()).json();
    expect(uploaded.url).toStartWith(normalized.imageOrigin);
    const path = new URL(uploaded.url).pathname;
    expect((await f.request(path)).status).toBe(403);
    const allowed = await handle(
      new Request("http://localhost" + path, {
        headers: { referer: "https://example.com/article" },
      }),
    );
    expect(allowed.status).toBe(200);
    expect(allowed.headers.get("cache-control")).toBe(
      "public, max-age=600, must-revalidate",
    );
    expect(allowed.headers.get("vary")).toBeNull();
    await allowed.arrayBuffer();
    await f.restart();
    expect(await (await f.request("/api/settings")).json()).toEqual(normalized);
    expect((await f.request(path)).status).toBe(403);
    await f.app.db.transaction(async (r) => {
      const file = (await r.file(uploaded.id))!;
      await r.saveFile({ ...file, status: "blocked" }, "ready");
    });
    expect((await f.request(path)).status).toBe(403);
    for (const method of ["GET", "HEAD"]) {
      const redirect = await handler(f.app)(
        new Request("http://localhost" + path + "?w=8", {
          method,
          headers: { referer: "https://example.com/article" },
        }),
      );
      expect(redirect.status).toBe(302);
      expect(redirect.headers.get("location")).toBe(value.blockedImageUrl);
      expect(redirect.headers.get("cache-control")).toBe("no-store");
      expect(redirect.body).toBeNull();
    }
    expect(
      (
        await f.request("/api/settings", "PUT", {
          ...normalized,
          hotlinkEnabled: false,
          blockedImageUrl: uploaded.url,
        })
      ).status,
    ).toBe(200);
    const selfBlocked = await f.request(path);
    expect(selfBlocked.status).toBe(200);
    expect(selfBlocked.headers.get("content-type")).toBe("image/webp");
    await selfBlocked.arrayBuffer();
    const reset = {
      ...normalized,
      imageOrigin: null,
      hotlinkEnabled: false,
      blockedImageUrl: "",
    };
    expect((await f.request("/api/settings", "PUT", reset)).status).toBe(200);
    expect(f.app.config.imageOrigin).toBe(f.app.config.origin);
    expect(f.app.config.imageCacheMaxAge).toBe(600);
    const image = await f.request(path);
    expect(image.status).toBe(200);
    expect(image.headers.get("content-type")).toBe("image/webp");
    await image.arrayBuffer();
    await f.restart();
    expect(f.app.config.imageOrigin).toBe(f.app.config.origin);
    expect(f.app.config.imageCacheMaxAge).toBe(600);
  } finally {
    await f.close();
  }
});

test("a failed settings write leaves the active and saved configuration intact", async () => {
  const f = await fixture();
  const file = join(f.root, "site-settings.json");
  try {
    const current = await (await f.request("/api/settings")).json();
    await f.request("/api/settings", "PUT", current);
    await rename(file, file + ".backup");
    await mkdir(file);
    expect(
      (
        await f.request("/api/settings", "PUT", {
          ...current,
          hotlinkEnabled: true,
        })
      ).status,
    ).toBe(500);
    expect(await (await f.request("/api/settings")).json()).toEqual(current);
    await rm(file, { recursive: true });
    await rename(file + ".backup", file);
    await f.restart();
    expect(await (await f.request("/api/settings")).json()).toEqual(current);
  } finally {
    await f.close();
  }
});

test("site origin updates API checks, cookies and fallback image URLs, including restart", async () => {
  const f = await fixture();
  try {
    const current = await (await f.request("/api/settings")).json();
    const updated = {
      ...current,
      publicOrigin: "https://site.example.com/",
      imageOrigin: null,
    };
    expect((await f.request("/api/settings", "PUT", updated)).status).toBe(200);
    const check = async () => {
      expect(f.app.config.origin).toBe("https://site.example.com");
      expect(f.app.config.imageOrigin).toBe("https://site.example.com");
      expect(f.app.auth.cookie("test")).toContain("; Secure");
      const handle = handler(f.app);
      for (const [origin, status] of [
        ["http://localhost", 403],
        ["https://site.example.com", 200],
      ] as const) {
        const response = await handle(
          new Request("https://site.example.com/api/settings", {
            headers: { origin, cookie: f.cookie },
          }),
        );
        expect(response.status).toBe(status);
      }
    };
    await check();
    await f.restart();
    await check();
    const uploaded = await (await f.upload()).json();
    expect(uploaded.url).toStartWith("https://site.example.com/i/");
    await f.request("/api/settings", "PUT", {
      ...updated,
      publicOrigin: "http://localhost",
      imageOrigin: "https://images.example.com",
    });
    expect(f.app.config.imageOrigin).toBe("https://images.example.com");
    expect(f.app.auth.cookie("test")).not.toContain("; Secure");
  } finally {
    await f.close();
  }
});

test("site branding persists with settings and is public, normalized and validated", async () => {
  const f = await fixture();
  try {
    const current = await (await f.request("/api/settings")).json();
    expect(current.content["en-US"]?.name).toBe("Picloom");
    const branding = {
      content: {
        "en-US": { name: "  My Gallery  ", description: "  Private images  " },
      },
      siteLogoUrl: "https://assets.example/logo.svg",
      siteFaviconUrl: "https://assets.example/favicon.ico",
    };
    for (const changes of [
      { content: { "en-US": { name: "a".repeat(101) } } },
      { content: { "en-US": { description: 123 } } },
      { siteLogoUrl: "javascript:alert(1)" },
      { siteFaviconUrl: "data:image/png;base64,AA" },
      { siteLogoUrl: "https://user:secret@example.com/logo.png" },
    ]) {
      expect(
        (await f.request("/api/settings", "PUT", { ...current, ...changes }))
          .status,
      ).toBe(400);
    }
    const saved = await (
      await f.request("/api/settings", "PUT", { ...current, ...branding })
    ).json();
    expect(saved.content["en-US"].name).toBe("My Gallery");
    expect(saved.content["en-US"].description).toBe("Private images");
    await f.restart();
    expect(await (await f.request("/api/settings")).json()).toEqual(saved);
    const publicSettings = await (
      await handler(f.app)(new Request("http://localhost/api/client-settings"))
    ).json();
    for (const key of Object.keys(branding))
      expect(publicSettings[key]).toEqual(saved[key]);
    const staleCookie = await handler(f.app)(
      new Request("http://localhost/api/client-settings", {
        headers: { cookie: "session=expired" },
      }),
    );
    expect(staleCookie.status).toBe(200);
    expect((await staleCookie.json()).content["en-US"].name).toBe("My Gallery");
    expect(publicSettings.publicOrigin).toBeUndefined();
    expect(publicSettings.hotlinkAllowedHosts).toBeUndefined();
    expect(publicSettings.trustedProxies).toBeUndefined();
    const reset = await (
      await f.request("/api/settings", "PUT", {
        ...saved,
        content: { "en-US": { name: "  ", description: "" } },
        siteLogoUrl: "",
        siteFaviconUrl: "",
      })
    ).json();
    expect(reset.content).toEqual({});
    expect(reset.siteLogoUrl).toBe("");
    expect(reset.cacheBytes).toBe(current.cacheBytes);
  } finally {
    await f.close();
  }
});

test("blank site origin uses each request without persisting it", async () => {
  const f = await fixture();
  try {
    const saved = await f.request("/api/settings", "PUT", {
      ...f.app.delivery.get(),
      publicOrigin: "",
      imageOrigin: null,
    });
    expect(saved.status).toBe(200);
    expect(f.app.config.origin).toBe("");
    const handle = handler(f.app);
    const login = await handle(
      new Request("https://photos.example/api/auth/login", {
        method: "POST",
        headers: {
          origin: "https://other.example",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          username: "admin",
          password: "test-password-123",
        }),
      }),
    );
    expect(login.status).toBe(200);
    expect(login.headers.get("set-cookie")).toContain("; Secure");
    expect(
      (
        await handle(
          new Request("https://photos.example/api/auth/session", {
            headers: { origin: "https://other.example" },
          }),
        )
      ).status,
    ).toBe(401);
    const deniedWrite = await handle(
      new Request("https://photos.example/api/settings", {
        method: "PUT",
        headers: { origin: "https://other.example", cookie: f.cookie },
        body: JSON.stringify(f.app.delivery.get()),
      }),
    );
    expect(deniedWrite.status).toBe(403);
    expect((await deniedWrite.json()).error.code).toBe("CSRF");
    const uploaded = await f.upload();
    expect(uploaded.status).toBe(201);
    const file = await uploaded.json();
    expect(file.url).toStartWith("http://localhost/");
    const detail = await handle(
      new Request("https://photos.example/api/files/" + file.id, {
        headers: { cookie: f.cookie },
      }),
    );
    expect(detail.status).toBe(200);
    expect((await detail.json()).url).toStartWith("https://photos.example/");
    expect(f.app.delivery.get().publicOrigin).toBe("");
    await f.restart();
    expect(f.app.config.origin).toBe("");
  } finally {
    await f.close();
  }
});

test("empty origins are accepted at startup", () => {
  const config = settings({
    origin: "",
    imageOrigin: "",
    encryptionKey: "ab".repeat(32),
  });
  expect(config.origin).toBe("");
  expect(config.imageOrigin).toBe("");
  expect(config.secureCookie).toBe(false);
});

test("site languages validate enabled/default locales and retain disabled translations", async () => {
  const f = await fixture();
  try {
    const current = await (await f.request("/api/settings")).json();
    for (const changes of [
      { enabledLocales: [] },
      { enabledLocales: ["zh-CN", "zh-CN"] },
      { enabledLocales: ["fr-FR"] },
      { enabledLocales: ["zh-CN"], defaultLocale: "en-US" },
      { content: { fr_FR: { name: "Name" } } },
      { content: { "en-US": { unknown: "value" } } },
    ])
      expect(
        (await f.request("/api/settings", "PUT", { ...current, ...changes }))
          .status,
      ).toBe(400);
    const saved = await (
      await f.request("/api/settings", "PUT", {
        ...current,
        enabledLocales: ["zh-CN"],
        defaultLocale: "zh-CN",
        content: {
          "zh-CN": { name: " 中文 " },
          zh: { description: " 通用中文 " },
          "en-US": { description: " English " },
        },
      })
    ).json();
    expect(saved.content).toEqual({
      "zh-CN": { name: "中文" },
      zh: { description: "通用中文" },
      "en-US": { description: "English" },
    });
    await f.restart();
    expect((await (await f.request("/api/settings")).json()).content).toEqual(
      saved.content,
    );
  } finally {
    await f.close();
  }
});

test("initial branding is persisted once and explicit empty values survive restart", async () => {
  const f = await fixture();
  try {
    const initial = f.app.delivery.get();
    expect(initial.content).toEqual({
      "zh-CN": { name: "Picloom", description: "记录此刻，分享所见。" },
      "en-US": {
        name: "Picloom",
        description: "Capture the moment. Share what you see.",
      },
    });
    expect(initial.siteLogoUrl).toBe("/assets/picloom.svg");
    expect(initial.siteFaviconUrl).toBe("/assets/picloom.svg");
    const saved = await Bun.file(join(f.root, "site-settings.json")).json();
    expect(saved.delivery.content).toEqual(initial.content);
    await f.app.delivery.save({
      ...initial,
      content: {},
      siteLogoUrl: "",
      siteFaviconUrl: "",
    });
    await f.restart();
    expect(f.app.delivery.get().content).toEqual({});
    expect(f.app.delivery.get().siteLogoUrl).toBe("");
    expect(f.app.delivery.get().siteFaviconUrl).toBe("");
  } finally {
    await f.close();
  }
});

test("blank origins honor forwarded protocol, host and custom port across links, cookies and hotlink checks", async () => {
  expect(
    resolveRequestOrigin(
      new Request("http://image.example.com:7700/api/files", {
        headers: { "x-forwarded-proto": "https" },
      }),
    ),
  ).toBe("https://image.example.com:7700");
  expect(
    resolveRequestOrigin(
      new Request("http://127.0.0.1:7425/api/files", {
        headers: {
          "x-forwarded-proto": "https, http",
          "x-forwarded-host": "alt.example.com:8443, proxy.local",
          "x-forwarded-port": "9000",
        },
      }),
    ),
  ).toBe("https://alt.example.com:8443");
  expect(
    resolveRequestOrigin(
      new Request("http://image.example.com/api/files", {
        headers: {
          "x-forwarded-proto": "https",
          "x-forwarded-port": "7700",
        },
      }),
    ),
  ).toBe("https://image.example.com:7700");
  expect(
    resolveRequestOrigin(
      new Request("http://[::1]/api/files", {
        headers: {
          "x-forwarded-proto": "https",
          "x-forwarded-port": "443",
        },
      }),
    ),
  ).toBe("https://[::1]");
  for (const headers of [
    { "x-forwarded-host": "evil.example.com/path" },
    { "x-forwarded-host": "user@evil.example.com" },
    { "x-forwarded-proto": "ftp" },
    { "x-forwarded-port": "99999" },
  ] as Array<Record<string, string>>) {
    expect(
      resolveRequestOrigin(
        new Request("http://local.example.com:7425/api/files", { headers }),
      ),
    ).toBe("http://local.example.com:7425");
  }

  const f = await fixture();
  try {
    const current = await (await f.request("/api/settings")).json();
    await f.request("/api/settings", "PUT", {
      ...current,
      publicOrigin: "",
      imageOrigin: null,
      hotlinkEnabled: true,
      hotlinkAllowEmpty: false,
      hotlinkAllowedHosts: [],
    });
    const token = (
      await (await f.request("/api/tokens", "POST", { name: "proxy" })).json()
    ).token as string;
    const handle = handler(f.app);

    const loginRes = await handle(
      new Request("http://image.example.com:7700/api/auth/login", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-proto": "https",
        },
        body: JSON.stringify({
          username: "admin",
          password: "test-password-123",
        }),
      }),
    );
    expect(loginRes.status).toBe(200);
    const setCookie = loginRes.headers.get("set-cookie")!;
    expect(setCookie).toContain("; Secure");
    const sessionCookie = setCookie.split(";")[0]!;

    const form = new FormData();
    form.set("profileId", f.profileId);
    form.set("file", new File([new Uint8Array(f.png)], "proxy.png"));
    const uploadRes = await handle(
      new Request("http://image.example.com:7700/api/files", {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "x-forwarded-proto": "https",
        },
        body: form,
      }),
    );
    expect(uploadRes.status).toBe(201);
    const uploaded = await uploadRes.json();
    expect(uploaded.url).toStartWith("https://image.example.com:7700/i/");

    const detailRes = await handle(
      new Request(`http://second.example.com:9443/api/files/${uploaded.id}`, {
        headers: {
          cookie: sessionCookie,
          "x-forwarded-proto": "https",
        },
      }),
    );
    expect(detailRes.status).toBe(200);
    expect((await detailRes.json()).url).toStartWith(
      "https://second.example.com:9443/i/",
    );

    const path = new URL(uploaded.url).pathname;
    const previewRes = await handle(
      new Request(`http://image.example.com:7700${path}`, {
        headers: {
          "x-forwarded-proto": "https",
          referer: "https://image.example.com:7700/app/images",
        },
      }),
    );
    expect(previewRes.status).toBe(200);
    await previewRes.arrayBuffer();
  } finally {
    await f.close();
  }
});
