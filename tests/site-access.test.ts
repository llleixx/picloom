import { expect, test } from "bun:test";
import { SITE_SCOPES, TOKEN_SCOPES, siteScopesFor } from "../shared/api";
import { hasFileAccess, hasSiteAccess, hash } from "../src/core/auth";
import { fixture } from "./helpers";

type Fixture = Awaited<ReturnType<typeof fixture>>;
const owner = (f: Fixture) =>
  f.app.auth.authenticate(
    new Request("http://localhost", { headers: { cookie: f.cookie } }),
    true,
  );
const bearer = (f: Fixture, token: string) =>
  f.app.db.read((r) => f.app.auth.verify(r, "token", hash(token)));

test("site scope validation, permanent grants and session-only credentials", async () => {
  const f = await fixture();
  try {
    const session = await owner(f);
    const issue = (
      scopes: readonly string[],
      profiles: string[] | null = null,
    ) => f.app.auth.token(session, "automation", null, profiles, scopes);
    for (const invalid of [
      ["site:files", "files:upload"],
      ["site:files", "files:read"],
      ["site:secrets"],
      ["site:themes", "site:themes"],
      ["site:*"],
    ])
      await expect(issue(invalid)).rejects.toMatchObject({
        code: "INVALID_INPUT",
      });
    await expect(issue(["site:files"], [f.profileId])).rejects.toMatchObject({
      code: "INVALID_INPUT",
    });

    const full = await issue(SITE_SCOPES);
    expect(full.expiresAt).toBeNull();
    await f.restart();
    const current = await bearer(f, full.token);
    expect(current.credential.scopes).toEqual([...SITE_SCOPES]);
    for (const scope of SITE_SCOPES)
      expect(hasSiteAccess(current, scope)).toBe(true);
    for (const scope of TOKEN_SCOPES)
      expect(hasFileAccess(current, scope)).toBe(true);
    await expect(f.app.auth.token(current, "nested")).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(
      f.app.auth.password(current, "test-password-123", "changed"),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await f.app.db.transaction((r) =>
      r.revokeCredential("token", full.id, current.user.id),
    );
    await expect(bearer(f, full.token)).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
    await expect(
      f.app.files.tasks.retry("missing", current),
    ).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
  } finally {
    await f.close();
  }
});

test("delegation follows the current role through user changes and deferred uploads", async () => {
  const f = await fixture();
  try {
    const root = await owner(f);
    const auth = f.app.auth;
    const { id } = await auth.saveUser(root, {
      username: "manager",
      password: "test-password",
      role: "admin",
    });
    const login = await auth.login("manager", "test-password", "manager");
    const admin = await f.app.db.read((r) =>
      auth.verify(r, "session", hash(login.secret)),
    );
    for (const scope of ["site:plugins", "site:themes", "site:backups"])
      await expect(
        auth.token(admin, "denied", null, null, [scope]),
      ).rejects.toMatchObject({
        code: "FORBIDDEN",
      });
    const grant = await auth.token(
      admin,
      "manager",
      null,
      null,
      siteScopesFor("admin"),
    );
    const actor = await bearer(f, grant.token);
    const member = await auth.saveUser(actor, {
      username: "member",
      password: "test-password",
      role: "member",
    });
    const settings = {
      status: "active",
      maxUploadBytes: null,
      dailyUploadLimit: null,
    };
    await expect(
      auth.saveUser(actor, { role: "member" }, member.id),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    await expect(
      auth.saveUser(
        actor,
        { ...settings, role: "admin", profileIds: [] },
        member.id,
      ),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(auth.deleteUser(actor, root.user.id)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    const chunk = await f.app.uploads.create(
      { profileId: f.profileId, size: f.png.length },
      actor,
    );
    await auth.saveUser(
      root,
      { ...settings, role: "member", profileIds: [f.profileId] },
      id,
    );
    // Verify the live role even for already authenticated requests and saved upload IDs.
    await expect(
      auth.token(admin, "stale", null, null, ["site:files"]),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(bearer(f, grant.token)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(auth.deleteUser(actor, member.id)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(
      f.app.uploads.complete(
        chunk.id,
        chunk.uploadKey,
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(await f.app.db.read((r) => r.user(member.id))).not.toBeNull();
  } finally {
    await f.close();
  }
});

test("configuration can change defaults independently of personal upload grants", async () => {
  const f = await fixture();
  try {
    const session = await owner(f);
    const auth = f.app.auth;
    const profile = await f.app.configuration.profileEditor(f.profileId);
    const other = await f.app.configuration.saveProfileEditor({
      ...profile,
      name: "Other",
      path: { ...profile.path, key: undefined },
    });
    const config = await auth.token(session, "configuration", null, null, [
      "site:configuration",
    ]);
    const editor = await bearer(f, config.token);
    await auth.setDefaultProfile(editor, other.id, true);
    expect((await auth.uploadDefaults(editor)).siteDefaultProfileId).toBe(
      other.id,
    );
    await expect(auth.authorizeUpload(editor, other.id)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    const mixed = await auth.token(
      session,
      "test upload",
      null,
      [f.profileId],
      ["site:configuration", "files:upload"],
    );
    const tester = await bearer(f, mixed.token);
    expect(hasSiteAccess(tester, "site:files")).toBe(false);
    expect(hasFileAccess(tester, "files:read")).toBe(false);
    expect(
      (await f.app.files.uploadProfiles(tester)).map((p) => p.id).sort(),
    ).toEqual([f.profileId, other.id].sort());
    expect((await auth.uploadDefaults(tester)).siteDefaultProfileId).toBe(
      other.id,
    );
    await expect(
      auth.resolveUploadProfile(undefined, tester),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect((await f.upload(mixed.token)).status).toBe(201);
    await expect(auth.deleteUser(tester, "missing")).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  } finally {
    await f.close();
  }
});

test("site file authority spans owners and is rechecked for queued and batch changes", async () => {
  const f = await fixture();
  try {
    const session = await owner(f);
    const grant = await f.app.auth.token(session, "gallery", null, null, [
      "site:files",
    ]);
    const actor = await bearer(f, grant.token);
    const member = await f.app.auth.saveUser(session, {
      username: "author",
      password: "test-password",
      role: "member",
    });
    const file = await (await f.upload(grant.token)).json();
    await f.app.files.sweep();
    await f.app.db.transaction(async (r) => {
      const record = (await r.file(file.id))!;
      await r.saveFile({ ...record, owner_id: member.id }, "ready");
    });
    const org = f.app.files.organization;
    const tag = await org.createTag(actor, {
      ownerId: member.id,
      name: "portrait",
    });
    expect(await org.fileFilter(actor, { tagIds: [tag.id] })).toMatchObject({
      ownerId: member.id,
    });
    expect(
      await org.batch(actor, "tag", { ids: [file.id], add: [tag.id] }),
    ).toEqual({
      results: [{ id: file.id, accepted: true }],
    });
    await f.app.db.transaction((r) =>
      r.revokeCredential("token", grant.id, session.user.id),
    );
    await expect(org.delete(actor, "tag", tag.id)).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
    await expect(f.app.files.delete(file.id, actor)).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
    await expect(
      f.app.files.detach(file.id, undefined, true, actor),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect((await f.app.db.read((r) => r.file(file.id)))?.status).toBe("ready");
  } finally {
    await f.close();
  }
});
