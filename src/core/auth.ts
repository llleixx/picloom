import {
  SITE_SCOPES,
  TOKEN_PROFILE_LIMIT,
  TOKEN_SCOPES,
  USER_PROFILE_LIMIT,
  siteScopesFor,
  type ApiTokenScope,
  type SiteScope,
  type TokenScope,
} from "../../shared/api";
import { isSiteAdmin, canManageUser } from "../../shared/roles";
import {
  randomBytes,
  createHash,
  createHmac,
  timingSafeEqual,
} from "node:crypto";
import { AppError, detailedError, requireValue } from "./errors";
import {
  entity,
  type Persistence,
  type User,
  type Credential,
  type Repositories,
  type Profile,
  type FileRecord,
} from "../persistence/port";
import type { Settings } from "../config";
export interface Identity {
  user: User;
  credential: Credential;
  kind: "session" | "token";
  hash: string;
}
export type UploadIdentity =
  Identity | { ownerId: string | null; sourceTokenId: string | null } | null;
export const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const normalize = (name: string) => name.trim().toLowerCase();
type Principal = Pick<Identity, "kind" | "user" | "credential">;

export function hasSiteAccess(identity: Principal | null, scope: SiteScope) {
  return (
    identity !== null &&
    siteScopesFor(identity.user.role).includes(scope) &&
    (identity.kind === "session" ||
      identity.credential.scopes?.includes(scope) === true)
  );
}

export function hasFileAccess(identity: Principal | null, scope: TokenScope) {
  return (
    identity?.kind === "session" ||
    identity?.credential.scopes?.includes(scope) === true ||
    (hasSiteAccess(identity, "site:files") &&
      (scope !== "files:process" || hasSiteAccess(identity, "site:processing")))
  );
}

// Check against the live user both at issuance and when a saved token is reused.
function checkTokenRole(user: User, credential: Credential) {
  const allowed: readonly ApiTokenScope[] = [
    ...TOKEN_SCOPES,
    ...siteScopesFor(user.role),
  ];
  if (
    !credential.scopes?.length ||
    credential.scopes.some((scope) => !allowed.includes(scope))
  )
    throw new AppError(
      "FORBIDDEN",
      "Token scope not allowed for this role",
      403,
    );
}

function requireSiteAccess(identity: Identity, scope: SiteScope) {
  if (!hasSiteAccess(identity, scope))
    throw new AppError("FORBIDDEN", "Site permission required", 403);
}

export class InvalidSession extends AppError {
  constructor() {
    super("UNAUTHORIZED", "Authentication required", 401, undefined, {
      reason: "SESSION_INVALID",
    });
  }
}

export async function verifyCredential(
  r: Repositories,
  kind: Identity["kind"],
  digest: string,
  ...scopes: TokenScope[]
): Promise<Identity> {
  const cred = await r.credential(kind, digest);
  const user = cred ? await r.user(cred.user_id) : null;
  if (
    !cred ||
    !user ||
    cred.revoked_at !== null ||
    (cred.expires_at !== null && cred.expires_at <= Date.now()) ||
    (kind === "session" && cred.auth_version !== user.auth_version) ||
    user.status !== "active"
  ) {
    if (kind === "session") throw new InvalidSession();
    throw new AppError("UNAUTHORIZED", "Authentication required", 401);
  }
  const identity = { user, credential: cred, kind, hash: digest };
  if (kind === "token") {
    checkTokenRole(user, cred);
    if (scopes.some((scope) => !hasFileAccess(identity, scope)))
      throw new AppError("FORBIDDEN", "Token scope required", 403);
  }
  return identity;
}

/** Refresh privileges inside the write transaction, after any queue or I/O wait. */
export async function verifySiteAccess(
  r: Repositories,
  actor: Identity,
  scope: SiteScope,
) {
  const current = await verifyCredential(r, actor.kind, actor.hash);
  requireSiteAccess(current, scope);
  return current;
}

