import { expect, spyOn, test } from "bun:test";
import { TOKEN_SCOPES, type TokenScope } from "../shared/api";
import { account } from "../shared/contracts/account";
import { fixture } from "./helpers";
import { hash } from "../src/core/auth";
import * as remote from "../src/infra/remote-image";
import { handler } from "../src/http/app";
import { validateInput } from "../src/http/contracts";

type Fixture = Awaited<ReturnType<typeof fixture>>;
async function issue(
  f: Fixture,
  scopes?: readonly TokenScope[],
  profileIds: string[] | null = null,
) {
  const response = await f.request("/api/tokens", "POST", {
    name: "client",
    scopes,
    profileIds,
  });
  expect(response.status).toBe(201);
  return response.json() as Promise<{ id: string; token: string }>;
}
const client =
  (f: Fixture, token: string) =>
  (path: string, method = "GET", body?: unknown) =>
    f.request("/api" + path, method, body, token);
async function denied(response: Response) {
  expect(response.status).toBe(403);
  expect((await response.json()).error.code).toBe("FORBIDDEN");
}
async function enableGuests(f: Fixture) {
  await f.app.db.transaction(async (r) => {
    const profile = (await r.profile(f.profileId))!;
    await r.saveProfile(
      {
        ...profile,
        allow_guest_upload: true,
        config_version: profile.config_version + 1,
      },
      profile.config_version,
    );
  });
}

test("upload profile limits differ for token allowlists and user grants", () => {
  for (const [schema, body, limit] of [
    [account.createToken.body, { name: "client" }, 100],
    [
      account.createUser.body,
      { username: "member", password: "test-password", role: "member" },
      1000,
    ],
  ] as const) {
    const profileIds = Array.from({ length: limit }, (_, i) => String(i));
    expect(() => validateInput(schema, { ...body, profileIds })).not.toThrow();
    profileIds.push("extra");
    expect(() => validateInput(schema, { ...body, profileIds })).toThrow();
  }
});

test("API tokens default to upload, validate scopes and recheck the source of chunked uploads", async () => {
  const f = await fixture();
  try {
    await enableGuests(f);
    for (const scopes of [
      null,
      [],
      "files:read",
      ["files:upload", "unknown"],
      ["files:read", "files:read"],
      [1],
    ]) {
      const response = await f.request("/api/tokens", "POST", {
        name: "bad",
        scopes,
      });
      expect(response.status).toBe(400);
      expect((await response.json()).error.code).toBe("INVALID_INPUT");
    }
    const invalid = await f.request("/api/tokens", "POST", {
      name: "bad",
      scopes: ["files:read"],
      profileIds: [f.profileId],
    });
    expect(invalid.status).toBe(400);
    expect((await invalid.json()).error.code).toBe("INVALID_INPUT");
    const upload = client(f, (await issue(f)).token);
    expect((await (await f.request("/api/tokens")).json())[0]).toMatchObject({
      scopes: ["files:upload"],
      profileIds: null,
    });
    const reader = await issue(f, ["files:read"]);
    const read = client(f, reader.token);
    for (const path of ["/upload-profiles", "/upload-defaults"]) {
      expect((await upload(path)).status).toBe(200);
      await denied(await read(path));
    }
    for (const path of ["/files", "/files/from-url", "/uploads"])
      await denied(await read(path, "POST", {}));
    await denied(await upload("/files"));
    const download = spyOn(remote, "downloadImage").mockImplementation(
      async (_url, _limit, signal, consume) =>
        consume(
          new Response(new Uint8Array(f.png)).body!,
          "remote.png",
          signal,
        ),
    );
    try {
      expect(
        (
          await upload("/files/from-url", "POST", {
            url: "https://example.com/remote.png",
          })
        ).status,
      ).toBe(201);
    } finally {
      download.mockRestore();
    }
    const created = await upload("/uploads", "POST", { size: f.png.length });
    expect(created.status).toBe(201);
    const { id } = await created.json();
    await f.app.db.transaction(async (r) => {
      const session = (await r.uploadSession(id))!;
      await r.saveUploadSession({ ...session, source_token_id: reader.id });
    });
    await denied(await f.request(`/api/uploads/${id}/complete`, "POST"));
  } finally {
    await f.close();
  }
});

