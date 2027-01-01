import { Type as T } from "@sinclair/typebox";
import {
  SITE_SCOPES,
  TOKEN_PROFILE_LIMIT,
  TOKEN_SCOPES,
  USER_PROFILE_LIMIT,
} from "../api";
import { runtimeKeys } from "../runtime-settings";
import { supportedLocales } from "../locales";
import type { Contract } from "./contract";
import {
  str,
  strings,
  int,
  bool,
  opt,
  nullable,
  choices,
  id,
  ok,
  page,
  user,
} from "./common";

export const siteFileScopeDescription =
  "site:files grants all personal file scopes except files:process. Together, site:files and site:processing also grant files:process.";
const scopeList = T.Array(choices([...TOKEN_SCOPES, ...SITE_SCOPES]), {
  minItems: 1,
  uniqueItems: true,
});
const credentials = { username: str, password: str };
const expiry = nullable(int);
const editableRole = choices(["admin", "member"]);
const userStatus = choices(["active", "disabled"]);
const assignedProfiles = T.Array(str, {
  maxItems: USER_PROFILE_LIMIT,
  uniqueItems: true,
  description:
    "Explicit upload profile grants for a member. Send [] to clear grants or when assigning the admin role. Public profiles remain available.",
});
const userLimits = T.Object({
  maxUploadBytes: T.Union(
    [T.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER }), T.Null()],
    {
      description:
        "Maximum bytes per upload. Set to null to remove the user limit. Site and profile limits still apply.",
    },
  ),
  dailyUploadLimit: T.Union(
    [T.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }), T.Null()],
    {
      description:
        "Maximum successful uploads per UTC day. Set to null to remove this limit or 0 to block uploads.",
    },
  ),
});
const locale = choices(supportedLocales);
const site = {
  enabledLocales: T.Array(locale),
  defaultLocale: locale,
  content: T.Unsafe<import("../locales").SiteLocalization["content"]>(
    T.Record(str, T.Object({ name: opt(str), description: opt(str) })),
  ),
  siteLogoUrl: str,
  siteFaviconUrl: str,
};
const settings = T.Object({
  ...site,
  ...(Object.fromEntries(runtimeKeys.map((key) => [key, int])) as Record<
    (typeof runtimeKeys)[number],
    typeof int
  >),
  guestMaxUploadBytes: nullable(int),
  guestDailyUploadLimit: nullable(int),
  cacheBytes: int,
  cacheTtlMs: int,
  publicOrigin: str,
  trustedProxies: strings,
  imageCacheMaxAge: int,
  imageOrigin: nullable(str),
  blockedImageUrl: str,
  hotlinkEnabled: bool,
  hotlinkAllowedHosts: strings,
  hotlinkAllowEmpty: bool,
});
const status = T.Object({
  database: choices(["sqlite", "postgres"]),
  checkedAt: int,
  uptimeSeconds: T.Number(),
  readyFiles: int,
  originalBytes: int,
  pendingTasks: int,
  runningTasks: int,
  failedTasks: int,
  failures: T.Array(
    T.Object({
      id: str,
      fileId: str,
      logicalKey: str,
      kind: choices(["write", "action", "delete"]),
      error: nullable(str),
      updatedAt: int,
    }),
  ),
  local: T.Object({
    measuredAt: nullable(int),
    calculating: bool,
    diskTotal: nullable(int),
    diskAvailable: nullable(int),
    originals: nullable(int),
    temporary: nullable(int),
    cache: nullable(int),
  }),
});
const statistics = T.Object({
  checkedAt: int,
  days: int,
  readyFiles: int,
  originalBytes: int,
  unknownBytes: int,
  attentionFiles: int,
  trend: T.Array(
    T.Object({
      day: int,
      before: int,
      uploads: int,
      imports: int,
      uploadBytes: int,
      importBytes: int,
      unknownBytes: int,
    }),
  ),
  formats: T.Array(
    T.Object({ mimeType: nullable(str), count: int, bytes: int }),
  ),
  storage: T.Array(
    T.Object({ id: str, name: str, bytes: int, limit: nullable(int) }),
  ),
});
const token = T.Object({
  id: str,
  name: opt(str),
  hint: opt(str),
  expiresAt: expiry,
  revokedAt: expiry,
  scopes: scopeList,
  profileIds: nullable(strings),
});
const users = [["site:users"]] as const;
const operations = [["site:operations"]] as const;
export const account = {
  getOpenApi: {
    method: "GET",
    path: "/api/openapi.json",
    access: "public",
    summary: ["OpenAPI document", "获取 OpenAPI 文档"],
    response: T.Object({
      openapi: str,
      info: T.Object({ title: str, version: str }),
      paths: T.Record(str, T.Unknown()),
    }),
  },
  getPermissions: {
    method: "GET",
    path: "/api/auth/permissions",
    access: "authenticated",
    summary: ["Discover effective permissions", "查询当前身份及有效权限"],
    description:
      "Operations allowed by this credential. Resource, role, state and profile constraints still apply. Excludes operations requiring an upload key.",
    response: T.Object({
      user,
      kind: choices(["session", "token"]),
      scopes: scopeList,
      operationIds: strings,
      expiresAt: expiry,
      profileIds: nullable(strings),
    }),
  },
  login: {
    method: "POST",
    path: "/api/auth/login",
    access: "public",
    summary: ["Sign in with password", "使用密码登录"],
    body: T.Object(credentials),
    response: T.Object({ user }),
  },
  logout: {
    method: "POST",
    path: "/api/auth/logout",
    access: "session",
    summary: ["Sign out", "退出登录"],
    response: ok,
  },
  getSession: {
    method: "GET",
    path: "/api/auth/session",
    access: "session",
    summary: ["Read session and CSRF token", "获取会话和 CSRF 令牌"],
    response: T.Object({ user, csrfToken: str }),
  },
  changePassword: {
    method: "POST",
    path: "/api/auth/password",
    access: "session",
    summary: ["Change own password", "修改本人密码"],
    body: T.Object({ oldPassword: str, password: str }),
    response: ok,
  },
  createToken: {
    method: "POST",
    path: "/api/tokens",
    access: "session",
    summary: ["Issue an API token", "签发 API 令牌"],
    description: `Defaults to files:upload and 90 days. Set expiresAt to null for no expiry. ${siteFileScopeDescription} Do not combine site:files with files:* scopes or a profileIds array. site:secrets requires site:configuration. The token is returned once.`,
    body: T.Object({
      name: str,
      scopes: opt(scopeList),
      expiresAt: opt(expiry),
      profileIds: opt(
        nullable(
          T.Array(str, {
            minItems: 1,
            maxItems: TOKEN_PROFILE_LIMIT,
            uniqueItems: true,
            description:
              "Limit files:upload to these profiles. Omit or send null for all profiles the account may use.",
          }),
        ),
      ),
    }),
    status: 201,
    response: T.Object({ id: str, token: str, expiresAt: expiry }),
  },
  listTokens: {
    method: "GET",
    path: "/api/tokens",
    access: "session",
    summary: ["List own tokens", "列出本人令牌"],
    response: T.Array(token),
  },
  revokeToken: {
    method: "DELETE",
    path: "/api/tokens/{id}",
    access: "session",
    summary: ["Revoke a token", "撤销令牌"],
    response: ok,
  },
  listUsers: {
    method: "GET",
    path: "/api/users",
    access: users,
    summary: ["List users", "查询用户"],
    query: T.Object({
      ...page,
      status: opt(choices(["", "active", "disabled"])),
    }),
    response: T.Object({
      total: int,
      items: T.Array(
        T.Object({
          ...user.properties,
          ...userLimits.properties,
          status: userStatus,
          profileIds: strings,
          createdAt: int,
        }),
      ),
    }),
  },
  createUser: {
    method: "POST",
    path: "/api/users",
    access: users,
    summary: ["Create a user", "创建用户"],
    description:
      "Omit optional settings or send null for active status, no explicit profile grants and no user-specific limits.",
    body: T.Object({
      ...credentials,
      role: editableRole,
      status: opt(nullable(userStatus)),
      profileIds: opt(nullable(assignedProfiles)),
      ...T.Partial(userLimits).properties,
    }),
    status: 201,
    response: id,
  },
  updateUser: {
    method: "PUT",
    path: "/api/users/{id}",
    access: users,
    summary: ["Update a user", "修改用户"],
    description:
      "Replace all user settings. Copy unchanged values from listUsers. Disabling a user revokes their sessions and tokens.",
    body: T.Object({
      role: editableRole,
      status: userStatus,
      profileIds: assignedProfiles,
      ...userLimits.properties,
    }),
    response: id,
  },
  deleteUser: {
    method: "DELETE",
    path: "/api/users/{id}",
    access: users,
    summary: ["Delete a user", "删除用户"],
    response: ok,
  },
  resetPassword: {
    method: "POST",
    path: "/api/users/{id}/password",
    access: users,
    summary: ["Reset a user's password", "重置用户密码"],
    body: T.Object({ password: str }),
    response: ok,
  },
  getClientSettings: {
    method: "GET",
    path: "/api/client-settings",
    access: "public",
    summary: ["Read public client settings", "获取公开客户端设置"],
    response: T.Object({
      ...site,
      uploadConcurrency: int,
      chunkedUpload: T.Object({
        thresholdBytes: int,
        partBytes: int,
        concurrency: int,
      }),
      maxUploadBytes: int,
      maxDimension: int,
      maxPixels: int,
    }),
  },
  getSettings: {
    method: "GET",
    path: "/api/settings",
    access: [["site:settings"]],
    summary: ["Read delivery and site settings", "查看站点和分发设置"],
    response: settings,
  },
  saveSettings: {
    method: "PUT",
    path: "/api/settings",
    access: [["site:settings"]],
    summary: ["Save delivery and site settings", "保存站点和分发设置"],
    validation: "service",
    body: T.Object({
      ...settings.properties,
      siteLogoUrl: opt(str),
      siteFaviconUrl: opt(str),
      blockedImageUrl: opt(str),
      publicOrigin: nullable(str),
    }),
    response: settings,
  },
  getStatus: {
    method: "GET",
    path: "/api/system/status",
    access: operations,
    summary: ["Read system status", "查看系统状态"],
    response: status,
  },
  getStatistics: {
    method: "GET",
    path: "/api/system/statistics",
    access: operations,
    summary: ["Read site statistics", "查看站点统计"],
    query: T.Object({
      boundary: T.Array(int, {
        description:
          "8, 31 or 91 increasing day boundaries in Unix milliseconds",
      }),
    }),
    response: statistics,
  },
  clearCache: {
    method: "POST",
    path: "/api/system/cache/clear",
    access: operations,
    summary: ["Clear the image cache", "清理图片缓存"],
    response: ok,
  },
} as const satisfies Record<string, Contract>;