export class Auth {
  private rate = new Map<string, { count: number; until: number }>();
  constructor(
    private db: Persistence,
    private config: Settings,
  ) {}
  async initializeOnStartup(
    password?: string,
    username?: string,
  ): Promise<string | null> {
    if (await this.db.read((r) => r.userCount())) return null;
    const name = normalize(username ?? "") || "admin";
    if (!/^[a-z0-9_.-]{1,64}$/.test(name))
      throw new AppError(
        "INVALID_INPUT",
        "Initial Owner username must contain 1–64 letters, digits, underscores, dots or hyphens",
      );
    const generated = !password;
    const value = password || randomBytes(24).toString("base64url");
    const created = await this.initialize(name, value);
    return created && generated ? value : null;
  }
  async initialize(username: string, password: string) {
    if (!username.trim() || password.length < 6)
      throw new AppError(
        "INVALID_INPUT",
        "Username and password of at least 6 characters required",
      );
    const encoded = await Bun.password.hash(password, {
      algorithm: "argon2id",
    });
    return this.db.transaction(async (r) => {
      if (await r.userCount()) return false;
      await r.insertUser({
        ...entity(),
        username: normalize(username),
        password_hash: encoded,
        role: "owner",
        status: "active",
        max_upload_bytes: null,
        daily_upload_limit: null,
        default_upload_profile_id: null,
        auth_version: 1,
      });
      return true;
    });
  }
  async login(username: string, password: string, client: string) {
    const now = Date.now();
    for (const [k, v] of this.rate) if (v.until <= now) this.rate.delete(k);
    if (this.rate.size >= 1000 && !this.rate.has(client))
      throw new AppError("RATE_LIMIT", "Try again later", 429);
    const bucket = this.rate.get(client) ?? { count: 0, until: now + 60000 };
    this.rate.set(client, bucket);
    if (++bucket.count > 10)
      throw new AppError("RATE_LIMIT", "Try again later", 429);
    const user = await this.db.read((r) => r.userByName(normalize(username)));
    if (
      !user ||
      user.status !== "active" ||
      !(await Bun.password.verify(password, user.password_hash))
    )
      throw new AppError("UNAUTHORIZED", "Invalid login", 401);
    const secret = randomBytes(32).toString("base64url");
    const cred: Credential = {
      ...entity(),
      user_id: user.id,
      token_hash: hash(secret),
      auth_version: user.auth_version,
      expires_at: now + 7 * 86400000,
      revoked_at: null,
    };
    await this.db.transaction(async (r) => {
      const current = requireValue(await r.user(user.id));
      if (
        current.auth_version !== user.auth_version ||
        current.status !== "active"
      )
        throw new AppError("UNAUTHORIZED", "Account changed", 401);
      await r.insertCredential("session", cred);
    });
    return { secret, user };
  }
  readonly verify = verifyCredential;
  async authenticate(req: Request, access: boolean | TokenScope[] = false) {
    const identity = await this.readIdentity(req, access);
    if (!identity)
      throw new AppError("UNAUTHORIZED", "Authentication required", 401);
    return identity;
  }
  // Only an absent credential is anonymous. Invalid credentials always fail.
  private async readIdentity(req: Request, access: boolean | TokenScope[]) {
    const bearer = req.headers.get("authorization");
    const kind = bearer === null ? "session" : "token";
    const secret =
      bearer === null
        ? req.headers
            .get("cookie")
            ?.match(/(?:^|;\s*)session=([^;]*)/)?.[1]
            ?.trim()
        : bearer.match(/^Bearer ([A-Za-z0-9_-]+)$/)?.[1];
    if (kind === "session") {
      if (secret === undefined) return null;
      if (!secret) throw new InvalidSession();
    }
    if (!secret)
      throw new AppError("UNAUTHORIZED", "Authentication required", 401);
    if (access === true && kind === "token")
      throw new AppError("FORBIDDEN", "Session required", 403);
    const identity = await this.db.read((r) =>
      this.verify(
        r,
        kind,
        hash(secret),
        ...(Array.isArray(access) ? access : []),
      ),
    );
    if (kind === "session" && !["GET", "HEAD"].includes(req.method)) {
      const actual = req.headers.get("x-csrf-token") ?? "";
      const expected = this.csrf(identity.hash);
      if (
        actual.length !== expected.length ||
        !timingSafeEqual(Buffer.from(actual), Buffer.from(expected))
      )
        throw new AppError("CSRF", "Invalid CSRF token", 403);
    }
    return identity;
  }
  async logout(req: Request) {
    let identity;
    try {
      identity = await this.readIdentity(req, true);
    } catch (error) {
      if (error instanceof InvalidSession) return;
      throw error;
    }
    if (identity)
      await this.db.transaction((r) =>
        r.revokeCredential("session", identity.credential.id, identity.user.id),
      );
  }
  csrf(digest: string) {
    return createHmac("sha256", Buffer.from(this.config.encryptionKey, "hex"))
      .update("csrf:" + digest)
      .digest("hex");
  }
  cookie(secret: string, clear = false, requestOrigin = "") {
    return `session=${secret}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${clear ? 0 : 604800}${(this.config.origin ? this.config.secureCookie : requestOrigin.startsWith("https://")) ? "; Secure" : ""}`;
  }
  uploadOwner(identity: UploadIdentity) {
    return identity && "user" in identity
      ? {
          ownerId: identity.user.id,
          sourceTokenId:
            identity.kind === "token" ? identity.credential.id : null,
        }
      : (identity ?? { ownerId: null, sourceTokenId: null });
  }
  async optionalUpload(req: Request) {
    // An open page can still be uploading as a user after its cookie expires.
    if (req.method === "POST" && req.headers.has("x-csrf-token"))
      return this.authenticate(req, ["files:upload"]);
    return this.readIdentity(
      req,
      req.method === "GET" ? false : ["files:upload"],
    );
  }
  readonly requireAdmin = requireSiteAccess;
  assertFile(identity: Identity, file: FileRecord) {
    if (
      file.owner_id !== identity.user.id &&
      !hasSiteAccess(identity, "site:files")
    )
      throw new AppError("NOT_FOUND", "File not found", 404);
  }
  private async readableProfiles(
    r: Repositories,
    identity: Identity | null,
    profiles: Profile[],
  ) {
    // An upload allowlist limits uploads, not configuration management.
    if (hasSiteAccess(identity, "site:configuration")) return profiles;
    if (identity && !hasFileAccess(identity, "files:upload")) return [];
    const grants = identity ? await r.userProfiles(identity.user.id) : [];
    return profiles.filter(
      (p) =>
        (isSiteAdmin(identity?.user.role) ||
          p.allow_guest_upload ||
          grants.includes(p.id)) &&
        (identity?.kind !== "token" ||
          identity.credential.allowed_profile_ids == null ||
          identity.credential.allowed_profile_ids.includes(p.id)),
    );
  }
  private async profileReader(
    r: Repositories,
    identity: Identity | null,
    list: boolean,
  ) {
    if (!identity) return null;
    const current = await this.verify(r, identity.kind, identity.hash);
    if (
      !hasFileAccess(current, "files:upload") &&
      !hasSiteAccess(current, "site:configuration") &&
      !(list && hasSiteAccess(current, "site:users"))
    )
      throw new AppError("FORBIDDEN", "Upload profile access required", 403);
    return current;
  }
  async allowedProfiles(identity: Identity | null) {
    return this.db.read(async (r) => {
      const current = await this.profileReader(r, identity, true);
      const profiles = await r.profiles();
      const readable = await this.readableProfiles(r, current, profiles);
      if (
        !hasSiteAccess(current, "site:users") ||
        readable.length === profiles.length
      )
        return readable;
      // User management only needs names for profiles outside the upload grant.
      const full = new Set(readable);
      return profiles.map((p) =>
        full.has(p) ? p : { id: p.id, name: p.name },
      );
    });
  }
  async uploadDefaults(
    identity: Identity | null,
  ): Promise<import("../../shared/api").UploadDefaults> {
    return this.db.read(async (r) => {
      const current = await this.profileReader(r, identity, false);
      const profiles = await r.profiles();
      const visible = await this.readableProfiles(r, current, profiles);
      const site = profiles.find((p) => p.is_default);
      const userDefaultProfileId =
        current?.user.default_upload_profile_id ?? null;
      return {
        userDefaultProfileId,
        siteDefaultProfileId: visible.find((p) => p.is_default)?.id ?? null,
        defaultProfileId: userDefaultProfileId ?? site?.id ?? null,
      };
    });
  }
  async resolveUploadProfile(
    value: unknown,
    identity: Identity | null,
  ): Promise<string> {
    if (value !== undefined) {
      if (typeof value !== "string" || !value.trim())
        throw new AppError("INVALID_INPUT", "Expected a non-empty profileId");
      await this.authorizeUpload(identity, value);
      return value;
    }
    const id = (await this.uploadDefaults(identity)).defaultProfileId;
    if (!id)
      throw new AppError(
        "DEFAULT_PROFILE_REQUIRED",
        "Select an upload profile",
        400,
      );
    await this.authorizeUpload(identity, id);
    return id;
  }
  async setDefaultProfile(identity: Identity, value: unknown, site = false) {
    if (value !== null && (typeof value !== "string" || !value.trim()))
      throw new AppError("INVALID_INPUT", "Expected profileId or null");
    await this.db.transaction(async (r) => {
      const current = await this.verify(r, identity.kind, identity.hash);
      if (site || current.kind === "token")
        this.requireAdmin(current, "site:configuration");
      if (value !== null) {
        const profile = await r.profile(value as string);
        if (!profile?.enabled)
          throw new AppError("INVALID_INPUT", "Upload profile unavailable");
        // A configuration token can select an enabled default without uploading.
        if (!hasSiteAccess(current, "site:configuration"))
          await this.authorizeUpload(current, profile.id, r);
      }
      if (site) await r.setSiteDefaultProfile(value as string | null);
      else
        await r.setUserDefaultProfile(current.user.id, value as string | null);
    });
  }
  async authorizeUpload(
    identity: UploadIdentity,
    profileId: string,
    repositories?: Repositories,
  ): Promise<void> {
    const check = async (r: Repositories) => {
      const current =
        identity && "user" in identity
          ? await this.verify(r, identity.kind, identity.hash, "files:upload")
          : null;
      const source = this.uploadOwner(current ?? identity);
      const profile = await r.profile(profileId);
      if (!profile)
        throw new AppError("FORBIDDEN", "Upload profile unavailable", 403);
      if (source.ownerId === null) {
        if (!profile.allow_guest_upload)
          throw new AppError("FORBIDDEN", "Guest uploads are not allowed", 403);
        return;
      }
      const user = current?.user ?? (await r.user(source.ownerId));
      if (!user || user.status !== "active")
        throw new AppError("FORBIDDEN", "Account unavailable", 403);
      if (
        !isSiteAdmin(user.role) &&
        !profile.allow_guest_upload &&
        !(await r.userProfiles(user.id)).includes(profileId)
      )
        throw new AppError("FORBIDDEN", "Upload profile not allowed", 403);
      if (source.sourceTokenId !== null) {
        // Chunk completion only retains IDs. Apply the same role and file grants
        // as a live request before accepting more data for this profile.
        const token =
          current?.credential ?? (await r.tokenById(source.sourceTokenId));
        if (!token)
          throw new AppError("FORBIDDEN", "API token unavailable", 403);
        if (!current) {
          checkTokenRole(user, token);
          if (
            token.user_id !== user.id ||
            token.revoked_at !== null ||
            (token.expires_at !== null && token.expires_at <= Date.now()) ||
            !hasFileAccess(
              { user, credential: token, kind: "token" },
              "files:upload",
            )
          )
            throw new AppError("FORBIDDEN", "API token unavailable", 403);
        }
        if (
          token.allowed_profile_ids !== null &&
          token.allowed_profile_ids !== undefined &&
          !token.allowed_profile_ids.includes(profileId)
        )
          throw new AppError(
            "FORBIDDEN",
            "Token cannot use this upload profile",
            403,
          );
      }
    };
    return repositories ? check(repositories) : this.db.read(check);
  }
  async uploadLimits(identity: UploadIdentity, repositories?: Repositories) {
    const owner = this.uploadOwner(identity).ownerId;
    const read = async (r: Repositories) => {
      const user = owner ? requireValue(await r.user(owner)) : null;
      return {
        maxBytes: Math.min(
          this.config.maxUploadBytes,
          (user ? user.max_upload_bytes : this.config.guestMaxUploadBytes) ??
            Infinity,
        ),
        daily:
          (user
            ? user.daily_upload_limit
            : this.config.guestDailyUploadLimit) ?? null,
      };
    };
    return repositories ? read(repositories) : this.db.read(read);
  }
  async checkUploadQuota(
    identity: UploadIdentity,
    size: number,
    guestIp: string | null,
  ) {
    return this.db.read(async (r) => {
      const limits = await this.uploadLimits(identity, r);
      if (size > limits.maxBytes)
        throw detailedError(
          "TOO_LARGE",
          `File size (${size} B) exceeds upload limit (${limits.maxBytes} B)`,
          413,
          { size, limit: limits.maxBytes },
        );
      const owner = this.uploadOwner(identity).ownerId;
      if (!owner && !guestIp)
        throw new AppError("INVALID_INPUT", "Guest IP is required");
      const subject = owner ? "u:" + owner : "g:" + guestIp;
      const day = new Date().toISOString().slice(0, 10);
      const allowed =
        limits.daily === null ||
        (await r.dailyUploadCount(subject, day)) < limits.daily;
      if (!allowed)
        throw new AppError(
          "DAILY_UPLOAD_LIMIT",
          "Daily upload limit reached",
          429,
        );
    });
  }
  async recordSuccessfulUpload(
    identity: UploadIdentity,
    guestIp: string | null,
    r: Repositories,
  ) {
    const owner = this.uploadOwner(identity).ownerId;
    if (owner && !(await r.user(owner))) return;
    await r.recordSuccessfulUpload(
      owner ? "u:" + owner : "g:" + guestIp,
      new Date().toISOString().slice(0, 10),
    );
  }
  async listUsers(limit: number, offset: number, q = "", status = "") {
    return this.db.read(async (r) => {
      const users = await r.users(limit, offset, q, status);
      const profiles = await r.profilesForUsers(users.map((u) => u.id));
      return {
        items: users.map((u) => ({
          id: u.id,
          username: u.username,
          maxUploadBytes: u.max_upload_bytes,
          dailyUploadLimit: u.daily_upload_limit,
          role: u.role,
          status: u.status,
          createdAt: u.created_at,
          profileIds: profiles.get(u.id) ?? [],
        })),
        total: await r.countUsers(q, status),
      };
    });
  }
  private assertManageUser(
    actor: Identity,
    target: User | null,
    role?: User["role"],
  ) {
    if (target?.role === "owner")
      throw new AppError(
        "FORBIDDEN",
        "Owner account is managed from Account settings",
        403,
      );
    if (
      actor.user.role === "admin" &&
      ((target && !canManageUser(actor.user.role, target.role)) ||
        (role && role !== "member"))
    )
      throw new AppError(
        "FORBIDDEN",
        "Administrators can only manage members",
        403,
      );
  }
  async saveUser(actor: Identity, input: Record<string, unknown>, id?: string) {
    this.requireAdmin(actor, "site:users");
    const role = input.role;
    let { status, profileIds, maxUploadBytes, dailyUploadLimit } = input;
    if (!id) {
      status ??= "active";
      profileIds ??= [];
      maxUploadBytes ??= null;
      dailyUploadLimit ??= null;
    }
    if (
      (role !== "admin" && role !== "member") ||
      (status !== "active" && status !== "disabled") ||
      !Array.isArray(profileIds) ||
      profileIds.length > USER_PROFILE_LIMIT ||
      profileIds.some((x) => typeof x !== "string") ||
      new Set(profileIds).size !== profileIds.length
    )
      throw new AppError("INVALID_INPUT", "Invalid user settings");
    if (
      (maxUploadBytes !== null &&
        (typeof maxUploadBytes !== "number" ||
          !Number.isSafeInteger(maxUploadBytes) ||
          maxUploadBytes <= 0)) ||
      (dailyUploadLimit !== null &&
        (typeof dailyUploadLimit !== "number" ||
          !Number.isSafeInteger(dailyUploadLimit) ||
          dailyUploadLimit < 0))
    )
      throw new AppError("INVALID_INPUT", "Invalid upload limits");
    let password: string | undefined;
    if (!id) {
      if (
        typeof input.username !== "string" ||
        !/^[a-zA-Z0-9_.-]{1,64}$/.test(input.username.trim()) ||
        typeof input.password !== "string" ||
        input.password.length < 6
      )
        throw new AppError(
          "INVALID_INPUT",
          "Use a valid username and password of at least 6 characters",
        );
      password = await Bun.password.hash(input.password, {
        algorithm: "argon2id",
      });
    }
    return this.db.transaction(async (r) => {
      const current = await verifySiteAccess(r, actor, "site:users");
      const previous = id ? requireValue(await r.user(id)) : null;
      this.assertManageUser(current, previous, role);
      for (const profile of profileIds)
        if (!(await r.profile(profile)))
          throw new AppError("INVALID_INPUT", "Upload profile not found");
      const user = previous ?? {
        ...entity(),
        username: normalize(input.username as string),
        password_hash: password!,
        role,
        status,
        max_upload_bytes: null,
        daily_upload_limit: null,
        default_upload_profile_id: null,
        auth_version: 1,
      };
      if (previous) await r.updateUser(user.id, role, status);
      else await r.insertUser(user);
      await r.setUserUploadLimits(user.id, maxUploadBytes, dailyUploadLimit);
      if (status === "disabled") await r.revokeUserCredentials(user.id);
      await r.replaceUserProfiles(user.id, role === "admin" ? [] : profileIds);
      return { id: user.id };
    });
  }
  async deleteUser(actor: Identity, id: string) {
    this.requireAdmin(actor, "site:users");
    await this.db.transaction(async (r) => {
      const current = await verifySiteAccess(r, actor, "site:users");
      const target = requireValue(await r.user(id));
      this.assertManageUser(current, target);
      await r.deleteUser(id);
    });
  }
  private async encodePassword(password: string) {
    if (password.length < 6)
      throw new AppError(
        "INVALID_INPUT",
        "Password must contain at least 6 characters",
      );
    return Bun.password.hash(password, { algorithm: "argon2id" });
  }
  async recoverOwnerPassword(password: string) {
    const encoded = await this.encodePassword(password);
    return this.db.transaction(async (r) => {
      const owners = await r.owners();
      if (owners.length !== 1)
        throw new AppError(
          "INVALID_INPUT",
          "Expected exactly one Owner account",
        );
      const owner = owners[0]!;
      await r.changePassword(owner.id, owner.auth_version, encoded);
      return owner.username;
    });
  }
  async resetPassword(actor: Identity, id: string, password: string) {
    this.requireAdmin(actor, "site:users");
    const encoded = await this.encodePassword(password);
    await this.db.transaction(async (r) => {
      const current = await verifySiteAccess(r, actor, "site:users");
      const user = requireValue(await r.user(id));
      this.assertManageUser(current, user);
      await r.changePassword(id, user.auth_version, encoded);
    });
  }
  async token(
    identity: Identity,
    name: string,
    expiresAt: unknown = Date.now() + 90 * 86400000,
    profileIds: unknown = null,
    requestedScopes: unknown = ["files:upload"],
  ) {
    if (identity.kind !== "session")
      throw new AppError("FORBIDDEN", "Session required", 403);
    if (!Array.isArray(requestedScopes) || !requestedScopes.length)
      throw new AppError("INVALID_INPUT", "Select at least one token scope");
    const scopes = [...TOKEN_SCOPES, ...SITE_SCOPES].filter((scope) =>
      requestedScopes.includes(scope),
    );
    if (scopes.length !== requestedScopes.length)
      throw new AppError("INVALID_INPUT", "Unknown or duplicate token scope");
    if (
      scopes.includes("site:files") &&
      TOKEN_SCOPES.some((scope) => scopes.includes(scope))
    )
      throw new AppError(
        "INVALID_INPUT",
        "Site file management already includes personal file scopes",
      );
    if (
      scopes.includes("site:secrets") &&
      !scopes.includes("site:configuration")
    )
      throw new AppError(
        "INVALID_INPUT",
        "Reading secrets requires site:configuration",
      );
    if (profileIds !== null && !scopes.includes("files:upload"))
      throw new AppError(
        "INVALID_INPUT",
        "Upload profiles require files:upload",
      );
    if (
      expiresAt !== null &&
      (typeof expiresAt !== "number" ||
        !Number.isSafeInteger(expiresAt) ||
        expiresAt <= Date.now() ||
        expiresAt > 8640000000000000)
    )
      throw new AppError(
        "INVALID_INPUT",
        "Expiration must be a future UTC timestamp",
      );
    if (
      profileIds !== null &&
      (!Array.isArray(profileIds) ||
        !profileIds.length ||
        profileIds.length > TOKEN_PROFILE_LIMIT ||
        profileIds.some((id) => typeof id !== "string") ||
        new Set(profileIds).size !== profileIds.length)
    )
      throw new AppError(
        "INVALID_INPUT",
        "Select one or more distinct upload profiles",
      );
    if (!name.trim() || name.length > 100)
      throw new AppError("INVALID_INPUT", "Invalid token name");
    const secret = randomBytes(32).toString("base64url");
    const value: Credential = {
      ...entity(),
      user_id: identity.user.id,
      token_hash: hash(secret),
      expires_at: expiresAt,
      scopes,
      allowed_profile_ids: profileIds as string[] | null,
      revoked_at: null,
      name,
      token_hint: secret.slice(-6),
    };
    await this.db.transaction(async (r) => {
      const current = await this.verify(r, identity.kind, identity.hash);
      checkTokenRole(current.user, value);
      for (const id of value.allowed_profile_ids ?? []) {
        if (!(await r.profile(id)))
          throw new AppError("INVALID_INPUT", "Upload profile not found");
        await this.authorizeUpload(current, id, r);
      }
      await r.insertCredential("token", value);
    });
    return { id: value.id, token: secret, expiresAt: value.expires_at };
  }
  async password(identity: Identity, oldPassword: string, password: string) {
    if (identity.kind !== "session")
      throw new AppError("FORBIDDEN", "Session required", 403);
    const value = await this.encodePassword(password);
    if (!(await Bun.password.verify(oldPassword, identity.user.password_hash)))
      throw new AppError("INCORRECT_PASSWORD", "Incorrect password", 400);
    await this.db.transaction(async (r) => {
      await this.verify(r, identity.kind, identity.hash);
      await r.changePassword(
        identity.user.id,
        identity.user.auth_version,
        value,
      );
    });
  }
}
