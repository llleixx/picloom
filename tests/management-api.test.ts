import { expect, test, spyOn } from "bun:test";
import SwaggerParser from "@apidevtools/swagger-parser";
import { PluginError } from "@picloom/plugin-sdk";
import { SITE_SCOPES, TOKEN_SCOPES, type ApiTokenScope } from "../shared/api";
import { account } from "../shared/contracts/account";
import { administration } from "../shared/contracts/administration";
import { processing } from "../shared/contracts/processing";
import { library } from "../shared/contracts/library";
import { Conflict } from "../src/core/errors";
import { operations, operationFor } from "../src/http/contracts";
import { handler } from "../src/http/app";
import { Backups } from "../src/infra/backup";
import { startRuntime } from "../src/runtime";
import { fixture } from "./helpers";
import { entity } from "../src/persistence/port";

type Fixture = Awaited<ReturnType<typeof fixture>>;
async function grant(
  f: Fixture,
  scopes: readonly ApiTokenScope[],
  profileIds?: string[],
) {
  const result = await f.request("/api/tokens", "POST", {
    name: "Automation",
    scopes,
    expiresAt: null,
    profileIds,
  });
  expect(result.status).toBe(201);
  const { token } = await result.json();
  return (path: string, method = "GET", data?: unknown) =>
    f.request("/api" + path, method, data, token);
}

test("public OpenAPI 3.1, route resolution and role requirements stay aligned", async () => {
  const f = await fixture();
  try {
    const endpoint = "http://localhost/api/openapi.json";
    const response = await handler(f.app)(new Request(endpoint));
    expect(response.status).toBe(200);
    const text = await response.text();
    for (const literal of [f.profileId, f.cookie, f.csrf, f.root])
      expect(text).not.toContain(literal);
    const doc = JSON.parse(text);
    expect(doc.openapi).toBe("3.1.0");
    // Validation resolves response references so clients see the actual guidance.
    await SwaggerParser.validate(doc);
    const token =
      doc.paths["/api/tokens"].post.requestBody.content["application/json"]
        .schema;
    expect(token.properties.profileIds.anyOf).toContainEqual(
      expect.objectContaining({ type: "array", minItems: 1, maxItems: 100 }),
    );
    expect(doc.paths["/api/tokens"].post.description).toContain(
      "site:processing",
    );
    for (const path of ["/api/storage-groups", "/api/upload-profiles"]) {
      for (const spec of [doc.paths[path].post, doc.paths[path + "/{id}"].put])
        expect(spec.responses[409].description).toContain(
          "INSTANCE_UNAVAILABLE",
        );
    }
    const ids = new Set<string>();
    for (const operation of operations) {
      const { method, path, id, access } = operation;
      const spec = doc.paths[path][method.toLowerCase()];
      expect(spec.operationId).toBe(id);
      expect(ids.has(id)).toBe(false);
      ids.add(id);
      const sample = path.replaceAll(/\{[^}]+\}/g, "example");
      expect(operationFor(method, sample).id).toBe(id);
      if (Array.isArray(access)) {
        expect(access.length).toBeGreaterThan(0);
        expect(spec["x-required-scopes"]).toEqual(access);
        for (const group of access) expect(group.length).toBeGreaterThan(0);
      }
      expect(spec.responses[String(operation.status ?? 200)]).toBeDefined();
      if (operation.validation === "versioned") {
        const body = spec.requestBody.content["application/json"].schema;
        for (const variant of body.oneOf ?? [body])
          expect(variant.required).toContain("expectedVersion");
        expect(spec.responses[409].description).toContain("error.code");
        expect(spec.responses[409].description).toContain("CONFLICT");
      }
    }
    expect(ids.size).toBe(
      [account, administration, library, processing].flatMap((group) =>
        Object.keys(group),
      ).length,
    );
    expect(
      doc.paths["/api/tags"].get.parameters.map(
        (p: { name: string }) => p.name,
      ),
    ).toEqual(["limit", "offset", "q", "owner"]);
    expect(
      doc.paths["/api/files"].get.responses[200].headers["X-Total-Count"],
    ).toBeDefined();
    expect(doc.paths["/api/auth/password"].post.security).toEqual([
      { session: [], csrf: [] },
    ]);
    expect(doc.paths["/api/uploads/{id}/complete"].post.security).toEqual([
      { uploadKey: [] },
    ]);
    expect(
      doc.paths["/api/system/backups/{id}/restore"].post.parameters,
    ).toContainEqual(
      expect.objectContaining({ name: "X-Confirm-Restore", required: true }),
    );
    expect(doc.paths["/api/files"].get.parameters).toContainEqual(
      expect.objectContaining({
        name: "tag",
        schema: expect.objectContaining({ type: "array" }),
      }),
    );
    expect(
      doc.paths["/api/plugins/inspect"].post.requestBody.content[
        "multipart/form-data"
      ],
    ).toBeDefined();
    expect(doc["x-site-scopes"]["site:plugins"].roles).toEqual(["owner"]);
    expect(doc["x-site-scopes"]["site:configuration"].roles).toContain("admin");
    expect(
      (
        await handler(f.app)(
          new Request("http://localhost/api/auth/permissions"),
        )
      ).status,
    ).toBe(401);
  } finally {
    await f.close();
  }
});

