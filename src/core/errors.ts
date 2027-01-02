import { isPluginError, normalizePluginErrorCode } from "@picloom/plugin-sdk";
import type { ErrorDetails } from "../../shared/api";

export function pluginErrorCode(code: string) {
  return `PLUGIN_${normalizePluginErrorCode(code)}`;
}

export class AppError extends Error {
  constructor(
    public code: string,
    message: string,
    public status = 400,
    public fields?: Array<{ path: string; message: string }>,
    public details?: ErrorDetails,
  ) {
    super(message);
  }
}
export function requestError(
  error: unknown,
  fallbackCode = "INTERNAL",
  message = "Operation failed",
) {
  if (error instanceof AppError) return error;
  if (isPluginError(error))
    return new AppError(pluginErrorCode(error.code), message, 502);
  return new AppError(fallbackCode, message, 500);
}
export function detailedError(
  code: string,
  message: string,
  status: number,
  details?: ErrorDetails,
) {
  return new AppError(code, message, status, undefined, details);
}
export class Conflict extends AppError {
  constructor(message = "Record conflicts with current data") {
    super("CONFLICT", message, 409);
  }
}
export function requireValue<T>(
  value: T | null | undefined,
  message = "Not found",
): T {
  if (value == null) throw new AppError("NOT_FOUND", message, 404);
  return value;
}

export function taskCode(value: string | null) {
  return value === null || /^[A-Z][A-Z0-9_]{0,79}$/.test(value)
    ? value
    : "TASK_FAILED";
}

/** Task errors are codes, with optional failure context for a pipeline step. */
export function taskFailure(value: string | null): {
  code: string | null;
  step?: { id: string; name: string };
} {
  return value?.startsWith("{") ? JSON.parse(value) : { code: value };
}
