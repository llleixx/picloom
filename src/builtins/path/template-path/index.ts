import { definePlugin, PluginError } from "@picloom/plugin-sdk";
import {
  assertValidRenderedStem,
  buildVariables,
  compileTemplate,
  createDateFormatter,
  DEFAULT_TEMPLATE,
  DEFAULT_TIMEZONE,
  validateTemplateConfig,
} from "./template";

const extensions = new Map([
  ["image/jpeg", "jpg"],
  ["image/png", "png"],
  ["image/webp", "webp"],
  ["image/svg+xml", "svg"],
  ["image/gif", "gif"],
  ["image/avif", "avif"],
  ["image/tiff", "tiff"],
]);

export const templatePath = definePlugin({
  id: "builtin.template-path",
  version: "1.0.0",
  kind: "path",
  defaultLocale: "en-US",
  messages: {
    "en-US": {
      "package.name": "Template Path",
      "package.description":
        "Customize image paths with date, filename, and ID placeholders.",
      "settings.template.label": "Public path template",
      "settings.template.description":
        "Omit the file extension; it is appended automatically from the final image format.",
      "settings.timezone.label": "Time zone",
      "settings.timezone.description":
        "Defaults to UTC when empty; accepts any IANA time zone, e.g. Asia/Shanghai.",
      "settings.storageTemplate.label": "Storage path template",
      "settings.storageTemplate.description":
        "Leave empty to match the public path. Omit the extension; {logical_key} references the public path.",
    },
    "zh-CN": {
      "package.name": "模板路径",
      "package.description":
        "使用日期、原文件名与随机 ID 占位符自定义图片路径。",
      "settings.template.label": "公开路径模板",
      "settings.template.description":
        "不含扩展名，扩展名按最终图片格式自动附加。",
      "settings.timezone.label": "时区",
      "settings.timezone.description":
        "留空默认 UTC，可填 IANA 时区，如 Asia/Shanghai。",
      "settings.storageTemplate.label": "存储路径模板",
      "settings.storageTemplate.description":
        "留空则与公开路径一致。不含扩展名，可用 {logical_key} 引用公开路径主体。",
    },
  },
  configSchemaVersion: 1,
  configSchema: {
    type: "object",
    properties: {
      template: {
        "x-ui": {
          labelKey: "settings.template.label",
          descriptionKey: "settings.template.description",
        },
        type: "string",
        default: DEFAULT_TEMPLATE,
      },
      timezone: {
        "x-ui": {
          labelKey: "settings.timezone.label",
          descriptionKey: "settings.timezone.description",
        },
        type: "string",
        default: DEFAULT_TIMEZONE,
      },
      storageTemplate: {
        "x-ui": {
          labelKey: "settings.storageTemplate.label",
          descriptionKey: "settings.storageTemplate.description",
          advanced: true,
        },
        type: "string",
        default: "",
      },
    },
    required: ["template"],
    additionalProperties: false,
  },
  async validateConfig(config) {
    return validateTemplateConfig(config);
  },
  async createInstance({ config }) {
    const formatter = createDateFormatter(config.timezone);
    const publicTemplate = compileTemplate(String(config.template), {
      allowLogicalKey: false,
    });
    const rawStorage =
      typeof config.storageTemplate === "string"
        ? config.storageTemplate
        : "";
    const storageTemplate = rawStorage.trim()
      ? compileTemplate(rawStorage, { allowLogicalKey: true })
      : null;

    return {
      async generate({ record, metadata, originalName }) {
        const ext = extensions.get(metadata.mimeType ?? "");
        if (!ext)
          throw new PluginError(
            "UNSUPPORTED",
            "Template path requires a supported final image type",
            { retryable: false },
          );
        const vars = buildVariables(
          { record, metadata, originalName },
          ext,
          formatter,
        );
        const publicStem = publicTemplate.render(vars);
        const publicKey = assertValidRenderedStem(publicStem, ext);
        if (!storageTemplate) {
          return { logicalKey: publicKey };
        }
        const storageStem = storageTemplate.render({
          ...vars,
          logical_key: publicStem,
        });
        const storageKey = assertValidRenderedStem(storageStem, ext);
        return {
          logicalKey: publicKey,
          storageKey,
        };
      },
    };
  },
});
