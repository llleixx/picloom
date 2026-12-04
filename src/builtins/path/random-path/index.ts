import { definePlugin, PluginError } from "@picloom/plugin-sdk";

const extensions = new Map([
  ["image/jpeg", "jpg"],
  ["image/png", "png"],
  ["image/webp", "webp"],
  ["image/svg+xml", "svg"],
  ["image/gif", "gif"],
  ["image/avif", "avif"],
  ["image/tiff", "tiff"],
]);

export const randomPath = definePlugin({
  id: "builtin.random-path",
  version: "1.0.0",
  kind: "path",
  defaultLocale: "en-US",
  messages: {
    "en-US": {
      "package.name": "Random Path",
      "package.description":
        "A stable 32-character random filename derived from the upload ID, without dates or original filenames.",
      "settings.directoryDepth.label": "Directory shard depth",
      "settings.directoryDepth.description":
        "Use two filename characters per directory level. Only storage paths change; public URLs stay flat. 0 disables sharding.",
    },
    "zh-CN": {
      "package.name": "随机路径",
      "package.description":
        "从随机上传 ID 稳定派生 32 位随机文件名，不包含日期或原始文件名。",
      "settings.directoryDepth.label": "分片目录层数",
      "settings.directoryDepth.description":
        "按文件名每两位分一层目录，仅影响存储路径，公开链接保持平铺。0 表示不分层。",
    },
  },
  configSchemaVersion: 1,
  configSchema: {
    type: "object",
    properties: {
      directoryDepth: {
        "x-ui": {
          labelKey: "settings.directoryDepth.label",
          descriptionKey: "settings.directoryDepth.description",
        },
        type: "integer",
        enum: [0, 1, 2],
        default: 2,
      },
    },
    required: ["directoryDepth"],
    additionalProperties: false,
  },
  async createInstance({ config }) {
    return {
      async generate({ record, metadata }) {
        const ext = extensions.get(metadata.mimeType ?? "");
        if (!ext)
          throw new PluginError(
            "UNSUPPORTED",
            "Random path requires a supported final image type",
            { retryable: false },
          );
        const name = record.id.replaceAll("-", "");
        const logicalKey = name + "." + ext;
        const depth = Number(config.directoryDepth);
        const directories = Array.from({ length: depth }, (_, i) =>
          name.slice(i * 2, i * 2 + 2),
        );
        return {
          logicalKey,
          ...(depth
            ? { storageKey: [...directories, logicalKey].join("/") }
            : {}),
        };
      },
    };
  },
});