test("processing clients can discover parameters, approval and conflict recovery", async () => {
  const f = await fixture();
  try {
    for (const scopes of [["site:files"], ["site:processing"]] as const) {
      const limited = await grant(f, scopes);
      expect((await limited("/processing-options")).status).toBe(403);
    }
    const manage = await grant(f, ["site:files", "site:processing"]);
    expect((await manage("/processing-options")).status).toBe(200);

    const doc = await (await f.request("/api/openapi.json")).json();
    await SwaggerParser.validate(doc);
    const paths = doc.paths;
    const json = "application/json";
    const options =
      paths["/api/processing-options"].get.responses[200].content[json].schema
        .items;
    expect(options.properties.paramsSchema.required).toContain("properties");
    const runs = "/api/processing-runs";
    const create = paths[runs].post;
    const body = create.requestBody.content[json].schema.properties;
    expect(body.source.discriminator.propertyName).toBe("type");
    expect(body.source.oneOf).toHaveLength(2);
    expect(body.params.maxProperties).toBe(64);
    expect(body.params.description).toContain("8192");
    expect(body.approvedRunId.description).toContain("15 minutes");
    expect(body.requestId.description).toContain("CONFLICT");
    expect(create.responses[409].description).toContain("CONFLICT");
    for (const op of [
      create,
      paths[runs + "/{id}/preview"].get,
      paths[runs + "/{id}/confirm"].post,
      paths[runs + "/{id}/retry"].post,
    ]) {
      const guidance = op.responses[409].description;
      expect(guidance).toContain("PROCESSING_CHANGED");
      expect(guidance).not.toContain("expectedVersion");
      if (op !== create) expect(guidance).toContain("PREVIEW_EXPIRED");
    }
  } finally {
    await f.close();
  }
});

