import { expect, test } from "bun:test";
import type { ApiTokenScope } from "../shared/api";
import { fixture } from "./helpers";
import { demoManifest, zip } from "./package-fixtures";
import { themePackage } from "./theme-fixtures";

type Fixture = Awaited<ReturnType<typeof fixture>>;
async function client(f: Fixture, ...scopes: ApiTokenScope[]) {
  const created = await f.request("/api/tokens", "POST", {
    name: "extension integration",
    scopes,
    expiresAt: null,
  });
  expect(created.status).toBe(201);
  const { token } = await created.json();
  expect(token).toBeTruthy();
  // Supplying the token excludes the browser cookie and CSRF header.
  return (path: string, method = "GET", value?: unknown) =>
    f.request("/api" + path, method, value, token);
}

type Client = Awaited<ReturnType<typeof client>>;
function archive(bytes: Uint8Array) {
  const form = new FormData();
  form.set("file", new File([new Uint8Array(bytes)], "extension.zip"));
  return form;
}
async function install(
  request: Client,
  kind: "themes" | "plugins",
  bytes: Uint8Array,
) {
  const inspected = await request(
    "/" + kind + "/inspect",
    "POST",
    archive(bytes),
  );
  expect(inspected.status).toBe(200);
  const { ticket } = await inspected.json();
  const path = "/" + kind + "/install";
  expect(
    (await request(path, "POST", { ticket, confirmTrusted: false })).status,
  ).toBe(400);
  const installed = await request(path, "POST", {
    ticket,
    confirmTrusted: true,
  });
  expect(installed.status).toBe(201);
  const result = await installed.json();
  expect(result.status).toBe("loaded");
  return result.manifest;
}

test("a theme-only token can install, configure, activate and remove a ZIP theme", async () => {
  const f = await fixture();
  try {
    const theme = await client(f, "site:themes");
    for (const path of ["/users", "/plugins", "/settings"])
      expect((await theme(path)).status).toBe(403);
    expect((await theme("/plugins/inspect", "POST")).status).toBe(403);
    const { id, version, configSchema } = await install(
      theme,
      "themes",
      themePackage(),
    );
    expect(configSchema.properties.heading.type).toBe("string");
    const path = `/themes/${id}/versions/${version}`;
    const config = { heading: "Published", count: 3 };
    expect((await theme(path + "/config", "PUT", { config })).status).toBe(200);
    expect(await (await theme(path + "/preview")).json()).toMatchObject({
      config,
    });
    expect((await theme("/theme", "PUT", { id, version })).status).toBe(200);
    expect(await (await theme("/theme")).json()).toMatchObject({
      manifest: { id, version },
      config,
    });
    expect((await theme("/theme", "PUT", { id: null })).status).toBe(200);
    expect(
      (await theme(path + "/enabled", "PUT", { enabled: false })).status,
    ).toBe(200);
    expect((await theme(path, "DELETE")).status).toBe(200);
  } finally {
    await f.close();
  }
});

function pathPlugin(version: string) {
  const manifest = JSON.stringify({
    ...demoManifest,
    id: "acme.by-album",
    version,
    configSchema: {
      type: "object",
      properties: {
        album: { type: "string" },
        credential: { type: "string", "x-sensitive": true },
      },
      required: ["album", "credential"],
    },
  });
  return zip({
    "plugin.json": manifest,
    "index.js": `export default {manifest:${manifest},module:{
      async createInstance({config}) {
        return {async generate({record}) {
          return {logicalKey: config.album + "/" + record.id + ".png"}
        }}
      }
    }};`,
  });
}

test("package lifecycle, configuring a profile, trial upload and reading secrets are independent grants", async () => {
  const f = await fixture();
  try {
    const plugins = await client(f, "site:plugins");
    const edit = await client(f, "site:configuration", "files:upload");
    const secrets = await client(f, "site:configuration", "site:secrets");
    expect((await plugins("/themes")).status).toBe(403);
    expect((await edit("/plugins/inspect", "POST")).status).toBe(403);
    const { id, version } = await install(
      plugins,
      "plugins",
      pathPlugin("1.0.0"),
    );
    const oldPackage = `/plugins/${id}/versions/${version}`;
    // Only a failed package can be reloaded.
    expect((await plugins(oldPackage + "/reload", "POST")).status).toBe(409);
    const profile = "/upload-profiles/" + f.profileId;
    expect((await plugins(profile)).status).toBe(403);
    const catalog = await (await edit("/plugins?status=loaded")).json();
    expect(catalog).toContainEqual(expect.objectContaining({ id, version }));
    const original = await (await edit(profile)).json();
    const response = await edit(profile, "PUT", {
      ...original,
      expectedVersion: original.configVersion,
      path: {
        pluginId: id,
        version,
        config: { album: "wedding" },
        secretEdits: {
          "/credential": { action: "replace", value: "test-credential" },
        },
      },
    });
    expect(response.status).toBe(200);
    const saved = await response.json();
    expect(JSON.stringify(saved)).not.toContain("test-credential");
    expect(saved.path).toMatchObject({
      ready: true,
      secretPresence: { "/credential": true },
    });
    const config = "/plugin-configurations/" + saved.path.key;
    const reveal = config + "/reveal-secret";
    const pointer = { path: "/credential" };
    expect((await edit(reveal, "POST", pointer)).status).toBe(403);
    expect(await (await secrets(reveal, "POST", pointer)).json()).toEqual({
      value: "test-credential",
    });
    const upload = new FormData();
    upload.set("profileId", f.profileId);
    upload.set("file", new File([new Uint8Array(f.png)], "test.png"));
    const uploaded = await edit("/files", "POST", upload);
    expect(uploaded.status).toBe(201);
    expect((await uploaded.json()).url).toContain("/wedding/");
    expect((await edit("/files")).status).toBe(403);
    const next = await install(plugins, "plugins", pathPlugin("2.0.0"));
    expect((await plugins(oldPackage, "DELETE")).status).toBe(409);
    expect((await (await edit(profile)).json()).path.version).toBe(version);
    const preview = config + "/upgrade-preview";
    const target = { version: next.version };
    expect((await edit(preview, "POST", target)).status).toBe(403);
    const migrated = await (await secrets(preview, "POST", target)).json();
    expect(migrated.fields).toEqual([]);
    const updated = await secrets(profile, "PUT", {
      ...saved,
      expectedVersion: saved.configVersion,
      path: migrated.configuration,
    });
    expect(updated.status).toBe(200);
    expect((await updated.json()).path).toMatchObject({
      ...target,
      ready: true,
    });
    expect((await plugins(oldPackage, "DELETE")).status).toBe(200);
  } finally {
    await f.close();
  }
});
