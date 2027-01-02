import { Type as T } from "@sinclair/typebox";
import { nullable, opt, str } from "../../../shared/contracts/common";
import { library } from "../../../shared/contracts/library";
import { AppError } from "../../core/errors";
import { page, pageSchema, paging, result, tool } from "../tool";
import { options, parameterGroups } from "./parameters";

const profile = T.Object({
  id: str,
  name: str,
  maxUploadBytes: T.Integer(),
  allowedMimeTypes: T.Array(str),
});

const discovery = tool({
  name: "get_upload_options",
  description:
    "List your usable upload profiles and default. For local multipart or chunked uploads only, specify profileId and includeLocalParameters to see allowed overrides.",
  zh: "列出可用上传配置和默认项。仅在查询本地上传参数时指定配置 ID 并开启 includeLocalParameters。",
  readOnly: true,
  operations: [
    "listUploadProfiles",
    "getUploadDefaults",
    "getUploadParameters",
  ],
  visible: (can) =>
    can("uploadFromUrl") &&
    can("listUploadProfiles") &&
    can("getUploadDefaults") &&
    can("getUploadParameters"),
  input: T.Object(
    {
      profileId: opt(T.String({ minLength: 1 })),
      includeLocalParameters: opt(T.Boolean()),
      ...paging,
    },
    { additionalProperties: false },
  ),
  output: T.Object({
    ...pageSchema(profile).properties,
    defaultProfileId: nullable(str),
    next: opt(str),
    localParameters: opt(parameterGroups),
  }),
  async run(
    api,
    { profileId, includeLocalParameters, limit = 10, offset = 0 },
  ) {
    if (includeLocalParameters && !profileId)
      throw new AppError("INVALID_INPUT", "Specify a profileId", 400, [
        {
          path: "/profileId",
          message: "Select a profile to inspect local upload parameters.",
        },
      ]);
    const { data: rows } = await api.call("listUploadProfiles", {});
    const available = rows.flatMap((p) => {
      if (
        !("enabled" in p) ||
        !p.enabled ||
        !p.available ||
        (api.profileIds && !api.profileIds.includes(p.id))
      )
        return [];
      const { id, name, maxUploadBytes, allowedMimeTypes } = p;
      return [{ id, name, maxUploadBytes, allowedMimeTypes }];
    });
    const selected = profileId
      ? available.filter((p) => p.id === profileId)
      : available;
    if (profileId && !selected.length)
      throw new AppError("NOT_FOUND", "Upload profile unavailable", 404);
    const { data: defaults } = await api.call("getUploadDefaults", {});
    const defaultProfileId = available.some(
      (p) => p.id === defaults.defaultProfileId,
    )
      ? defaults.defaultProfileId
      : null;
    const localParameters =
      includeLocalParameters && profileId
        ? options(
            (
              await api.call("getUploadParameters", {
                params: { id: profileId },
              })
            ).data,
          )
        : undefined;
    return result({
      ...page(selected.slice(offset, offset + limit), offset, selected.length),
      defaultProfileId,
      ...(defaultProfileId
        ? {}
        : {
            next: available.length
              ? "Choose an available profileId explicitly."
              : "No upload profile is available. Check your upload grants and site configuration.",
          }),
      ...(localParameters ? { localParameters } : {}),
    });
  },
});

const upload = tool({
  name: "upload_from_url",
  description:
    "Import one public HTTP(S) image using fixed profile settings. Optionally supply existing tag or collection IDs. No parameter overrides. A retry can duplicate an upload.",
  zh: "从公网 URL 导入一张图片，可附已有分类 ID，仅执行固定配置。重试可能重复上传。",
  readOnly: false,
  operations: ["uploadFromUrl"],
  input: T.Object(
    {
      ...library.uploadFromUrl.body.properties,
      url: T.String({ minLength: 1, maxLength: 8192 }),
    },
    { additionalProperties: false },
  ),
  output: library.uploadFromUrl.response,
  async run(api, body) {
    try {
      const {
        data: { id, url },
      } = await api.call("uploadFromUrl", { body });
      return result({ id, url });
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      const { code, status } = error;
      if (
        [
          "FORBIDDEN",
          "DISABLED",
          "STORAGE_UNAVAILABLE",
          "INSTANCE_UNAVAILABLE",
        ].includes(code)
      )
        return {
          ...result({
            code,
            next: "Check get_upload_options and supply an available profileId explicitly.",
          }),
          isError: true,
        };
      if (status !== 408 && status !== 504 && code !== "INTERNAL") throw error;
      const next = api.can("listFiles")
        ? "Check recent uploads with search_images before retrying. A retry can create a duplicate."
        : "Check recent uploads in Picloom before retrying. A retry can create a duplicate.";
      return { ...result({ code, outcome: "unknown", next }), isError: true };
    }
  },
});

export const uploadTools = [discovery, upload];