test("module discovery and auxiliary reads match the real HTTP grants", async () => {
  const f = await fixture();
  try {
    const full = await grant(f, SITE_SCOPES);
    const view = await (await full("/auth/permissions")).json();
    expect(view).toMatchObject({
      kind: "token",
      user: { role: "owner" },
      expiresAt: null,
      profileIds: null,
    });
    expect(view.scopes).toEqual([...TOKEN_SCOPES, ...SITE_SCOPES]);
    for (const op of operations) {
      const available =
        op.access !== "session" &&
        op.access !== "uploadKey" &&
        op.id !== "login";
      expect(view.operationIds.includes(op.id), op.id).toBe(available);
    }
    expect(view).not.toHaveProperty("csrfToken");
    expect(view).not.toHaveProperty("credential");
    for (const [path, method] of [
      ["/tokens", "POST"],
      ["/tokens", "GET"],
      ["/auth/password", "POST"],
      ["/auth/session", "GET"],
      ["/auth/logout", "POST"],
    ] as const)
      expect((await full(path, method)).status).toBe(403);
    const users = await grant(f, ["site:users"]);
    const profiles = await (await users("/upload-profiles")).json();
    expect(Object.keys(profiles[0]).sort()).toEqual(["id", "name"]);
    expect((await users("/upload-defaults")).status).toBe(403);
    expect((await users("/settings")).status).toBe(403);
    const profile = await f.app.configuration.profileEditor(f.profileId);
    const second = await f.app.configuration.saveProfileEditor({
      ...profile,
      name: "Second",
      path: { ...profile.path, key: undefined },
    });
    const scoped = await grant(f, ["files:upload"], [profile.id]);
    expect(
      (await (await scoped("/auth/permissions")).json()).profileIds,
    ).toEqual([profile.id]);
    expect(
      (await scoped("/upload-profiles/" + second.id + "/parameters")).status,
    ).toBe(404);
    expect(
      (await scoped("/upload-profiles/" + profile.id + "/parameters")).status,
    ).toBe(200);
    const config = await grant(f, ["site:configuration"]);
    const ops = await grant(f, ["site:operations"]);
    const both = await grant(f, ["site:configuration", "site:operations"]);
    for (const client of [config, ops]) {
      const read = await (await client("/auth/permissions")).json();
      expect(read.operationIds).not.toContain("importStorageSource");
      expect(
        (await client("/storage-sources/unknown/cleanups", "POST", {})).status,
      ).toBe(403);
    }
    expect(
      (await (await both("/auth/permissions")).json()).operationIds,
    ).toContain("importStorageSource");
    expect((await config("/plugins")).status).toBe(200);
    expect((await config("/plugins/inspect", "POST")).status).toBe(403);
    expect((await ops("/system/status")).status).toBe(200);
    expect((await ops("/system/cache/clear", "POST")).status).toBe(200);
    expect((await ops("/settings")).status).toBe(403);
    const settings = await grant(f, ["site:settings"]);
    const prior = await (await settings("/settings")).json();
    expect((await settings("/settings", "PUT", prior)).status).toBe(200);
    expect((await settings("/system/cache/clear", "POST")).status).toBe(403);
  } finally {
    await f.close();
  }
});

test("configuration updates preserve conflict responses for missing or stale versions", async () => {
  const f = await fixture();
  try {
    const edit = await grant(f, ["site:configuration"]);
    for (const path of [
      "/storage-sources",
      "/storage-groups",
      "/upload-profiles",
      "/pipelines",
    ]) {
      const [first] = await (await edit(path)).json();
      const resource = path + "/" + first.id;
      const current = await (await edit(resource)).json();
      for (const expectedVersion of [
        undefined,
        String(current.configVersion),
        current.configVersion - 1,
      ]) {
        const result = await edit(resource, "PUT", {
          ...current,
          expectedVersion,
        });
        expect(result.status, resource).toBe(409);
        expect((await result.json()).error.code).toBe("CONFLICT");
      }
      const invalid = await edit(resource, "PUT", {
        ...current,
        name: [],
        expectedVersion: current.configVersion,
      });
      expect(invalid.status, resource).toBe(400);
      expect((await (await edit(resource)).json()).configVersion).toBe(
        current.configVersion,
      );
    }
  } finally {
    await f.close();
  }
});

test("a current group version can still conflict with an unready new member", async () => {
  const f = await fixture();
  try {
    const edit = await grant(f, ["site:configuration"]);
    const group = (await f.app.configuration.groups())[0]!;
    const source = await f.app.db.read((r) =>
      r.instance(group.members[0]!.instanceId),
    );
    const pending = { ...source!, ...entity(), name: "Pending" };
    await f.app.db.transaction((r) => r.saveInstance(pending));
    const result = await edit("/storage-groups/" + group.id, "PUT", {
      ...group,
      expectedVersion: group.configVersion,
      members: [...group.members, { instanceId: pending.id, weight: 1 }],
    });
    expect(result.status).toBe(409);
    expect((await result.json()).error.code).toBe("INSTANCE_UNAVAILABLE");
  } finally {
    await f.close();
  }
});

