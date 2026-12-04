import { definePlugin, PluginError } from "@picloom/plugin-sdk";

export default definePlugin({
  id: "example.width-review",
  version: "1.0.0",
  kind: "processor",
  defaultLocale: "en-US",
  messages: {
    "en-US": {
      "package.name": "Example width review",
      "settings.maxWidth.label": "Maximum width",
    },
    "zh-CN": {
      "package.name": "宽度审核示例",
      "settings.maxWidth.label": "最大宽度",
    },
  },
  stages: {
    post_save: {
      configSchemaVersion: 1,
      configSchema: {
        type: "object",
        properties: {
          maxWidth: {
            "x-ui": { labelKey: "settings.maxWidth.label" },
            type: "integer",
            minimum: 1,
            default: 1280,
          },
        },
        required: ["maxWidth"],
        additionalProperties: false,
      },
      async createInstance({ config }) {
        const maxWidth = config.maxWidth;
        return {
          async process({ file }, { signal }) {
            signal.throwIfAborted();
            const width = file.metadata.width;
            if (width === null)
              throw new PluginError("UNSUPPORTED", "Image width is required");
            return {
              status: width > maxWidth ? "block" : "pass",
              details: { width, maxWidth },
            };
          },
        };
      },
    },
  },
});
