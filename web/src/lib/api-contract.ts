import type { Static, TSchema } from "@sinclair/typebox";
import type { Contracts, OperationId } from "../../../shared/contracts";
import routes from "./api-routes.json";

type PathKeys<S extends string> =
  S extends `${string}{${infer Param}}${infer Rest}`
    ? Param | PathKeys<Rest>
    : never;
type Input<C, K extends string> =
  C extends Record<K, infer S extends TSchema>
    ? Record<never, never> extends Static<S>
      ? { [P in K]?: Static<S> }
      : { [P in K]: Static<S> }
    : { [P in K]?: never };
export type JsonOperation = {
  [K in OperationId]: Contracts[K] extends
    { produces: string } | { consumes: string } | { method: "HEAD" }
    ? never
    : K;
}[OperationId];
export type ApiInput<K extends OperationId> = {
  signal?: AbortSignal;
} & Input<Contracts[K], "body"> &
  Input<Contracts[K], "query"> &
  (Contracts[K]["access"] extends "uploadKey"
    ? { headers: { "X-Upload-Key": string } }
    : Input<Contracts[K], "headers">) &
  (PathKeys<Contracts[K]["path"]> extends never
    ? { params?: never }
    : { params: Record<PathKeys<Contracts[K]["path"]>, string> });
export type ApiOutput<K extends OperationId> = Static<Contracts[K]["response"]>;

export function apiPath(
  key: OperationId,
  params: Record<string, string> = {},
  query: Record<string, unknown> = {},
) {
  const path = routes[key][1]!.replace(/\{([^}]+)\}/g, (_, name: string) =>
    encodeURIComponent(params[name]!),
  );
  const search = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined) continue;
    for (const item of Array.isArray(v) ? v : [v])
      search.append(k, String(item));
  }
  return search.size ? path + "?" + search : path;
}

export function apiRequest(
  key: OperationId,
  options: {
    params?: Record<string, string>;
    query?: Record<string, unknown>;
    signal?: AbortSignal;
    body?: unknown;
    headers?: HeadersInit;
  },
): [string, RequestInit] {
  return [
    apiPath(key, options.params, options.query),
    {
      method: routes[key][0],
      signal: options.signal,
      headers: options.headers,
      body: JSON.stringify(options.body),
    },
  ];
}