test("upload allowlists leave configuration and user assignment discovery intact", async () => {
  const f = await fixture();
  try {
    const first = await f.app.configuration.profileEditor(f.profileId);
    const second = await f.app.configuration.saveProfileEditor({
      ...first,
      name: "Second",
      path: { ...first.path, key: undefined },
    });
    const configure = await grant(
      f,
      ["site:configuration", "files:upload"],
      [first.id],
    );
    const assign = await grant(f, ["site:users", "files:upload"], [first.id]);
    const params = "/upload-profiles/" + second.id + "/parameters";
    expect((await configure(params)).status).toBe(200);
    const defaults = await configure("/site-upload-default", "PUT", {
      profileId: second.id,
    });
    expect(await defaults.json()).toMatchObject({
      siteDefaultProfileId: second.id,
      defaultProfileId: second.id,
    });
    const rows = await (await assign("/upload-profiles")).json();
    expect(rows).toContainEqual({ id: second.id, name: second.name });
    expect(rows).toContainEqual(
      expect.objectContaining({ id: first.id, available: true }),
    );
    expect((await assign(params)).status).toBe(404);
    for (const client of [configure, assign]) {
      for (const profileId of [undefined, second.id]) {
        const rejected = await client("/uploads", "POST", {
          profileId,
          size: f.png.length,
        });
        expect(rejected.status).toBe(403);
      }
    }
  } finally {
    await f.close();
  }
});

test("delegated writes log identifiers and outcome without request data", async () => {
  const f = await fixture();
  const info = spyOn(console, "info").mockImplementation(() => {});
  try {
    const result = await (
      await f.request("/api/tokens", "POST", {
        name: "audit",
        scopes: ["site:users", "site:plugins"],
      })
    ).json();
    const ticket = crypto.randomUUID();
    const password = "private-test-password";
    await f.request(
      "/api/users",
      "POST",
      { username: "temporary-member", role: "member", password },
      result.token,
    );
    await f.request(
      "/api/plugins/staged/" + ticket,
      "DELETE",
      undefined,
      result.token,
    );
    const events = info.mock.calls.map(([entry]) => JSON.parse(String(entry)));
    expect(events).toContainEqual(
      expect.objectContaining({
        event: "management_write",
        tokenId: result.id,
        operationId: "createUser",
        status: 201,
      }),
    );
    for (const sensitive of [result.token, ticket, password])
      expect(JSON.stringify(events)).not.toContain(sensitive);
  } finally {
    info.mockRestore();
    await f.close();
  }
});

test("failed writes audit the HTTP status without logging exception messages", async () => {
  const f = await fixture();
  const { token, id } = await (
    await f.request("/api/tokens", "POST", {
      name: "audit",
      scopes: ["site:operations", "site:backups"],
    })
  ).json();
  await f.app.close();
  const runtime = await startRuntime(f.overrides, { sweep: false });
  const info = spyOn(console, "info").mockImplementation(() => {});
  const log = spyOn(console, "error").mockImplementation(() => {});
  const clear = spyOn(runtime.app.files.cache, "clear");
  const remove = spyOn(Backups.prototype, "delete");
  const privateMessage = "private downstream error";
  try {
    for (const [operationId, method, path, action, fallback] of [
      ["clearCache", "POST", "/cache/clear", clear, "INTERNAL"],
      ["deleteBackup", "DELETE", "/backups/test", remove, "BACKUP_FAILED"],
    ] as const) {
      for (const [error, code, status] of [
        [new Conflict(), "CONFLICT", 409],
        [new PluginError("NETWORK", privateMessage), "PLUGIN_NETWORK", 502],
        [new Error(privateMessage), fallback, 500],
      ] as const) {
        action.mockRejectedValueOnce(error);
        const response = await runtime.fetch(
          new Request("http://localhost/api/system" + path, {
            method,
            headers: { authorization: "Bearer " + token },
          }),
        );
        const body = await response.json();
        expect(response.status).toBe(status);
        expect(body.error.code).toBe(code);
        expect(JSON.stringify(body)).not.toContain(privateMessage);
        expect(JSON.parse(String(info.mock.calls.at(-1)?.[0]))).toMatchObject({
          event: "management_write",
          operationId,
          requestId: body.error.requestId,
          tokenId: id,
          status: response.status,
        });
      }
    }
    for (const sensitive of [token, privateMessage])
      expect(JSON.stringify([info.mock.calls, log.mock.calls])).not.toContain(
        sensitive,
      );
  } finally {
    remove.mockRestore();
    clear.mockRestore();
    info.mockRestore();
    log.mockRestore();
    await runtime.close();
    await f.close();
  }
});

