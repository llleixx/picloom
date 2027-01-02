import Ajv2020, { type ErrorObject } from "ajv/dist/2020";
import { pointer } from "@picloom/package-rules";
import type { TSchema, TObject, Static } from "@sinclair/typebox";
import {
  contracts,
  type Contracts,
  type OperationId,
} from "../../shared/contracts";
import type { Contract } from "../../shared/contracts/contract";
import {
  TOKEN_SCOPES,
  SITE_SCOPES,
  type ApiTokenScope,
  type TokenScope,
  type SiteScope,
} from "../../shared/api";
import {
  hasFileAccess,
  hasSiteAccess,
  type Identity,
  type Auth,
} from "../core/auth";
import { AppError, Conflict, requestError } from "../core/errors";

export interface Operation extends Contract {
  id: OperationId;
}
export interface Route extends Operation {
  params: Record<string, string>;
}
// Dispatch narrows both the operation ID and the shape returned by readBody.
// Handlers that validate their own payloads must still narrow unknown fields.
type JsonReader<C extends Contract> = C extends { consumes: string }
  ? never
  : C extends { validation: "service" }
    ? () => Promise<Record<string, unknown>>
    : C extends { body: infer S extends TSchema }
      ? () => Promise<Static<S>>
      : never;
export type RequestRoute = Route &
  {
    [K in OperationId]: { id: K; readBody: JsonReader<Contracts[K]> };
  }[OperationId];

export const operations: Operation[] = (
  Object.keys(contracts) as OperationId[]
).map((id) => ({
  id,
  ...contracts[id],
}));

// Literal routes (e.g. /files/owners) take precedence over named path parameters.
const byMethod = new Map<
  string,
  {
    literal: Map<string, Operation>;
    patterns: { match: RegExp; op: Operation }[];
  }
>();
for (const op of operations) {
  const routes = byMethod.get(op.method) ?? {
    literal: new Map<string, Operation>(),
    patterns: [] as { match: RegExp; op: Operation }[],
  };
  byMethod.set(op.method, routes);
  if (!op.path.includes("{")) routes.literal.set(op.path, op);
  else {
    const segments = op.path
      .split("/")
      .map((s) => (s.startsWith("{") ? "[^/]+" : s.replaceAll(".", "\\.")));
    routes.patterns.push({
      match: new RegExp("^" + segments.join("/") + "$"),
      op,
    });
  }
}
// A reserved suffix such as /cleanups/latest wins over /cleanups/{jobId}.
for (const { patterns } of byMethod.values()) {
  const variables = (route: Operation) => route.path.split("{").length - 1;
  patterns.sort((a, b) => variables(a.op) - variables(b.op));
}
export function operationFor(method: string, path: string): Route {
  const routes = byMethod.get(method);
  const op =
    routes?.literal.get(path) ??
    routes?.patterns.find((r) => r.match.test(path))?.op;
  if (!op) throw new AppError("NOT_FOUND", "Endpoint not found", 404);
  const params: Record<string, string> = {};
  if (op.path.includes("{")) {
    const parts = path.split("/");
    for (const [i, part] of op.path.split("/").entries())
      if (part.startsWith("{")) {
        try {
          params[part.slice(1, -1)] = decodeURIComponent(parts[i]!);
        } catch {
          throw new AppError("INVALID_INPUT", "Invalid path encoding");
        }
      }
  }
  return { ...op, params };
}

function granted(actor: Identity, scope: ApiTokenScope) {
  return scope.startsWith("site:")
    ? hasSiteAccess(actor, scope as SiteScope)
    : hasFileAccess(actor, scope as TokenScope);
}
export function permits(actor: Identity, op: Operation) {
  const { access } = op;
  if (op.anySession && actor.kind === "session") return true;
  if (access === "public") return op.id !== "login" || actor.kind === "session";
  if (access === "authenticated") return true;
  if (access === "session") return actor.kind === "session";
  if (access === "uploadKey") return false;
  return access.some((group) => group.every((scope) => granted(actor, scope)));
}
export function permissionView(actor: Identity) {
  const { id, username, role } = actor.user;
  return {
    user: { id, username, role },
    kind: actor.kind,
    scopes: [...TOKEN_SCOPES, ...SITE_SCOPES].filter((scope) =>
      granted(actor, scope),
    ),
    operationIds: operations
      .filter((op) => permits(actor, op))
      .map((op) => op.id),
    profileIds: actor.credential.allowed_profile_ids ?? null,
    expiresAt: actor.credential.expires_at,
  };
}