test("read, organize and delete are independent and uploads can attach existing organization", async () => {
  const f = await fixture();
  try {
    const upload = await issue(f);
    const read = client(f, (await issue(f, ["files:read"])).token);
    const organize = client(f, (await issue(f, ["files:organize"])).token);
    const remove = client(f, (await issue(f, ["files:delete"])).token);
    const targets = [];
    for (const kind of ["tags", "collections"]) {
      const path = "/" + kind;
      await denied(await read(path, "POST", { name: kind }));
      await denied(await organize(path));
      const created = await organize(path, "POST", { name: kind });
      expect(created.status).toBe(201);
      const { id } = await created.json();
      targets.push({ kind, id });
      expect(
        (await organize(path + "/" + id, "PATCH", { name: "updated" })).status,
      ).toBe(200);
      expect(await (await read(path)).json()).toMatchObject([
        { id, name: "updated" },
      ]);
      if (kind === "collections")
        expect((await read(path + "/" + id)).status).toBe(200);
    }
    const form = new FormData();
    form.set("file", new File([new Uint8Array(f.png)], "image.png"));
    form.set(
      "organization",
      JSON.stringify({
        tagIds: [targets[0]!.id],
        collectionIds: [targets[1]!.id],
      }),
    );
    const uploaded = await f.request("/api/files", "POST", form, upload.token);
    expect(uploaded.status).toBe(201);
    const { id } = await uploaded.json();
    const path = "/files/" + id;
    expect((await read("/access-parameters")).status).toBe(200);
    const list = await read(
      "/files?limit=1&status=ready&tag=" + targets[0]!.id,
    );
    expect(list.headers.get("x-total-count")).toBe("1");
    expect(await list.json()).toMatchObject([{ id }]);
    const details = await (await read(path)).json();
    for (const method of ["GET", "HEAD"]) {
      const thumb = await read(path + "/thumbnail", method);
      expect(thumb.status).toBe(200);
      await thumb.arrayBuffer();
    }
    for (const target of targets) {
      expect(details[target.kind]).toMatchObject([{ id: target.id }]);
      const batch = "/files/batch-" + target.kind;
      const change = { ids: [id], remove: [target.id] };
      await denied(await read(batch, "POST", change));
      expect(await (await organize(batch, "POST", change)).json()).toEqual({
        results: [{ id, accepted: true }],
      });
      expect(
        (await organize("/" + target.kind + "/" + target.id, "DELETE")).status,
      ).toBe(200);
    }
    await denied(await remove(path));
    await denied(await read(path, "DELETE"));
    await denied(await organize("/files/batch-delete", "POST", { ids: [id] }));
    await denied(
      await remove("/files/batch-delete", "POST", {
        ids: [id],
        sourceId: "source",
      }),
    );
    expect(
      await (await remove("/files/batch-delete", "POST", { ids: [id] })).json(),
    ).toEqual({ results: [{ id, accepted: true }] });
    const second = await (await f.upload(upload.token)).json();
    expect((await remove("/files/" + second.id, "DELETE")).status).toBe(202);
  } finally {
    await f.close();
  }
});

