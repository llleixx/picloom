# Plugin Development Quick Start

A Picloom plugin is essentially a single TypeScript file: you declare metadata, configuration schemas, and runtime hooks with `definePlugin({...})`, package it into a ZIP archive, and upload it in the dashboard. There is no need to clone the main repository or publish to npm.

## Prerequisites

- **Bun 1.5.0+**: Used for scaffolding, typechecking, and bundling—no Node.js or system `zip` command is needed.
- **A Picloom test instance** with an Owner account to install and test your plugin (for local setup, see [Quick Start](../guide/quick-start.md)).

## 1. Create a Project

```sh
bun create @picloom/plugin@0.2.4 ./my-plugin
cd my-plugin
bun install
```

The scaffold generates a minimal directory layout:

```text
my-plugin/
├── src/index.ts      # Plugin manifest, config schema, and implementation (single source of truth)
├── package.json      # Dependencies and build scripts
├── tsconfig.json
└── README.md
```

You do not need to write `plugin.json` by hand—`@picloom/plugin-tools` extracts the manifest from `definePlugin({...})` automatically during the build and includes it in the ZIP.

## 2. Plugin Types

Picloom supports three plugin types. During upload, they run in order: "`upload` processing → `path` generation → `storage` write → (asynchronously after publish) `post_save` processing":

| Type (`kind`) | Purpose                                                                            | Configured under                      | Guide                                  |
| ------------- | ---------------------------------------------------------------------------------- | ------------------------------------- | -------------------------------------- |
| `path`        | Generates the relative public path and storage key from post-upload image metadata | Upload Profiles                       | [Path Plugins](./plugin-path.md)       |
| `storage`     | Writes, reads, and deletes images in target storage                                | Storage Sources                       | [Storage Plugins](./plugin-storage.md) |
| `processor`   | Processes images before upload, on access, or after saving                         | Pipeline steps and processing presets | [Processor Plugins](./plugin-api.md)   |

## 3. Edit the Code

Open `src/index.ts`. The scaffold already includes a working plugin that generates UTC date-based paths. Update `id`, `version`, and the display name to your own, and optionally add a prefix directory (such as `albums/`) to `logicalKey`:

```ts
import { definePlugin } from "@picloom/plugin-sdk";

export default definePlugin({
  id: "example.my-date-path", // Stable ID; cannot start with builtin., picloom. is reserved for official extensions
  version: "0.1.0", // SemVer version used as the installed version in the dashboard
  kind: "path",
  defaultLocale: "en-US",
  messages: {
    "en-US": { "package.name": "My date path" },
    "zh-CN": { "package.name": "我的日期路径" },
  },
  configSchemaVersion: 1,
  async createInstance() {
    return {
      async generate({ record, metadata }) {
        const ext = metadata.mimeType?.split("/")[1] ?? "bin";
        const date = new Date(record.createdAt)
          .toISOString()
          .slice(0, 10)
          .replaceAll("-", "/");
        return { logicalKey: `albums/${date}/${record.id}.${ext}` };
      },
    };
  },
});
```

> `definePlugin` infers TypeScript types from your `configSchema`, `paramsSchema`, and `messages`. Mistyped field names or translation keys are caught directly by `typecheck`.

### Common Top-Level Fields

All plugins use these top-level fields in `definePlugin({...})`:

| Field           | Required | Description                                                                                                                                                                                              |
| --------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`            | Yes      | Stable identifier; starts with a lowercase letter, may contain lowercase letters, digits, `.`, `_`, `-`, max 100 chars; cannot start with `builtin.`, and `picloom.` is reserved for official extensions |
| `version`       | Yes      | Standard SemVer string (e.g. `1.0.0`, `1.0.0-rc.1`), max 64 chars; `package.json` version does not affect the installed version                                                                          |
| `kind`          | Yes      | `"path" \| "storage" \| "processor"`                                                                                                                                                                     |
| `apiVersion`    | No       | Host protocol version, defaults to `1`                                                                                                                                                                   |
| `author`        | No       | Author name shown in the dashboard, max 200 chars                                                                                                                                                        |
| `defaultLocale` | Yes      | Default locale (canonical BCP 47, e.g. `en-US`)                                                                                                                                                          |
| `messages`      | Yes      | Localization dictionary; `defaultLocale` must include `"package.name"` and may include `"package.description"`. See [Localization Dictionaries](./schema.md#localization-dictionaries)                   |

Path and storage plugins place `configSchemaVersion`, `configSchema`, and `createInstance` at the top level; processor plugins place them per stage inside `stages`.

## 4. Build and Install

```sh
bun run typecheck
bun run build
```

The output package is written to `dist/<id>-<version>.zip` and contains the extracted `plugin.json`, bundled `index.js`, auto-bundled `workers/*.js` from `src/workers/*.ts`, optional `assets/**`, and license files.

1. Log in to Picloom as Owner, open **Plugins** under **Configuration**, upload the generated ZIP, and click **Install**.
2. Go to **Upload Profiles**, create a profile, select your path plugin, and set the public prefix to `/photos/`.
3. Upload an image and verify that the returned URL looks like `/photos/albums/2026/10/20/<fileId>.png` and loads normally.

## Next Steps

- Continue by plugin type: [Path Plugins](./plugin-path.md), [Storage Plugins](./plugin-storage.md), [Processor Plugins](./plugin-api.md)
- Add configuration forms, secrets, Sharp, or Workers: [Config, Secrets & Host Services](./plugin-config.md)
- Write unit tests, handle errors, and ship upgrades: [Errors, Testing & Packaging](./plugin-errors.md)
- List your plugin in the Marketplace: [Publishing to the Marketplace](./marketplace.md)