const ajv = new Ajv2020({
  strict: false,
  validateFormats: false,
  ownProperties: true,
  discriminator: true,
});
function invalidField(issue?: ErrorObject) {
  let path = issue?.instancePath ?? "";
  let message = issue?.message ?? "Invalid value";
  if (issue?.keyword === "required")
    path += "/" + pointer(issue.params.missingProperty);
  if (issue?.keyword === "discriminator") {
    path += "/" + pointer(issue.params.tag);
    message = "Missing or unsupported " + issue.params.tag;
  }
  if (issue?.keyword === "not") message = "This field is not allowed";
  if (issue?.keyword === "maxItems" && issue.params.limit === 0)
    message = "This array must be empty";
  return { path, message };
}
export function validateInput(
  schema: TSchema,
  input: unknown,
  validation?: Contract["validation"],
) {
  const check = ajv.compile(schema);
  if (!check(input)) {
    const field = invalidField(check.errors?.[0]);
    if (validation === "versioned" && field.path === "/expectedVersion")
      throw new Conflict(
        "Supply the configVersion from the latest read as expectedVersion",
      );
    throw new AppError("INVALID_INPUT", "Invalid request", 400, [field]);
  }
}
// Convert only declared query fields, preserving repeated keys for array parameters.
// Domain checks (e.g. ownership and ordering of time boundaries) remain in services.
export function validateQuery(schema: TObject, query: URLSearchParams) {
  const values: Record<string, unknown> = {};
  function scalar(s: TSchema, text: string) {
    if (s.type === "integer" || s.type === "number") return Number(text);
    if (s.type === "boolean" && (text === "true" || text === "false"))
      return text === "true";
    return text;
  }
  for (const [key, field] of Object.entries(schema.properties)) {
    if (!query.has(key)) continue;
    values[key] =
      field.type === "array"
        ? query.getAll(key).map((value) => scalar(field.items, value))
        : scalar(field, query.get(key)!);
  }
  validateInput(schema, values);
}
export function checkAccess(actor: Identity, op: Operation) {
  if (!permits(actor, op))
    throw new AppError("FORBIDDEN", "Operation not granted", 403, undefined, {
      operationId: op.id,
    });
}
export async function authorized(
  auth: Auth,
  req: Request,
  op: Route,
  requestId: string,
  run: (identity: Identity) => Promise<Response>,
) {
  const actor = await auth.authenticate(req, op.access === "session");
  checkAccess(actor, op);
  if (op.query) validateQuery(op.query, new URL(req.url).searchParams);
  if (op.method === "GET" || op.method === "HEAD") return run(actor);
  return auditWrite(actor, op, requestId, () => run(actor));
}
export async function auditWrite(
  actor: Identity,
  op: Route,
  requestId: string,
  run: () => Promise<Response>,
) {
  // Never log request contents, query strings, raw URLs or staging tickets.
  const targetId = op.params.id;
  const audit = {
    event: "management_write",
    requestId,
    userId: actor.user.id,
    tokenId: actor.kind === "token" ? actor.credential.id : undefined,
    operationId: op.id,
    target: op.path,
    targetId:
      targetId && /^[a-zA-Z0-9_.-]{1,128}$/.test(targetId)
        ? targetId
        : undefined,
  };
  try {
    const response = await run();
    console.info(JSON.stringify({ ...audit, status: response.status }));
    return response;
  } catch (error) {
    console.info(
      JSON.stringify({ ...audit, status: requestError(error).status }),
    );
    throw error;
  }
}
