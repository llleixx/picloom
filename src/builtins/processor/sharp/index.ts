import { Readable } from "node:stream";
import {
  definePlugin,
  PluginError,
  withAbortSignal,
  type AccessPlugin,
  type AccessProcessorInput,
  type Config,
  type InstanceServices,
  type ParameterSchema,
  type Parameters,
  type UploadPlugin,
  type UploadProcessInput,
} from "@picloom/plugin-sdk";

type MessageKey =
  | "package.name"
  | "package.description"
  | "params.w.label"
  | "params.h.label"
  | "params.fit.label"
  | "params.q.label"
  | "params.format.label"
  | "params.fit.options.inside"
  | "params.fit.options.cover"
  | "params.fit.options.contain"
  | "params.fit.options.fill";

const transformProperties: Record<string, ParameterSchema<MessageKey>> = {
  w: { "x-ui": { labelKey: "params.w.label" }, type: "integer", minimum: 1 },
  h: { "x-ui": { labelKey: "params.h.label" }, type: "integer", minimum: 1 },
  fit: {
    "x-ui": {
      labelKey: "params.fit.label",
      enumKeys: [
        "params.fit.options.inside",
        "params.fit.options.cover",
        "params.fit.options.contain",
        "params.fit.options.fill",
      ],
    },
    type: "string",
    enum: ["inside", "cover", "contain", "fill"],
  },
  q: {
    "x-ui": { labelKey: "params.q.label" },
    type: "integer",
    minimum: 1,
    maximum: 100,
  },
  format: {
    "x-ui": { labelKey: "params.format.label" },
    type: "string",
    enum: ["jpeg", "png", "webp"],
  },
};

function runtime(
  config: Readonly<Config>,
  fixed: boolean,
  sharp: InstanceServices["images"]["sharp"],
): UploadPlugin & AccessPlugin {
  const parameters = (params: Parameters) =>
    fixed
      ? ({
          ...Object.fromEntries(
            Object.keys(transformProperties)
              .filter((k) => config[k] !== undefined)
              .map((k) => [k, config[k]]),
          ),
          ...params,
        } as Parameters)
      : params;
  return {
    async process(input: UploadProcessInput | AccessProcessorInput, ctx) {
      ctx.signal.throwIfAborted();
      const { limits, writeOutput, params } = input;
      const p = parameters(params);
      if (!Object.keys(p).length) return { status: "pass" };
      const w = p.w as number | undefined,
        h = p.h as number | undefined;
      if (
        (w && w > limits.maxDimension) ||
        (h && h > limits.maxDimension) ||
        (w && h && w * h > limits.maxPixels) ||
        (p.fit && !w && !h)
      )
        throw new PluginError("INVALID_INPUT", "Invalid image dimensions", {
          retryable: false,
        });
      const file = "getFile" in input ? await input.getFile() : input.file;
      const unsupported = (reason: string) => ({
        status: "unsupported" as const,
        reason,
      });
      if (
        !["image/jpeg", "image/png", "image/webp"].includes(
          file.metadata.mimeType ?? "",
        ) ||
        file.metadata.animated
      )
        return unsupported("Only static JPEG, PNG and WebP are supported");
      if (file.metadata.alpha && p.format === "jpeg")
        return unsupported("JPEG cannot preserve transparency");
      ctx.signal.throwIfAborted();
      const bytes = await file.readBytes();
      let image = sharp(Buffer.from(bytes), {
        limitInputPixels: limits.maxPixels,
      }).autoOrient();
      return withAbortSignal(image, ctx.signal, async () => {
        if (p.w || p.h)
          image = image.resize({
            width: p.w as number | undefined,
            height: p.h as number | undefined,
            fit: (p.fit ?? "inside") as "inside" | "cover" | "contain" | "fill",
          });
        const format = p.format ?? file.metadata.mimeType!.slice(6);
        if (format === "png")
          image = image.png(
            p.q ? { quality: p.q as number, palette: true } : {},
          );
        else if (format === "jpeg")
          image = image.jpeg({ quality: (p.q ?? 80) as number });
        else image = image.webp({ quality: (p.q ?? 80) as number });
        const output = await writeOutput(
          Readable.toWeb(image) as unknown as ReadableStream<Uint8Array>,
        );
        ctx.signal.throwIfAborted();
        return { status: "replace" as const, output };
      });
    },
  };
}

export const sharpProcessor = definePlugin({
  id: "builtin.sharp",
  version: "1.0.0",
  kind: "processor",
  defaultLocale: "en-US",
  messages: {
    "en-US": {
      "package.name": "Image Processing",
      "package.description": "Resize images and adjust format and quality.",
      "params.w.label": "Width",
      "params.h.label": "Height",
      "params.fit.label": "Fit",
      "params.q.label": "Quality",
      "params.format.label": "Output format",
      "params.fit.options.inside": "inside",
      "params.fit.options.cover": "cover",
      "params.fit.options.contain": "contain",
      "params.fit.options.fill": "fill",
    },
    "zh-CN": {
      "package.name": "图片处理",
      "package.description": "调整图片尺寸、格式和质量。",
      "params.w.label": "宽度",
      "params.h.label": "高度",
      "params.fit.label": "适配方式",
      "params.q.label": "质量",
      "params.format.label": "输出格式",
      "params.fit.options.inside": "限制在框内",
      "params.fit.options.cover": "覆盖（裁剪）",
      "params.fit.options.contain": "完整包含",
      "params.fit.options.fill": "填充（拉伸）",
    },
  },
  stages: {
    upload: {
      paramsSchema: {
        type: "object",
        properties: transformProperties,
        additionalProperties: false,
      },
      configSchemaVersion: 1,
      configSchema: {
        type: "object",
        properties: transformProperties,
        additionalProperties: false,
      },
      async validateConfig(config) {
        return config.fit && !config.w && !config.h
          ? [{ path: "/fit", message: "Fit needs dimensions" }]
          : [];
      },
      async createInstance({ config, services }) {
        return runtime(config, true, services.images.sharp);
      },
    },
    post_save: {
      configSchemaVersion: 1,
      configSchema: {
        type: "object",
        properties: transformProperties,
        additionalProperties: false,
      },
      async validateConfig(config) {
        return config.fit && !config.w && !config.h
          ? [{ path: "/fit", message: "Fit needs dimensions" }]
          : [];
      },
      async createInstance({ config, services }) {
        const processor = runtime(config, true, services.images.sharp);
        return {
          async process(input, context) {
            const result = await processor.process(
              { ...input, params: {} },
              context,
            );
            if (result.status === "unsupported" || result.status === "reject")
              throw new PluginError(
                "UNSUPPORTED",
                typeof result.reason === "string"
                  ? result.reason
                  : "Unsupported image",
              );
            return result;
          },
        };
      },
    },
    access: {
      configSchemaVersion: 1,
      configSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      paramsSchema: {
        type: "object",
        properties: transformProperties,
        additionalProperties: false,
      },
      async createInstance({ config, services }) {
        return runtime(config, false, services.images.sharp);
      },
    },
  },
});
