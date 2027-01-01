import type { UploadProfileView } from "../../../shared/api";
import { callApi, response } from "./api";
import { apiPath, type ApiInput, type ApiOutput } from "./api-contract";

export async function listUploadProfiles(signal?: AbortSignal) {
  const rows = await callApi("listUploadProfiles", { signal });
  // Profile names alone are sufficient to assign users but not to offer uploads.
  return [...rows].filter((p): p is UploadProfileView => "enabled" in p);
}

export async function listPage<
  K extends "listFiles" | "listTags" | "listCollections",
>(operation: K, query: ApiInput<K>["query"], signal?: AbortSignal) {
  const res = await response(apiPath(operation, {}, query), { signal });
  return {
    items: (await res.json()) as ApiOutput<K>,
    total: Number(res.headers.get("X-Total-Count") ?? 0),
  };
}

export function removeFiles(
  mode: "delete" | "detach",
  body: ApiInput<"batchDeleteFiles">["body"],
) {
  return mode === "detach"
    ? callApi("batchDetachFiles", { body: { ...body, confirm: true } })
    : callApi("batchDeleteFiles", { body });
}

export type GalleryQuery = NonNullable<ApiInput<"listFiles">["query"]> & {
  limit: number;
  offset: number;
};

export function filePage(params: GalleryQuery, index = params.offset) {
  const offset = Math.floor(index / params.limit) * params.limit;
  const query = { ...params, offset };
  return {
    queryKey: ["files", query],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      listPage("listFiles", query, signal),
  };
}
