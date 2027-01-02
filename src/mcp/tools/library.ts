import { Type as T } from "@sinclair/typebox";
import { normalizeOrganizationName } from "../../../shared/organization";
import type { ApiInput } from "../../../shared/api-contract";
import type { FileView } from "../../../shared/api";
import {
  choices,
  opt,
  str,
  page as pageFields,
} from "../../../shared/contracts/common";
import { library } from "../../../shared/contracts/library";
import { AppError } from "../../core/errors";
import { page, pageSchema, paging, result, tool, type Api } from "../tool";
import { options, parameterGroups, variantUrl } from "./parameters";

const closed = { additionalProperties: false } as const;
const file = library.getFile.response;
const summary = T.Pick(file, [
  "id",
  "status",
  "url",
  "width",
  "height",
  "mimeType",
  "byteSize",
  "createdAt",
]);
function summarize({
  id,
  status,
  url,
  width,
  height,
  mimeType,
  byteSize,
  createdAt,
}: FileView) {
  return { id, status, url, width, height, mimeType, byteSize, createdAt };
}
const search = tool({
  name: "search_images",
  description:
    "Find images by ID or logical path (q), dates in Unix ms, tag IDs or collection ID. Defaults to your 10 latest ready images. Returns public links.",
  zh: "按 ID 或逻辑路径、毫秒时间、标签或集合 ID 查图，默认返回本人最近 10 张就绪图片及公开链接。",
  readOnly: true,
  operations: ["listFiles"],
  scope: (schema, can) =>
    can("listFileOwners") ? schema : T.Omit(schema, ["source", "owner"]),
  input: T.Object(
    {
      ...T.Pick(library.listFiles.query, [
        "q",
        "source",
        "createdFrom",
        "createdBefore",
        "sort",
        "order",
        "mimeType",
        "tag",
        "tagMode",
        "collection",
        "untagged",
        "uncollected",
      ]).properties,
      owner: opt(
        T.String({
          minLength: 1,
          default: "me",
          description: "me, guest, all owners (all), or a user ID",
        }),
      ),
      status: opt(
        T.String({
          default: "ready",
          enum: [...file.properties.status.enum, "attention"],
        }),
      ),
      ...paging,
    },
    closed,
  ),
  output: pageSchema(summary),
  async run(
    api,
    { limit = 10, offset = 0, owner = "me", status = "ready", ...filters },
  ) {
    const { data, headers } = await api.call("listFiles", {
      query: {
        ...filters,
        limit,
        offset,
        owner: owner === "all" ? undefined : owner,
        status,
      },
    });
    const total = Number(headers.get("x-total-count"));
    const items: ReturnType<typeof summarize>[] = [];
    // Keep whole links. Even an oversized first item must advance pagination.
    let bytes = Buffer.byteLength(
      JSON.stringify({
        items,
        total,
        nextOffset: Math.max(1000, offset + data.length),
      }),
    );
    for (const file of data) {
      const item = summarize(file);
      bytes += Buffer.byteLength(JSON.stringify(item)) + 1;
      if (items.length && bytes > 8192) break;
      items.push(item);
    }
    return result(page(items, offset, total));
  },
});

const id = T.String({ minLength: 1 });
const kind = choices(["tag", "collection"]);
const category = T.Pick(library.createTag.response, ["id", "name"]);
const detail = tool({
  name: "get_image",
  description:
    "Look up one image by id or public path. Optionally include one private thumbnail or build a variant URL with accessParams from get_link_options. The variant is not fetched.",
  zh: "按 ID 或公开路径读取图片。按需附缩略图，或用当前开放的参数构造变体链接，不下载变体。",
  readOnly: true,
  operations: [
    "getFile",
    "getFileByPath",
    "getAccessParameters",
    "getThumbnail",
  ],
  input: T.Object(
    {
      id: opt(id),
      path: opt(T.String({ pattern: "^/[^?#]+$" })),
      includeThumbnail: opt(T.Boolean()),
      accessParams: opt(
        T.Record(str, T.Union([str, T.Number(), T.Boolean()]), {
          minProperties: 1,
          maxProperties: 64,
        }),
      ),
    },
    { ...closed, oneOf: [{ required: ["id"] }, { required: ["path"] }] },
  ),
  output: T.Object({
    ...summary.properties,
    tags: file.properties.tags,
    collections: file.properties.collections,
    backgroundPending: file.properties.backgroundPending,
    uploadProfileId: file.properties.uploadProfileId,
    variantUrl: opt(str),
  }),
  async run(api, { id, path, includeThumbnail, accessParams }) {
    const { data } =
      id !== undefined
        ? await api.call("getFile", { params: { id } })
        : await api.call("getFileByPath", { query: { path: path! } });
    const { tags, collections, backgroundPending, uploadProfileId } = data;
    if (accessParams && data.status !== "ready")
      throw new AppError("CONFLICT", "Image not ready for a variant", 409);
    const variant = accessParams
      ? variantUrl(
          data.url,
          accessParams,
          (await api.call("getAccessParameters", {})).data,
        )
      : undefined;
    const thumbnail = includeThumbnail
      ? await api.image("getThumbnail", { params: { id: data.id } })
      : undefined;
    return result(
      {
        ...summarize(data),
        tags,
        collections,
        backgroundPending,
        uploadProfileId,
        ...(variant ? { variantUrl: variant } : {}),
      },
      thumbnail,
    );
  },
});

