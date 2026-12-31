import type { TObject, TSchema } from "@sinclair/typebox";
import type { ApiTokenScope } from "../api";

/** Any one group authorizes a request. Within a group every scope is required. */
export type Access =
  | "public"
  | "session"
  | "authenticated"
  | "uploadKey"
  | readonly (readonly ApiTokenScope[])[];
export interface Contract {
  method: "GET" | "HEAD" | "POST" | "PUT" | "PATCH" | "DELETE";
  path: string;
  summary: readonly [en: string, zh: string];
  access: Access;
  guest?: boolean;
  anySession?: boolean;
  description?: string;
  query?: TObject;
  headers?: TObject;
  body?: TSchema;
  /** Default to schema validation. Services may own all checks, or report version errors as conflicts. */
  validation?: "service" | "versioned";
  checksInstanceReadiness?: boolean;
  consumes?: string;
  status?: number;
  produces?: string;
  response: TSchema;
  responseHeaders?: TObject;
}
