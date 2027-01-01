import type { Static } from "@sinclair/typebox";
import type { account } from "./contracts/account";
import type { library } from "./contracts/library";
import type { errorResponse } from "./contracts/common";
import type * as admin from "./contracts/administration-schemas";
import type { SiteLocalization } from "./locales";
import type { UserRole } from "./roles";

/** Browser-safe HTTP contracts. No persistence or runtime dependencies. */
export type FileView = Static<typeof library.getFile.response>;
export type FileStatus = FileView["status"];
export type ProcessingResult = import("@picloom/plugin-sdk").PostSaveStepResult;
export type UploadProfileView = Extract<
  Static<typeof library.listUploadProfiles.response>[number],
  { enabled: boolean }
>;
export type ChunkedUploadSession = Static<typeof library.createUpload.response>;
export interface SiteSettings extends SiteLocalization {
  siteLogoUrl: string;
  siteFaviconUrl: string;
}
export type ClientSettings = Static<typeof account.getClientSettings.response>;
export type SessionView = Static<typeof account.getSession.response>;
export const TOKEN_PROFILE_LIMIT = 100;
export const USER_PROFILE_LIMIT = 1000;
export const TOKEN_SCOPES = [
  "files:upload",
  "files:read",
  "files:process",
  "files:organize",
  "files:delete",
] as const;
export type TokenScope = (typeof TOKEN_SCOPES)[number];
/** Personal scopes stay separate so selecting all legacy scopes never grants site access. */
export const SITE_SCOPES = [
  "site:files",
  "site:processing",
  "site:configuration",
  "site:plugins",
  "site:themes",
  "site:users",
  "site:settings",
  "site:operations",
  "site:backups",
  "site:secrets",
] as const;
export type SiteScope = (typeof SITE_SCOPES)[number];
export type ApiTokenScope = TokenScope | SiteScope;
const adminScopes = SITE_SCOPES.filter(
  (scope) =>
    scope !== "site:plugins" &&
    scope !== "site:themes" &&
    scope !== "site:backups",
);
export function siteScopesFor(role: UserRole): readonly SiteScope[] {
  return role === "owner" ? SITE_SCOPES : role === "admin" ? adminScopes : [];
}
export type TokenView = Static<typeof account.listTokens.response>[number];
export type UploadResult = Static<typeof library.uploadFile.response>;
export type ErrorResponse = Static<typeof errorResponse>;
export type ErrorDetails = NonNullable<ErrorResponse["error"]["details"]>;
/** Null imageOrigin follows the site origin. */
export type DeliverySettings = Static<typeof account.getSettings.response>;
export type SystemStatistics = Static<typeof account.getStatistics.response>;
export type SystemStatus = Static<typeof account.getStatus.response>;
export type LocalUsage = SystemStatus["local"];
export type BatchDeleteResult = Static<
  typeof library.batchDeleteFiles.response
>;
export type UserView = Static<
  typeof account.listUsers.response
>["items"][number];
export type UploadDefaults = Static<typeof library.getUploadDefaults.response>;
export type CleanupJobView = Static<typeof admin.cleanupJob>;
export type CleanupPreview = Static<typeof admin.cleanupPreview>;
export type CleanupDetail = Static<typeof admin.cleanupDetail>;
export type RemovalInput = Static<typeof library.detachFile.body>;
export type BatchRemovalInput = Static<typeof library.batchDetachFiles.body>;
export type SourceCleanupInput = Static<typeof admin.cleanupInput>;
