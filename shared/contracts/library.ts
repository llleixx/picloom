import type { PostSaveStepResult, ParameterSchema } from "@picloom/plugin-sdk";
import type { Json } from "@picloom/package-rules";
import { Type as T } from "@sinclair/typebox";
import type { Contract } from "./contract";
import {
  str,
  strings,
  int,
  bool,
  opt,
  nullable,
  choices,
  ok,
  page,
  total,
  organization,
} from "./common";

const item = T.Object({ id: str, name: str });
const stepResult = T.Object({
  stepId: str,
  pluginId: str,
  pluginVersion: str,
  completedAt: int,
  status: choices(["pass", "replace", "block", "delete"]),
  organization: opt(organization),
  details: opt(T.Record(str, T.Unsafe<Json>({}))),
});
const file = T.Object({
  id: str,
  ownerId: nullable(str),
  ownerName: opt(nullable(str)),
  guestIp: opt(nullable(str)),
  tags: T.Array(item),
  collections: opt(T.Array(item)),
  origin: opt(
    T.Object({
      kind: choices(["upload", "import"]),
      userId: nullable(str),
      userName: nullable(str),
    }),
  ),
  backgroundPending: opt(bool),
  replicaIssue: opt(bool),
  postSaveIssue: opt(bool),
  uploadProfileId: opt(nullable(str)),
  processingResults: opt(
    nullable(T.Array(T.Unsafe<PostSaveStepResult>(stepResult))),
  ),
  status: choices([
    "preparing",
    "ready",
    "blocked",
    "failed",
    "deleting",
    "delete_failed",
    "deleted",
  ]),
  mimeType: nullable(str),
  byteSize: nullable(int),
  width: nullable(int),
  height: nullable(int),
  publicPrefix: str,
  logicalKey: str,
  storageKey: str,
  createdAt: int,
  error: nullable(str),
  url: str,
});
const tag = T.Object({
  id: str,
  ownerId: str,
  name: str,
  createdAt: int,
  updatedAt: int,
});
const collection = T.Object({
  ...tag.properties,
  description: str,
  readyFileCount: int,
  preview: nullable(T.Object({ fileId: str, thumbnailUrl: str })),
});
const ids = T.Array(str, { minItems: 1, maxItems: 100, uniqueItems: true });
const batch = T.Object({
  results: T.Array(T.Object({ id: str, accepted: bool, error: opt(str) })),
});
const patch = T.Object({ ids, add: opt(strings), remove: opt(strings) });
const order = opt(choices(["asc", "desc"]));
const categoryQuery = { ...page, owner: opt(str) };
const removal = T.Object({ confirm: T.Literal(true), includeLast: opt(bool) });
const detach = {
  method: "POST",
  access: [["site:files"]],
  body: removal,
  response: ok,
} as const;
const image = {
  access: [["site:files"]],
  response: T.String({ format: "binary" }),
  produces: "image/*",
} as const;
const thumbnail = {
  ...image,
  access: [["files:read"]],
  headers: T.Object({ "If-None-Match": opt(str) }),
  path: "/api/files/{id}/thumbnail",
} as const;
const preview = {
  ...image,
  path: "/api/files/{id}/preview",
  anySession: true,
  description:
    "Reads the stored original without public access processing. Member sessions can read their own ready images. Admin sessions and site:files tokens can also read other users' images and blocked originals.",
  responseHeaders: T.Object({
    "Cache-Control": T.Literal("private, no-store"),
  }),
} as const;
const read = [["files:read"]] as const;
const organize = [["files:organize"]] as const;
const files = [["site:files"]] as const;
const uploaded = T.Object({ id: str, url: str });
const upload = {
  method: "POST",
  access: [["files:upload"]],
  guest: true,
  status: 201,
  response: uploaded,
} as const;
const profileId = opt(
  T.String({
    description:
      "Omit to use the personal default or, if unset, the site default. An unavailable default fails the upload.",
  }),
);
const progress = { id: str, partSize: int, expiresAt: int };
const defaults = T.Object({
  defaultProfileId: nullable(str),
  userDefaultProfileId: nullable(str),
  siteDefaultProfileId: nullable(str),
});
const setDefault = {
  method: "PUT",
  access: [["site:configuration"]],
  body: T.Object({ profileId: nullable(str) }),
  response: defaults,
} as const;
const listProfiles = [["files:upload"], ["site:configuration"]] as const;
const profile = T.Object({
  id: str,
  name: str,
  publicPrefix: str,
  enabled: bool,
  maxUploadBytes: int,
  allowedMimeTypes: strings,
  available: bool,
  reason: nullable(str),
  reasonCode: opt(nullable(str)),
});
const parameterGroup = T.Object({
  id: str,
  plugin: T.Object({ id: str }),
  defaultLocale: str,
  messages: T.Record(str, T.Record(str, str)),
  paramsSchema: T.Object({
    type: T.Literal("object"),
    properties: T.Record(
      str,
      T.Unsafe<ParameterSchema>({
        type: "object",
        required: ["type"],
        properties: {
          type: choices(["string", "number", "integer", "boolean"]),
        },
        additionalProperties: true,
        description:
          "Parameter declaration from this stage's public paramsSchema, including constraints and any UI hints.",
      }),
    ),
  }),
});
export const library = {
  uploadFile: {
    ...upload,
    path: "/api/files",
    summary: ["Upload an image", "上传图片"],
    consumes: "multipart/form-data",
    body: T.Object({
      file: T.String({ format: "binary" }),
      profileId,
      params: opt(
        T.String({
          description: "JSON object encoded as text. See getUploadParameters.",
        }),
      ),
      organization: opt(
        T.String({
          description:
            "JSON object with tagIds and/or collectionIds. Duplicate IDs are ignored.",
        }),
      ),
    }),
  },
  uploadFromUrl: {
    ...upload,
    path: "/api/files/from-url",
    summary: ["Import an image from a URL", "从 URL 上传"],
    body: T.Object({ url: str, profileId, organization: opt(organization) }),
  },
  createUpload: {
    ...upload,
    path: "/api/uploads",
    summary: ["Start a chunked upload", "创建分片上传会话"],
    body: T.Object({
      size: int,
      name: opt(str),
      profileId,
      organization: opt(organization),
      params: opt(
        T.Record(str, T.Unknown(), {
          description:
            "See getUploadParameters for enabled keys and value constraints. Other keys are ignored.",
        }),
      ),
    }),
    response: T.Object({ ...progress, uploadKey: str }),
  },
  getUpload: {
    method: "GET",
    path: "/api/uploads/{id}",
    access: "uploadKey",
    summary: ["Read upload progress", "查询上传进度"],
    response: T.Object({ ...progress, status: str, parts: T.Array(int) }),
  },
  putUploadPart: {
    method: "PUT",
    path: "/api/uploads/{id}/parts/{index}",
    access: "uploadKey",
    summary: ["Upload a part", "上传分片"],
    consumes: "application/octet-stream",
    body: T.String({ format: "binary" }),
    response: ok,
  },
  completeUpload: {
    method: "POST",
    path: "/api/uploads/{id}/complete",
    access: "uploadKey",
    summary: ["Complete an upload", "完成分片上传"],
    response: uploaded,
  },
  cancelUpload: {
    method: "DELETE",
    path: "/api/uploads/{id}",
    access: "uploadKey",
    summary: ["Cancel an upload", "取消分片上传"],
    response: ok,
  },
  listUploadProfiles: {
    method: "GET",
    path: "/api/upload-profiles",
    access: [...listProfiles, ["site:users"]],
    guest: true,
    summary: ["List available upload profiles", "列出上传配置"],
    description:
      "site:configuration can inspect every profile. site:users adds id and name for profiles outside the upload grant. For uploads, check available and the profileIds returned by getPermissions.",
    response: T.Array(
      T.Union([
        profile,
        T.Object(item.properties, { additionalProperties: false }),
      ]),
    ),
  },
  getUploadDefaults: {
    method: "GET",
    path: "/api/upload-defaults",
    access: listProfiles,
    guest: true,
    summary: ["Read default upload profiles", "查看默认上传配置"],
    response: defaults,
  },
  setUploadDefault: {
    ...setDefault,
    path: "/api/auth/upload-default",
    anySession: true,
    summary: ["Set own upload default", "设置个人默认上传配置"],
    description: "Set profileId to null to follow the site default.",
  },
  setSiteUploadDefault: {
    ...setDefault,
    path: "/api/site-upload-default",
    summary: ["Set site upload default", "设置站点默认上传配置"],
    description: "Set profileId to null to clear the site default.",
  },
  getAccessParameters: {
    method: "GET",
    path: "/api/access-parameters",
    access: read,
    summary: ["Discover image access parameters", "查看访问参数"],
    response: T.Array(parameterGroup),
  },
  getUploadParameters: {
    method: "GET",
    path: "/api/upload-profiles/{id}/parameters",
    access: listProfiles,
    summary: ["Discover upload parameters by step", "按步骤查看上传参数"],
    description:
      "Ordered steps of an available profile. Supply one params object. A key shared by several steps must satisfy every applicable constraint.",
    response: T.Array(
      T.Object({
        ...parameterGroup.properties,
        stage: T.Literal("upload"),
        stepIndex: int,
      }),
    ),
  },
  listFileOwners: {
    method: "GET",
    path: "/api/files/owners",
    access: files,
    summary: ["List file owners", "列出文件所有者"],
    query: T.Object({ limit: page.limit, q: page.q }),
    response: T.Array(item),
  },
  listFiles: {
    method: "GET",
    path: "/api/files",
    access: read,
    summary: ["Search files", "查询图片"],
    description:
      "Personal access is restricted to your files. Filtering by storage source or another owner requires site:files.",
    query: T.Object({
      ...page,
      source: opt(str),
      owner: opt(str),
      createdFrom: opt(int),
      createdBefore: opt(int),
      sort: opt(choices(["createdAt", "size"])),
      order,
      status: opt(str),
      mimeType: opt(str),
      tag: opt(strings),
      tagMode: opt(choices(["any", "all"])),
      collection: opt(str),
      untagged: opt(bool),
      uncollected: opt(bool),
    }),
    response: T.Array(file),
    responseHeaders: total,
  },
  getFileByPath: {
    method: "GET",
    path: "/api/files/by-path",
    access: read,
    summary: ["Find a file by public path", "按公开路径查询图片"],
    query: T.Object({ path: str }),
    response: file,
  },
  getFile: {
    method: "GET",
    path: "/api/files/{id}",
    access: read,
    summary: ["Read file details", "查看图片详情"],
    response: file,
  },
  deleteFile: {
    method: "DELETE",
    path: "/api/files/{id}",
    access: [["files:delete"]],
    summary: ["Schedule file deletion", "删除图片"],
    status: 202,
    response: T.Object({ id: str, status: T.Literal("deleting") }),
  },
  replaceFile: {
    method: "POST",
    path: "/api/files/{id}/replace",
    access: [["files:upload", "files:delete"]],
    summary: ["Replace an image at its original path", "替换图片并保留原路径"],
    body: T.Object({ replacementId: str, replacementPath: str }),
    response: uploaded,
  },
  getThumbnail: {
    ...thumbnail,
    method: "GET",
    summary: ["Get a thumbnail", "获取缩略图"],
  },
  headThumbnail: {
    ...thumbnail,
    method: "HEAD",
    summary: ["Read thumbnail headers", "查询缩略图响应头"],
  },
  previewFile: {
    ...preview,
    method: "GET",
    summary: ["Preview original image", "预览原图"],
  },
  headPreview: {
    ...preview,
    method: "HEAD",
    summary: ["Read original image headers", "查询原图响应头"],
  },
  unblockFile: {
    method: "POST",
    path: "/api/files/{id}/unblock",
    access: files,
    summary: ["Restore access to a blocked file", "恢复图片访问"],
    response: ok,
  },
  batchDeleteFiles: {
    method: "POST",
    path: "/api/files/batch-delete",
    access: [["files:delete"]],
    summary: ["Delete files or replicas", "批量删除图片或副本"],
    description: "Setting sourceId requires site:files. Inspect each result.",
    body: T.Object({ ids, sourceId: opt(str), includeLast: opt(bool) }),
    response: batch,
  },
  batchDetachFiles: {
    ...detach,
    path: "/api/files/batch-detach",
    summary: ["Detach files or replicas", "批量解除关联"],
    body: T.Object({ ...removal.properties, ids, sourceId: opt(str) }),
    response: batch,
  },
  detachFile: {
    ...detach,
    path: "/api/files/{id}/detach",
    summary: ["Detach a file", "解除图片关联"],
  },
  detachReplica: {
    ...detach,
    path: "/api/files/{id}/replicas/{replicaId}/detach",
    summary: ["Detach a replica", "解除副本关联"],
  },
  terminateReplica: {
    ...detach,
    path: "/api/files/{id}/replicas/{replicaId}/terminate",
    summary: ["Mark a replica deleted", "标记副本已删除"],
    body: T.Object({ confirm: T.Literal(true) }),
  },
  deleteReplica: {
    method: "DELETE",
    path: "/api/files/{id}/replicas/{replicaId}",
    access: files,
    summary: ["Delete a replica", "删除副本"],
    query: T.Object({ includeLast: opt(bool) }),
    response: ok,
  },
  listTags: {
    method: "GET",
    path: "/api/tags",
    access: read,
    summary: ["List tags", "列出标签"],
    query: T.Object(categoryQuery),
    responseHeaders: total,
    response: T.Array(tag),
  },
  createTag: {
    method: "POST",
    path: "/api/tags",
    access: organize,
    summary: ["Create a tag", "创建标签"],
    body: T.Object({ name: str, ownerId: opt(str) }),
    status: 201,
    response: tag,
  },
  updateTag: {
    method: "PATCH",
    path: "/api/tags/{id}",
    access: organize,
    summary: ["Rename a tag", "重命名标签"],
    body: T.Object({ name: str }),
    response: tag,
  },
  deleteTag: {
    method: "DELETE",
    path: "/api/tags/{id}",
    access: organize,
    summary: ["Delete a tag", "删除标签"],
    response: ok,
  },
  listCollections: {
    method: "GET",
    path: "/api/collections",
    access: read,
    summary: ["List collections", "列出集合"],
    query: T.Object({
      ...categoryQuery,
      sort: opt(choices(["name", "createdAt"])),
      order,
    }),
    responseHeaders: total,
    response: T.Array(collection),
  },
  getCollection: {
    method: "GET",
    path: "/api/collections/{id}",
    access: read,
    summary: ["Read collection", "查看集合"],
    response: collection,
  },
  createCollection: {
    method: "POST",
    path: "/api/collections",
    access: organize,
    summary: ["Create a collection", "创建集合"],
    body: T.Object({ name: str, description: opt(str), ownerId: opt(str) }),
    status: 201,
    response: collection,
  },
  updateCollection: {
    method: "PATCH",
    path: "/api/collections/{id}",
    access: organize,
    summary: ["Update a collection", "修改集合"],
    body: T.Object(
      { name: opt(str), description: opt(str) },
      { minProperties: 1 },
    ),
    response: collection,
  },
  deleteCollection: {
    method: "DELETE",
    path: "/api/collections/{id}",
    access: organize,
    summary: ["Delete a collection", "删除集合"],
    response: ok,
  },
  batchTags: {
    method: "POST",
    path: "/api/files/batch-tags",
    access: organize,
    summary: ["Update tags on files", "批量调整标签"],
    body: patch,
    response: batch,
  },
  batchCollections: {
    method: "POST",
    path: "/api/files/batch-collections",
    access: organize,
    summary: ["Update file collections", "批量调整集合"],
    body: patch,
    response: batch,
  },
} as const satisfies Record<string, Contract>;
