import { Readable } from "node:stream";
import {
  definePlugin,
  PluginError,
  withAbortSignal,
} from "@picloom/plugin-sdk";

export default definePlugin({
  id: "example.resize",
  version: "1.0.0",
  kind: "processor",
  defaultLocale: "en-US",
  messages: {
    "en-US": {
      "package.name": "Example resize",
      "settings.width.label": "Maximum width",
    },
    "zh-CN": { "package.name": "缩放示例", "settings.width.label": "最大宽度" },
  },
  stages: {
    upload: {
      configSchemaVersion: 1,
      configSchema: {
        type: "object",
        properties: {
          width: {
            "x-ui": { labelKey: "settings.width.label" },
            type: "integer",
            minimum: 1,
            default: 1280,
          },
        },
        required: ["width"],
        additionalProperties: false,
      },
      paramsSchema: {
        type: "object",
        properties: {
          width: { type: "integer", minimum: 1, maximum: 8192 },
        },
        additionalProperties: false,
      },
      async createInstance({ config, services }) {
        return {
          async process({ file, params, limits, writeOutput }, { signal }) {
            if (
              file.metadata.animated ||
              !["image/jpeg", "image/png", "image/webp"].includes(
                file.metadata.mimeType ?? "",
              )
            )
              return {
                status: "unsupported",
                reason: "Only static JPEG, PNG and WebP images are supported",
              };
            const width = params.width ?? config.width;
            if (width > limits.maxDimension)
              throw new PluginError(
                "RESOURCE_LIMIT",
                "Width exceeds processing limit",
              );
            signal.throwIfAborted();
            const bytes = await file.readBytes();
            // Sharp is supplied by the host; the package does not bundle its own copy.
            const image = services.images
              .sharp(bytes, { limitInputPixels: limits.maxPixels })
              .rotate()
              .resize({ width, withoutEnlargement: true })
              .toFormat(
                file.metadata.mimeType === "image/jpeg"
                  ? "jpeg"
                  : file.metadata.mimeType === "image/webp"
                    ? "webp"
                    : "png",
              );
            const output = await withAbortSignal(image, signal, () =>
              writeOutput(
                Readable.toWeb(image) as unknown as ReadableStream<Uint8Array>,
              ),
            );
            signal.throwIfAborted();
            return { status: "replace", output };
          },
        };
      },
    },
  },
});
