import {
  Type as T,
  type Static,
  type TObject,
  type TSchema,
} from "@sinclair/typebox";
import {
  int,
  nullable,
  opt,
  page as pageFields,
} from "../../shared/contracts/common";
import type { OperationId } from "../../shared/contracts";
import type {
  ApiInput,
  ApiOutput,
  JsonOperation,
} from "../../shared/api-contract";

type Can = (id: OperationId) => boolean;
type ImageOperation = "getThumbnail" | "previewProcessingRun";
type Image = { type: "image"; mimeType: string; data: string };
export interface Api {
  readonly profileIds: readonly string[] | null;
  can: Can;
  call<K extends JsonOperation>(
    id: K,
    input: ApiInput<K>,
  ): Promise<{ data: ApiOutput<K>; headers: Headers }>;
  image<K extends ImageOperation>(id: K, input: ApiInput<K>): Promise<Image>;
}

export interface ToolResult {
  data: Record<string, unknown>;
  image?: Image;
  isError?: boolean;
  partial?: boolean;
}

export function result(
  data: Record<string, unknown>,
  image?: Image,
): ToolResult {
  return { data, image };
}

export const paging = {
  limit: opt(T.Integer({ minimum: 1, maximum: 25, default: 10 })),
  offset: pageFields.offset,
};

export function pageSchema(item: TSchema) {
  return T.Object({
    items: T.Array(item),
    total: int,
    nextOffset: nullable(int),
  });
}

export function page<T>(items: T[], offset: number, total: number) {
  const end = offset + items.length;
  return { items, total, nextOffset: items.length && end < total ? end : null };
}

export interface Tool<S extends TObject = TObject> {
  name: string;
  description: string;
  zh: string;
  readOnly: boolean;
  operations: readonly OperationId[];
  visible?: (can: Can) => boolean;
  scope?: (schema: TObject, can: Can) => TObject;
  input: S;
  output: TObject;
  run(api: Api, input: Static<S>): Promise<ToolResult>;
}

export function tool<S extends TObject>(definition: Tool<S>): Tool {
  const scope = definition.scope;
  if (!scope) return definition;
  // The SDK caches validators by schema identity. Only finite permission
  // variants belong here, never per-request actors or plugin data.
  const inputs = new Map<string, TObject>();
  return {
    ...definition,
    scope(schema, can) {
      const input = scope(schema, can);
      const key = JSON.stringify(input);
      const previous = inputs.get(key);
      if (previous) return previous;
      inputs.set(key, input);
      return input;
    },
  };
}
