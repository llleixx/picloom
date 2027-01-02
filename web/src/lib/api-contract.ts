import type { OperationId } from "../../../shared/contracts";
import { formatApiPath } from "../../../shared/api-contract";
export type {
  ApiInput,
  ApiOutput,
  JsonOperation,
} from "../../../shared/api-contract";
import routes from "./api-routes.json";

export function apiPath(
  key: OperationId,
  params: Record<string, string> = {},
  query: Record<string, unknown> = {},
) {
  return formatApiPath(routes[key][1]!, params, query);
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