test("member sessions can preview only their own ready originals", async () => {
  const f = await fixture();
  try {
    const user = { username: "viewer", password: "viewer-password" };
    await f.request("/api/users", "POST", { ...user, role: "member" });
    const { secret, user: member } = await f.app.auth.login(
      user.username,
      user.password,
      "viewer",
    );
    const { id, url } = await (await f.upload()).json();
    await f.app.files.sweep();
    const path = "/files/" + id + "/preview?w=8";
    const handle = handler(f.app);
    const preview = (method = "GET") =>
      handle(
        new Request("http://localhost/api" + path, {
          method,
          headers: { cookie: f.app.auth.cookie(secret) },
        }),
      );
    for (const method of ["GET", "HEAD"])
      expect((await preview(method)).status).toBe(404);

    const file = (await f.app.db.read((r) => r.file(id)))!;
    file.owner_id = member.id;
    await f.app.db.transaction((r) => r.saveFile(file, "ready"));
    const original = new Uint8Array(f.png);
    const resized = await f.request(new URL(url).pathname + "?w=8");
    expect(resized.status).toBe(200);
    expect(await resized.bytes()).not.toEqual(original);
    for (const method of ["GET", "HEAD"]) {
      const response = await preview(method);
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      expect(response.headers.get("content-length")).toBe(
        String(original.length),
      );
      if (method === "GET") expect(await response.bytes()).toEqual(original);
      else expect(response.body).toBeNull();
    }
    const replica = (await f.app.db.read((r) => r.replicas(id)))[0]!;
    const lease = f.app.plugins.acquire(replica.storage_instance_id, "storage");
    const read = lease.runtime.read.bind(lease.runtime);
    const opening = spyOn(lease.runtime, "read").mockImplementationOnce(
      async (input, ctx) => {
        await f.app.db.transaction((r) =>
          r.saveFile({ ...file, status: "blocked" }, "ready"),
        );
        return read(input, ctx);
      },
    );
    try {
      expect((await preview()).status).toBe(403);
      expect((await preview("HEAD")).status).toBe(403);
      expect(opening).toHaveBeenCalledTimes(1);
    } finally {
      opening.mockRestore();
      await lease.release();
    }
    const admin = await grant(f, ["site:files"]);
    expect(await (await admin(path)).bytes()).toEqual(original);
  } finally {
    await f.close();
  }
});

test("one permanent owner token can administer other users' files and complete a chunked upload", async () => {
  const f = await fixture();
  try {
    const owner = await grant(f, SITE_SCOPES);
    const member = await (
      await owner("/users", "POST", {
        username: "gallery-member",
        password: "test-user-password",
        role: "member",
        profileIds: [f.profileId],
      })
    ).json();
    const { id: uploadId, partSize } = await (
      await owner("/uploads", "POST", {
        profileId: f.profileId,
        size: f.png.byteLength,
        name: "trial.png",
      })
    ).json();
    expect(partSize).toBeGreaterThan(f.png.byteLength);
    const uploadUrl = "http://localhost/api/uploads/" + uploadId;
    const headers = { "X-Upload-Key": f.uploadKeys.get(uploadId)! };
    const handle = handler(f.app);
    expect(
      (
        await handle(
          new Request(uploadUrl + "/parts/0", {
            method: "PUT",
            headers,
            body: new Uint8Array(f.png),
          }),
        )
      ).status,
    ).toBe(200);
    const completed = await handle(
      new Request(uploadUrl + "/complete", { method: "POST", headers }),
    );
    expect(completed.status).toBe(200);
    const { id } = await completed.json();
    await f.app.db.transaction(async (r) => {
      const file = (await r.file(id))!;
      await r.saveFile({ ...file, owner_id: member.id }, "ready");
    });
    const listing = await owner("/files?owner=" + member.id);
    expect(listing.headers.get("X-Total-Count")).toBe("1");
    expect((await listing.json())[0]).toMatchObject({ id, ownerId: member.id });
    const tag = await (
      await owner("/tags", "POST", { ownerId: member.id, name: "curated" })
    ).json();
    const update = await owner("/files/batch-tags", "POST", {
      ids: [id],
      add: [tag.id],
    });
    expect((await update.json()).results).toEqual([{ id, accepted: true }]);
    expect((await owner("/files/" + id, "DELETE")).status).toBe(202);
    expect((await owner("/users/" + member.id, "DELETE")).status).toBe(200);
  } finally {
    await f.close();
  }
});
