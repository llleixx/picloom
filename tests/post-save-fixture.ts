import { definePlugin } from "@picloom/plugin-sdk";

export const postSaveFixture = definePlugin({
  id: "test.post-save",
  version: "1.0.0",
  kind: "processor",
  defaultLocale: "en-US",
  messages: { "en-US": { "package.name": "Test post-save" } },
  stages: {
    post_save: {
      configSchemaVersion: 1,
      configSchema: {
        type: "object",
        properties: { secretKey: { type: "string", "x-sensitive": true } },
        additionalProperties: false,
      },
      async createInstance() {
        return {
          async process() {
            return { status: "pass" };
          },
        };
      },
    },
  },
});
