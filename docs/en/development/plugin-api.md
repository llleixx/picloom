# Processor Plugins

Processor plugins (`kind: "processor"`) run as pipeline steps and can intervene at three different stages of image handling. A single plugin can support multiple stages, each with its own configuration and implementation.

## Choosing a Stage

| Stage       | When it runs                                                 | Typical use cases                                                                   | Guide                                             |
| ----------- | ------------------------------------------------------------ | ----------------------------------------------------------------------------------- | ------------------------------------------------- |
| `upload`    | Before saving to storage (synchronous)                       | Resizing, format conversion, watermarking, auto-tagging                             | [Upload Processing](./processors/upload.md)       |
| `access`    | On public image access when derived cache misses (on-demand) | Dynamic thumbnails, on-demand cropping, or watermarks without altering the original | [Access Processing](./processors/access.md)       |
| `post_save` | Background job after image publish (asynchronous)            | Content moderation (block/delete), Webhook notifications, async replacement         | [Post-Save Processing](./processors/post-save.md) |

## `stages` Structure

Set `kind: "processor"` in `definePlugin({...})` and declare configuration and implementation under the corresponding keys in `stages` (at least one stage is required):

```ts
export default definePlugin({
  id: "example.my-processor",
  version: "1.0.0",
  kind: "processor",
  defaultLocale: "en-US",
  messages: { "en-US": { "package.name": "My processor" } },
  stages: {
    upload: {
      configSchemaVersion: 1,
      configSchema: {/* ... */},
      paramsSchema: {/* Optional: request parameters */},
      async validateConfig(config) {
        return [];
      }, // Optional: per-stage extra validation
      async migrateConfig({ from, config }) {
        return config;
      }, // Optional: per-stage migration
      async createInstance({ config, services }) {
        return {
          async process(input, context) {
            /* ... */
          },
        };
      },
    },
    access: {
      configSchemaVersion: 1,
      cacheable: true, // Optional, defaults to true; set false to disable derived caching
      async createInstance({ config, services }) {
        return {
          async process(input, context) {
            /* ... */
          },
        };
      },
    },
    post_save: {
      configSchemaVersion: 1, // post_save does not support paramsSchema
      async createInstance({ config, services }) {
        return {
          async process(input, context) {
            /* ... */
          },
        };
      },
    },
  },
});
```

All stages share the top-level `defaultLocale` and `messages`; do not redeclare dictionaries per stage. See [Config, Secrets & Host Services](./plugin-config.md) for configuration and host capabilities.
