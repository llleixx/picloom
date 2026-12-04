import { definePlugin, PluginError } from "@picloom/plugin-sdk";

export default definePlugin({
  id: "example.date-path",
  version: "1.0.0",
  kind: "path",
  defaultLocale: "en-US",
  messages: {
    "en-US": {
      "package.name": "Example date path",
    },
    "zh-CN": { "package.name": "日期路径示例" },
  },
  configSchemaVersion: 1,
  async createInstance() {
    return {
      async generate({ record, metadata }) {
        const extension = metadata.mimeType
          ?.split("/")[1]
          ?.replace("svg+xml", "svg")
          .replace("jpeg", "jpg");
        if (!extension)
          throw new PluginError("UNSUPPORTED", "Image format is required");
        const day = new Date(record.createdAt)
          .toISOString()
          .slice(0, 10)
          .replaceAll("-", "/");
        return { logicalKey: `${day}/${record.id}.${extension}` };
      },
    };
  },
});