test("replacement requires upload and delete plus the new image's profile", async () => {
  const f = await fixture();
  try {
    const old = await (await f.upload()).json();
    const next = await (await f.upload()).json();
    await f.app.files.sweep();
    const editor = await f.app.configuration.profileEditor(f.profileId);
    const other = await f.app.configuration.saveProfileEditor({
      ...editor,
      name: "Other",
      path: { ...editor.path, key: undefined },
    });
    const both = ["files:upload", "files:delete"] as const;
    const replace = (token: string) =>
      client(f, token)("/files/" + old.id + "/replace", "POST", {
        replacementId: next.id,
        replacementPath: new URL(next.url).pathname,
      });
    for (const scope of both) {
      const { token } = await issue(f, [scope]);
      await denied(await replace(token));
      // Simulate an identity admitted before the token lost a scope.
      const stale = await f.app.db.read((r) =>
        f.app.auth.verify(r, "token", hash(token)),
      );
      stale.credential.scopes = [...both];
      await expect(
        f.app.files.replace(old.id, next.id, new URL(next.url).pathname, stale),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
    await denied(await replace((await issue(f, both, [other.id])).token));
    expect(
      await (await replace((await issue(f, both, [f.profileId])).token)).json(),
    ).toEqual({ id: next.id, url: old.url });
  } finally {
    await f.close();
  }
});

for (const role of ["owner", "admin"])
  test(
    role + " API tokens stay in their own workspace even with every scope",
    async () => {
      const f = await fixture();
      try {
        await enableGuests(f);
        const member = await (
          await f.request("/api/users", "POST", {
            username: "member",
            role: "member",
            password: "test-password",
          })
        ).json();
        const memberImage = await (await f.upload()).json();
        await f.app.db.transaction(async (r) => {
          const file = (await r.file(memberImage.id))!;
          await r.saveFile({ ...file, owner_id: member.id }, "ready");
        });
        const form = new FormData();
        form.set("file", new File([new Uint8Array(f.png)], "guest.png"));
        const guest = await (
          await handler(f.app)(
            new Request("http://localhost/api/files", {
              method: "POST",
              body: form,
            }),
          )
        ).json();
        if (role === "admin")
          await f.request("/api/users", "POST", {
            username: "manager",
            role,
            password: "test-password",
          });
        const login =
          role === "owner"
            ? await f.app.auth.login("admin", "test-password-123", "owner")
            : await f.app.auth.login("manager", "test-password", "admin");
        const session = await f.app.db.read((r) =>
          f.app.auth.verify(r, "session", hash(login.secret)),
        );
        const { token } = await f.app.auth.token(
          session,
          "all",
          null,
          null,
          TOKEN_SCOPES,
        );
        const api = client(f, token);
        const mine = await (await f.upload(token)).json();
        await f.app.files.sweep();
        const tag = await (await api("/tags", "POST", { name: "mine" })).json();
        const other = await (
          await f.request("/api/tags", "POST", {
            ownerId: member.id,
            name: "private",
          })
        ).json();
        await denied(await api("/files?tag=" + other.id));
        await denied(await api("/tags/" + other.id, "DELETE"));
        for (const owner of [member.id, "guest"]) {
          for (const path of ["/files", "/tags", "/collections"])
            await denied(await api(path + "?owner=" + owner));
          await denied(
            await api("/tags", "POST", { name: "other", ownerId: owner }),
          );
        }
        await denied(await api("/files?source=any"));
        for (const query of ["", "?owner=me", "?owner=" + session.user.id]) {
          const page = await api("/files" + query);
          expect(page.headers.get("x-total-count")).toBe("1");
          const items = await page.json();
          expect(items).toMatchObject([
            { id: mine.id, ownerId: session.user.id },
          ]);
          expect(items[0]).not.toHaveProperty("ownerName");
          expect(items[0]).not.toHaveProperty("guestIp");
          expect(items[0]).not.toHaveProperty("processingResults");
        }
        const byPath = (url: string) =>
          "/files/by-path?path=" + encodeURIComponent(new URL(url).pathname);
        for (const path of ["/files/" + mine.id, byPath(mine.url)]) {
          const item = await (await api(path)).json();
          expect(item.id).toBe(mine.id);
          for (const field of ["ownerName", "guestIp", "processingResults"])
            expect(item).not.toHaveProperty(field);
        }
        for (const file of [memberImage, guest]) {
          const path = "/files/" + file.id;
          for (const route of [path, byPath(file.url), path + "/thumbnail"])
            expect((await api(route)).status).toBe(404);
          expect((await api(path, "DELETE")).status).toBe(404);
          for (const [old, next] of [
            [file, mine],
            [mine, file],
          ])
            expect(
              (
                await api("/files/" + old.id + "/replace", "POST", {
                  replacementId: next.id,
                  replacementPath: new URL(next.url).pathname,
                })
              ).status,
            ).toBe(404);
          for (const route of ["/files/batch-tags", "/files/batch-delete"]) {
            const payload = route.endsWith("tags")
              ? { ids: [file.id], add: [tag.id] }
              : { ids: [file.id] };
            expect(
              await (await api(route, "POST", payload)).json(),
            ).toMatchObject({ results: [{ accepted: false }] });
          }
        }
        const all = await (await f.request("/api/files")).json();
        expect(all).toHaveLength(3);
        expect(all[0]).toHaveProperty("ownerName");
        expect(all[0]).toHaveProperty("guestIp");
        for (const path of [
          "/auth/session",
          "/tokens",
          "/users",
          "/settings",
          "/system/status",
          "/system/backups",
          "/files/owners",
          "/plugins",
          "/themes",
          "/marketplace",
          "/storage-sources",
          "/pipelines",
          "/files/" + mine.id + "/operations",
          "/files/" + mine.id + "/preview",
        ])
          await denied(await api(path));
        for (const path of [
          "/auth/login",
          "/auth/logout",
          "/auth/password",
          "/tokens",
          "/files/batch-detach",
          "/files/" + mine.id + "/unblock",
        ])
          await denied(await api(path, "POST", {}));
        await denied(await api("/site-upload-default", "PUT", {}));
        await denied(await api("/tokens/example", "DELETE"));
        await denied(
          await api("/files/" + mine.id + "/replicas/example", "DELETE"),
        );
      } finally {
        await f.close();
      }
    },
    15000,
  );
