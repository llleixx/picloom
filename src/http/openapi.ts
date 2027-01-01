import type { TObject } from "@sinclair/typebox";
import pkg from "../../package.json";
import { siteScopesFor, SITE_SCOPES } from "../../shared/api";
import { errorResponse } from "../../shared/contracts/common";
import { operations, type Operation } from "./contracts";

function fields(schema: TObject | undefined, location: string) {
  return Object.entries(schema?.properties ?? {}).map(([name, definition]) => ({
    name,
    in: location,
    required: schema?.required?.includes(name) ?? false,
    schema: definition,
  }));
}
function security(op: Operation) {
  if (op.access === "public") return [];
  if (op.access === "uploadKey") return [{ uploadKey: [] }];
  const session = ["GET", "HEAD"].includes(op.method)
    ? { session: [] }
    : { session: [], csrf: [] };
  if (op.access === "session") return [session];
  return [session, { bearer: [] }, ...(op.guest ? [{}] : [])];
}
const versionConflict =
  "If error.code is CONFLICT, inspect the current resource state. For a missing or stale expectedVersion, reapply your changes to the latest resource and send its configVersion as expectedVersion.";
const instanceUnavailable =
  "If error.code is INSTANCE_UNAVAILABLE, a newly referenced plugin instance is not ready. Fix the instance or choose a ready one before retrying.";
const errorDescriptions = {
  BadRequest: "Invalid request or confirmation.",
  Unauthorized: "Missing, invalid or expired credentials.",
  Forbidden:
    "Insufficient grants, role or resource access, or a failed origin or CSRF check.",
  VersionConflict: versionConflict,
  InstanceUnavailable: instanceUnavailable,
  ConfigurationConflict: versionConflict + " " + instanceUnavailable,
  ApiError: "API error. Inspect error.code and error.requestId.",
};
const errors = Object.fromEntries(
  Object.entries(errorDescriptions).map(([name, description]) => [
    name,
    {
      description,
      content: {
        "application/json": { schema: { $ref: "#/components/schemas/Error" } },
      },
    },
  ]),
);
function conflictResponse(op: Operation) {
  if (op.validation === "versioned")
    return op.checksInstanceReadiness
      ? "ConfigurationConflict"
      : "VersionConflict";
  if (op.checksInstanceReadiness) return "InstanceUnavailable";
}
function describe(op: Operation) {
  const conflict = conflictResponse(op);
  const parameters = [
    ...Array.from(op.path.matchAll(/\{([^}]+)\}/g), ([, name]) => ({
      name,
      in: "path",
      required: true,
      schema: { type: "string" },
    })),
    ...fields(op.query, "query"),
    ...fields(op.headers, "header"),
  ];
  const headers = Object.fromEntries(
    Object.entries(op.responseHeaders?.properties ?? {}).map(
      ([name, schema]) => [name, { schema }],
    ),
  );
  const code = op.status ?? 200;
  const scopes = typeof op.access === "string" ? undefined : op.access;
  const note = scopes?.map((group) => group.join(" + ")).join(" OR ");
  const failure = (name: keyof typeof errorDescriptions) =>
    op.method === "HEAD"
      ? { description: errorDescriptions[name] }
      : { $ref: "#/components/responses/" + name };
  return {
    operationId: op.id,
    summary: op.summary[0],
    "x-summary-zh": op.summary[1],
    description:
      [op.description, note && "Bearer scopes: " + note + "."]
        .filter(Boolean)
        .join(" ") || undefined,
    security: security(op),
    "x-required-scopes": scopes,
    parameters,
    requestBody: op.body
      ? {
          required: true,
          content: { [op.consumes ?? "application/json"]: { schema: op.body } },
        }
      : undefined,
    responses: {
      [code]: {
        description: op.summary[0],
        headers,
        content:
          op.method === "HEAD"
            ? undefined
            : { [op.produces ?? "application/json"]: { schema: op.response } },
      },
      ...(op.headers?.properties["If-None-Match"]
        ? { "304": { description: "Not modified" } }
        : {}),
      ...(op.body || op.query || op.headers
        ? { 400: failure("BadRequest") }
        : {}),
      ...(op.access !== "public" && op.access !== "uploadKey"
        ? {
            401: failure("Unauthorized"),
            403: failure("Forbidden"),
          }
        : {}),
      ...(conflict ? { 409: failure(conflict) } : {}),
      default: failure("ApiError"),
    },
  };
}
export function openApiDocument() {
  const paths: Record<string, Record<string, ReturnType<typeof describe>>> = {};
  for (const op of operations)
    (paths[op.path] ??= {})[op.method.toLowerCase()] = describe(op);
  return {
    openapi: "3.1.0",
    info: {
      title: "Picloom API",
      version: pkg.version,
      description:
        "Use GET /api/auth/permissions to discover effective operations. Each x-required-scopes group is an alternative; all scopes within one group are required. site:files grants all personal file scopes except files:process, which also requires site:processing. Roles and resource rules still apply.",
    },
    paths,
    components: {
      schemas: { Error: errorResponse },
      responses: errors,
      securitySchemes: {
        session: { type: "apiKey", in: "cookie", name: "session" },
        csrf: { type: "apiKey", in: "header", name: "X-CSRF-Token" },
        bearer: { type: "http", scheme: "bearer" },
        uploadKey: { type: "apiKey", in: "header", name: "X-Upload-Key" },
      },
    },
    "x-site-scopes": Object.fromEntries(
      SITE_SCOPES.map((scope) => [
        scope,
        {
          roles: siteScopesFor("admin").includes(scope)
            ? ["admin", "owner"]
            : ["owner"],
        },
      ]),
    ),
  };
}
let document: string | undefined;
export function serveOpenApi() {
  return new Response((document ??= JSON.stringify(openApiDocument())), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-cache",
    },
  });
}
