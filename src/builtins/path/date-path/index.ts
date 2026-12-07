import { definePlugin } from "@picloom/plugin-sdk";
import {
  createDateFormatter,
  DEFAULT_TIMEZONE,
  formatDateVariables,
} from "../template-path/template";

export const datePath = definePlugin({
  id: "builtin.date-path",
  version: "1.0.0",
  kind: "path",
  defaultLocale: "en-US",
  messages: {
    "en-US": {
      "package.name": "Date Path",
      "package.description": "Organize image paths by year, month and day.",
      "settings.timezone.label": "Time zone",
      "settings.timezone.description":
        "Defaults to UTC when empty; accepts any IANA time zone, e.g. Asia/Shanghai.",
    },
    "zh-CN": {
      "package.name": "日期路径",
      "package.description": "按年、月、日生成图片路径。",
      "settings.timezone.label": "时区",
      "settings.timezone.description":
        "留空默认 UTC，可填 IANA 时区，如 Asia/Shanghai。",
    },
  },
  configSchemaVersion: 1,
  configSchema: {
    type: "object",
    properties: {
      timezone: {
        "x-ui": {
          labelKey: "settings.timezone.label",
          descriptionKey: "settings.timezone.description",
        },
        type: "string",
        default: DEFAULT_TIMEZONE,
      },
    },
    additionalProperties: false,
  },
  async validateConfig(config) {
    try {
      createDateFormatter(config.timezone);
      return [];
    } catch {
      return [
        {
          path: "/timezone",
          message: "Invalid IANA time zone (for example, UTC or Asia/Shanghai)",
        },
      ];
    }
  },
  async createInstance({ config }) {
    const formatter = createDateFormatter(config.timezone);
    return {
      async generate({ record, metadata }) {
        const ext = metadata.mimeType
          ?.split("/")[1]
          ?.replace("svg+xml", "svg")
          .replace("jpeg", "jpg");
        if (!ext) throw new Error("Missing image type");
        const { year, month, day } = formatDateVariables(
          formatter,
          record.createdAt,
        );
        return {
          logicalKey: `${year}/${month}/${day}/${record.id.replaceAll("-", "")}.${ext}`,
        };
      },
    };
  },
});
