import {
  apiRequest,
  type ApiInput,
  type ApiOutput,
  type JsonOperation,
} from "./api-contract";
import { mimeLabels } from "../../../shared/upload-messages";
import { isSiteAdmin } from "../../../shared/roles";
import { t, formatNumber, type MessageKey } from "./i18n";
import { size } from "./utils";
import { QueryClient } from "@tanstack/vue-query";
import { shallowRef, computed } from "vue";
import type {
  ErrorDetails,
  ErrorResponse,
  SessionView,
} from "../../../shared/api";

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: false, staleTime: 15_000 },
    mutations: { retry: false },
  },
});
export const session = shallowRef<SessionView | null>(null);
export const isAdmin = computed(() => isSiteAdmin(session.value?.user.role));
export type DisplayMessage =
  | string
  | Error
  | { key: MessageKey; params?: Record<string, string | number> };
export function messageText(message: DisplayMessage | undefined): string {
  if (message === undefined) return "";
  if (typeof message === "string") return message;
  return message instanceof Error
    ? errorText(message)
    : t(message.key, message.params);
}
export function errorValue(error: unknown): DisplayMessage {
  return error instanceof Error
    ? error
    : { key: "ui.somethingWentWrongTryAgain" };
}
const noticeSource = shallowRef<DisplayMessage>("");
export const notice = computed(() => messageText(noticeSource.value));
let noticeTimer: ReturnType<typeof setTimeout>;
export function notify(message: DisplayMessage) {
  noticeSource.value = message;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => (noticeSource.value = ""), 4000);
}
function formatDetailedMessage(
  code: string,
  details?: ErrorDetails,
): string | null {
  if (!details) return null;
  const num = (key: string) =>
    typeof details[key] === "number" ? (details[key] as number) : undefined;
  const str = (key: string) =>
    typeof details[key] === "string" ? (details[key] as string) : undefined;
  switch (code) {
    case "TOO_LARGE": {
      const limit = num("limit");
      if (limit === undefined) return null;
      const bytes = num("size");
      return bytes !== undefined
        ? t("errors.uploadFileTooLarge", {
            size: size(bytes),
            limit: size(limit),
          })
        : t("errors.uploadFileExceedsLimit", { limit: size(limit) });
    }
    case "PROCESSED_TOO_LARGE": {
      const limit = num("limit");
      if (limit === undefined) return null;
      const bytes = num("size");
      return bytes !== undefined
        ? t("errors.uploadProcessedTooLarge", {
            size: size(bytes),
            limit: size(limit),
          })
        : t("errors.uploadProcessedExceedsLimit", { limit: size(limit) });
    }
    case "STORAGE_FILE_TOO_LARGE": {
      const limit = num("limit");
      if (limit === undefined) return null;
      const bytes = num("size");
      return bytes !== undefined
        ? t("errors.uploadStorageLimit", {
            size: size(bytes),
            limit: size(limit),
          })
        : t("errors.uploadStorageExceedsLimit", { limit: size(limit) });
    }
    case "PIXEL_LIMIT_EXCEEDED": {
      const limit = num("limit");
      if (limit === undefined) return null;
      return t("errors.uploadPixelLimit", {
        limit: formatNumber(limit / 1_000_000, {
          maximumFractionDigits: limit < 10_000 ? 6 : 2,
        }),
      });
    }
    case "DIMENSION_LIMIT_EXCEEDED": {
      const width = num("width"),
        height = num("height"),
        limit = num("limit");
      if (width === undefined || height === undefined || limit === undefined)
        return null;
      return t("errors.uploadDimensionLimit", {
        width: formatNumber(width),
        height: formatNumber(height),
        limit: formatNumber(limit),
      });
    }
    case "FORMAT_NOT_ALLOWED": {
      const mimeType = str("mimeType");
      if (!mimeType) return null;
      return t("errors.uploadMimeNotAllowed", {
        format:
          mimeLabels[mimeType] ??
          mimeType.replace(/^image\//, "").toUpperCase(),
      });
    }
    default:
      return null;
  }
}
export class ApiError extends Error {
  constructor(
    public code: string,
    message: string,
    public requestId = "",
    public status = 0,
    public fields: Array<{ path: string; message: string }> = [],
    public details?: ErrorDetails,
  ) {
    super();
    // Preserve unknown/custom text; translate recognized codes when displayed.
    Object.defineProperty(this, "message", {
      configurable: true,
      get: () =>
        formatDetailedMessage(code, details) ??
        (Object.hasOwn(messages, code)
          ? t(messages[code]!)
          : code === "HTTP_ERROR"
            ? t("errors.httpStatus", { status })
            : message),
    });
  }
}
const messages: Record<string, MessageKey> = {
  REQUEST_NETWORK: "ui.cannotReachTheServerTryAgain",
  NETWORK: "ui.connectionLostCheckImagesBeforeUploadingAgain",
  LOGIN_FAILED: "ui.incorrectUsernameOrPassword",
  BACKUP_INVALID: "backup.invalid",
  BACKUP_FAILED: "backup.failed",
  BACKUP_SOURCE: "backup.source",
  BACKUP_LIMIT: "backup.limit",
  MAINTENANCE: "backup.maintenance",
  SOURCE_IN_USE: "cleanup.groups",
  LAST_REPLICA: "replicas.lastError",
  REMOTE_IMAGE_FAILED: "errors.remoteImageFailed",
  REMOTE_IMAGE_HTTP: "errors.remoteImageHttp",
  IMPORT_UNSUPPORTED: "errors.importUnsupported",
  INVALID_CURSOR: "errors.invalidCursor",
  UPLOAD_EXPIRED: "errors.uploadExpired",
  UPLOAD_CLOSED: "errors.uploadClosed",
  TEMP_CAPACITY: "errors.temporaryFull",
  UPLOAD_CAPACITY: "errors.uploadCapacity",
  UNAUTHORIZED: "ui.sessionExpiredSignInAgain",
  INCORRECT_PASSWORD: "ui.currentPasswordIsIncorrect",
  CSRF: "ui.requestVerificationFailedRefreshAndTryAgain",
  HOTLINK_DENIED: "errors.hotlinkDenied",
  FORBIDDEN: "ui.permissionDenied",
  DAILY_UPLOAD_LIMIT: "limits.reached",
  EMPTY_FILE: "errors.uploadEmpty",
  TOO_LARGE: "ui.fileIsEmptyOrExceedsTheUpload",
  PROCESSED_TOO_LARGE: "errors.uploadProcessedTooLargeBase",
  STORAGE_FILE_TOO_LARGE: "errors.uploadStorageLimitBase",
  INVALID_IMAGE: "errors.uploadCorruptImage",
  UNSUPPORTED_IMAGE_FORMAT: "errors.uploadUnsupportedFormat",
  PIXEL_LIMIT_EXCEEDED: "errors.uploadPixelLimitBase",
  DIMENSION_LIMIT_EXCEEDED: "errors.uploadDimensionLimitBase",
  FORMAT_NOT_ALLOWED: "errors.uploadFormatNotAllowedBase",
  RATE_LIMIT: "ui.tooManyRequestsTryAgainLater",
  UNSUPPORTED: "ui.unsupportedOperationAnimationOrTransparencyMayNot",
  INVALID_PARAMS: "ui.invalidParametersOrProcessingLimitExceeded",
  NOT_FOUND: "ui.notFound",
  PLUGIN_ERROR: "ui.pluginFailedTryAgain",
  INTERNAL: "ui.serverErrorTryAgain",
  CONFIG_INVALID: "ui.invalidConfiguration",
  NEW_INSTANCE_REQUIRED: "ui.storageLocationIsFixedCreateANew",
  INSTANCE_UNAVAILABLE:
    "ui.pluginUnavailableCheckSettingsOrRetryInitialization",
  DEFAULT_PROFILE_REQUIRED: "profiles.required",
  PIPELINE_MISSING: "errors.pipeline_missing",
  BUSY: "errors.busy",
  REPLACEMENT_BUSY: "images.replaceBusy",
  CONFLICT: "errors.conflict",
  DISABLED: "errors.disabled",
  INVALID_INPUT: "errors.invalid_input",
  INVALID_PATH: "errors.invalid_path",
  INVALID_PREFIX: "errors.invalid_prefix",
  INVALID_WEIGHT: "errors.invalid_weight",
  NO_PROCESSOR: "errors.no_processor",
  ORIGIN: "errors.origin",
  PLUGIN_BUILTIN: "errors.plugin_builtin",
  PLUGIN_CONFIRMATION_REQUIRED: "errors.plugin_confirmation_required",
  PLUGIN_INVALID: "errors.plugin_invalid",
  PLUGIN_PACKAGE_INVALID: "errors.plugin_package_invalid",
  PLUGIN_STAGE_EXPIRED: "errors.plugin_stage_expired",
  PLUGIN_STAGE_LIMIT: "errors.plugin_stage_limit",
  PLUGIN_VERSION: "errors.plugin_version",
  THEME_BUILTIN: "errors.theme_builtin",
  THEME_CONFIRMATION_REQUIRED: "errors.theme_confirmation_required",
  THEME_INVALID: "errors.theme_invalid",
  THEME_PACKAGE_INVALID: "errors.theme_package_invalid",
  THEME_STAGE_EXPIRED: "errors.plugin_stage_expired",
  THEME_STAGE_LIMIT: "errors.plugin_stage_limit",
  PROFILE_CHANGED: "errors.profile_changed",
  PROFILE_CLOSING: "errors.profile_closing",
  REJECTED: "errors.rejected",
  STORAGE_CAPACITY_EXCEEDED: "errors.storage_capacity_exceeded",
  STORAGE_UNAVAILABLE: "errors.storage_unavailable",
  REPAIR_SOURCE_MISSING: "errors.repairSourceMissing",
  TEMP_MISSING: "errors.temp_missing",
  UNAVAILABLE: "errors.unavailable",
  WRITE_FAILED: "errors.write_failed",
  DELETE_FAILED: "errors.delete_failed",
  ACTION_FAILED: "errors.action_failed",
  PROCESSING_LIMIT: "manual.limitReached",
  PROCESSING_CHANGED: "manual.changed",
  PREVIEW_EXPIRED: "manual.expired",
  PROCESSING_INTERRUPTED: "manual.interrupted",
  PROCESSING_RESULT_INVALID: "errors.processing_result_invalid",
  PLUGIN_INVALID_CONFIG: "errors.plugin_invalid_config",
  PLUGIN_INVALID_INPUT: "errors.plugin_invalid_input",
  PLUGIN_ACCESS_DENIED: "errors.plugin_access_denied",
  PLUGIN_NOT_FOUND: "errors.plugin_not_found",
  PLUGIN_CONFLICT: "errors.plugin_conflict",
  PLUGIN_RESOURCE_LIMIT: "errors.plugin_resource_limit",
  PLUGIN_RATE_LIMITED: "errors.plugin_rate_limited",
  PLUGIN_UNSUPPORTED: "errors.plugin_unsupported",
  PLUGIN_NETWORK: "errors.plugin_network",
  PLUGIN_IO: "errors.plugin_io",
  PLUGIN_INVALID_DATA: "errors.plugin_invalid_data",
  PLUGIN_SERVICE: "errors.plugin_service",
  PLUGIN_FAILED: "errors.plugin_failed",
  INTERRUPTED_TASK: "errors.interrupted_task",
  INTERRUPTED_UPLOAD: "errors.interrupted_upload",
  FRONTEND_NOT_BUILT: "errors.frontend_not_built",
  METHOD: "errors.method",
  INCOMPLETE: "errors.incomplete",
  CORRUPT: "errors.corrupt",
  LOCATOR: "errors.locator",
  PLUGIN_OUTPUT: "errors.plugin_output",
  PLUGIN_RESULT: "errors.plugin_result",
  SCHEMA_MISMATCH: "errors.schema_mismatch",
  MARKETPLACE_UNAVAILABLE: "errors.marketplace_unavailable",
  MARKETPLACE_HTTP: "errors.marketplace_unavailable",
  MARKETPLACE_INVALID: "errors.marketplace_invalid",
  PACKAGE_CHECKSUM_MISMATCH: "errors.package_checksum_mismatch",
};
export function errorMessage(code?: string | null): string {
  return t(
    Object.hasOwn(messages, code ?? "") ? messages[code!]! : "errors.generic",
  );
}
export function decodeError(data: unknown, status: number) {
  const value = (data as Partial<ErrorResponse> | null)?.error;
  return new ApiError(
    value?.code ?? "HTTP_ERROR",
    value?.message ?? "",
    value?.requestId,
    status,
    value?.fields ?? [],
    value?.details,
  );
}
export function errorText(e: unknown): string {
  if (e instanceof ApiError)
    return (
      e.message +
      (e.requestId ? t("errors.requestId", { id: e.requestId }) : "")
    );
  return e instanceof Error ? e.message : t("ui.somethingWentWrongTryAgain");
}
const sessionMarker = "picloom:hadSession";
let expiryHandled = false;
let redirectToLogin: (back?: string) => void = () => {};
export function setUnauthorizedHandler(fn: (back?: string) => void) {
  redirectToLogin = fn;
}
function setSession(value: SessionView | null) {
  session.value = value;
  if (value) expiryHandled = false;
  try {
    if (value) localStorage.setItem(sessionMarker, "1");
    else localStorage.removeItem(sessionMarker);
  } catch {
    // Session checks still work when browser storage is unavailable.
  }
}
function hadSession() {
  if (session.value) return true;
  try {
    return localStorage.getItem(sessionMarker) === "1";
  } catch {
    return false;
  }
}
// A guest's initial session check also returns 401. Only redirect for a lost login.
export function onUnauthorized(error: ApiError, back?: string) {
  if (
    error.status !== 401 ||
    (error.details?.reason !== "SESSION_INVALID" && !hadSession())
  )
    return false;
  if (!expiryHandled) {
    expiryHandled = true;
    clearSession();
    redirectToLogin(back);
  }
  return true;
}
export const sessionCleanups = new Set<() => void>();
export function clearPrivateQueries() {
  queryClient.removeQueries({
    predicate: (query) => query.queryKey[0] !== "client-settings",
  });
}
export function clearSession() {
  setSession(null);
  clearPrivateQueries();
  for (const clean of sessionCleanups) clean();
}
export async function response(
  path: string,
  init: RequestInit = {},
  expire = true,
) {
  const headers = new Headers(init.headers);
  if (init.body && typeof init.body === "string")
    headers.set("content-type", "application/json");
  if (init.method && !["GET", "HEAD"].includes(init.method) && session.value)
    headers.set("X-CSRF-Token", session.value.csrfToken);
  const res = await fetch(path, {
    ...init,
    headers,
    credentials: "same-origin",
  }).catch((error: unknown) => {
    if (error instanceof TypeError) throw new ApiError("REQUEST_NETWORK", "");
    throw error;
  });
  if (!res.ok) {
    const error = decodeError(await res.json().catch(() => null), res.status);
    if (expire) onUnauthorized(error);
    throw error;
  }
  return res;
}
export async function api<T>(
  path: string,
  init?: RequestInit,
  expire = true,
): Promise<T> {
  return (await response(path, init, expire)).json();
}
export async function getSession() {
  const value = await queryClient.fetchQuery({
    queryKey: ["session"],
    staleTime: 0,
    queryFn: () => callApi("getSession", {}, false),
  });
  setSession(value);
  return value;
}
export async function copy(text: string, onCopied?: () => void) {
  if (!text.trim()) return;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    notify({ key: "ui.clipboardUnavailableCopyTheLinkManually" });
    return;
  }
  notify({ key: "ui.copied" });
  onCopied?.();
}

export function callApi<K extends JsonOperation>(
  key: K,
  options: ApiInput<K>,
  expire = true,
): Promise<ApiOutput<K>> {
  return api<ApiOutput<K>>(...apiRequest(key, options), expire);
}