const links = tool({
  name: "get_link_options",
  description:
    "Discover current image URL parameters. A shared key must satisfy all steps. Pass chosen values to get_image as accessParams.",
  zh: "查看访问处理链开放的参数及约束。多个步骤开放同名参数时，须同时满足所有约束。",
  readOnly: true,
  operations: ["getAccessParameters"],
  input: T.Object({}, closed),
  output: T.Object({ groups: parameterGroups }),
  async run(api) {
    return result({
      groups: options((await api.call("getAccessParameters", {})).data),
    });
  },
});

async function categories(
  api: Api,
  kind: "tag" | "collection",
  query: ApiInput<"listTags">["query"],
) {
  const { data, headers } = await api.call(
    kind === "tag" ? "listTags" : "listCollections",
    { query },
  );
  return page(
    data.map(({ id, name }) => ({ id, name })),
    query?.offset ?? 0,
    Number(headers.get("x-total-count")),
  );
}

const find = tool({
  name: "find_categories",
  description:
    "Find tags or collections by name. Results include IDs for filtering or organizing images. Defaults to your own categories.",
  zh: "按名称查找标签或集合，返回筛选和归类所用的 ID。默认查本人。",
  readOnly: true,
  operations: ["listTags", "listCollections"],
  scope: (schema, can) =>
    can("listFileOwners") ? schema : T.Omit(schema, ["ownerId"]),
  input: T.Object(
    { kind, q: pageFields.q, ...paging, ownerId: opt(id) },
    closed,
  ),
  output: pageSchema(category),
  async run(api, { kind, ownerId, q, limit = 10, offset = 0 }) {
    return result(
      await categories(api, kind, { owner: ownerId, q, limit, offset }),
    );
  },
});

const create = tool({
  name: "create_category",
  description:
    "Create one explicitly requested tag or collection. Never create one merely because a search was empty.",
  zh: "按明确要求新建一个标签或集合。查询无结果时不会自动新建。",
  readOnly: false,
  operations: ["createTag", "createCollection", "listTags", "listCollections"],
  visible: (can) => can("createTag") && can("createCollection"),
  scope: (schema, can) =>
    can("listFileOwners") ? schema : T.Omit(schema, ["ownerId"]),
  input: T.Object(
    {
      kind,
      name: T.String({ minLength: 1, maxLength: 100 }),
      ownerId: opt(id),
    },
    closed,
  ),
  output: category,
  async run(api, { kind, ...body }) {
    try {
      const { data } = await api.call(
        kind === "tag" ? "createTag" : "createCollection",
        { body },
      );
      return result({ id: data.id, name: data.name });
    } catch (error) {
      if (
        !(error instanceof AppError) ||
        ![408, 409, 500, 504].includes(error.status)
      )
        throw error;
      const name = normalizeOrganizationName(body.name, kind);
      if (!name) throw error;
      const readable = api.can(kind === "tag" ? "listTags" : "listCollections");
      const matches = readable
        ? await categories(api, kind, {
            owner: body.ownerId,
            q: name.name,
            limit: 100,
          }).catch(() => undefined)
        : undefined;
      const existing = matches?.items.find(
        (item) =>
          normalizeOrganizationName(item.name, kind)?.nameKey === name.nameKey,
      );
      const next = existing
        ? "An exact match exists. Use existing.id or choose another name."
        : readable
          ? "Verify the name and owner with find_categories before retrying."
          : "Cannot verify the category without files:read. Check the library before retrying.";
      return { ...result({ code: error.code, existing, next }), isError: true };
    }
  },
});

const organize = tool({
  name: "organize_images",
  description:
    "Add or remove existing tag or collection IDs on 1–100 images of one owner. Use disjoint add and remove sets. Check failed for per-image errors.",
  zh: "对同一归属的 1 至 100 张图片增删已有标签或集合关联。增删目标不能重叠，逐图返回结果。",
  readOnly: false,
  operations: ["batchTags", "batchCollections"],
  input: T.Object({ kind, ...library.batchTags.body.properties }, closed),
  output: T.Object({
    requestId: opt(str),
    succeeded: T.Array(str),
    failed: T.Array(T.Object({ id: str, code: str })),
    next: opt(str),
  }),
  async run(api, { kind, ...body }) {
    const { data } = await api.call(
      kind === "tag" ? "batchTags" : "batchCollections",
      { body },
    );
    const succeeded: string[] = [];
    const failed: { id: string; code: string }[] = [];
    for (const item of data.results) {
      if (item.accepted) succeeded.push(item.id);
      else failed.push({ id: item.id, code: item.error ?? "UNKNOWN" });
    }
    if (!succeeded.length)
      return {
        ...result({
          succeeded,
          failed,
          next: "Check the image IDs, owner and editability before retrying.",
        }),
        isError: true,
      };
    return { ...result({ succeeded, failed }), partial: failed.length > 0 };
  },
});

export const libraryTools = [search, detail, links, find, create, organize];
