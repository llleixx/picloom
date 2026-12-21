# Errors, Testing & Packaging

This page covers four topics: throwing errors, handling cancellation and cleanup, writing local unit tests, and packaging/upgrading plugin versions.

## 1. Error Handling {#pluginerror-fields}

First separate **business outcomes** from **execution errors**:

- No processing needed → return `pass`
- Format not applicable (e.g., GIF passed to a static resizer) → return `unsupported`
- Blocked by business rule (e.g., moderation violation, disallowed type) → return `reject`, or `block` / `delete`
- Network timeout, authentication failure, disk I/O error, or other **inability to complete** → throw `PluginError`

### `PluginError` {#pluginerror}

```ts
import { PluginError } from "@picloom/plugin-sdk";

throw new PluginError("NETWORK", "Upload timed out", {
  retryable: true, // Transient failure eligible for retry; defaults to false
  cause: err, // Optional, for debugging only
});
```

Standard error codes (mapped automatically by the host to `PLUGIN_*` HTTP error codes—core never needs plugin-specific codes):

| Code                               | When to use                                                         |
| ---------------------------------- | ------------------------------------------------------------------- |
| `INVALID_CONFIG` / `INVALID_INPUT` | Invalid persistent configuration / invalid request input or locator |
| `ACCESS_DENIED`                    | Invalid credentials, authentication, or permission denied           |
| `NOT_FOUND` / `CONFLICT`           | Object does not exist / state conflict                              |
| `RESOURCE_LIMIT` / `RATE_LIMITED`  | File too large, quota exceeded / upstream rate limit                |
| `UNSUPPORTED`                      | Unsupported operation or format                                     |
| `NETWORK` / `IO` / `SERVICE`       | Network timeout / local I/O failure / upstream service error        |
| `INVALID_DATA` / `FAILED`          | Corrupted response or uncategorized failure                         |

- Setting `retryable: true` marks a transient failure so background jobs (writes, deletes, post-save processing) retry automatically per retry policy; synchronous upload and access requests do not turn into background jobs.
- A timeout or disconnect does not guarantee the remote side failed to execute—use the host-provided `operationId` as an idempotency key when deduplication is needed.

---

## 2. Cancellation and Disposal {#cancellation-and-disposal}

### Handling Abort Signals

Pass `context.signal` to network requests, and call `signal.throwIfAborted()` between expensive steps. For resources with `destroy()` such as Sharp, wrap operations with `withAbortSignal`:

```ts
signal.throwIfAborted();
const res = await fetch(url, { signal });
```

### Disposing Instances (`dispose`) {#instance-lifecycle}

If `createInstance` allocates long-lived resources such as connection pools or interval caches, implement the optional `dispose()` method on the returned instance:

```ts
async createInstance({ config }) {
  const client = createClient(config);
  return {
    async write(input, ctx) { /* ... */ },
    async dispose() {
      await client.close();
    },
  };
}
```

The host calls `dispose()` on shutdown, instance deletion, or config reload (waiting for any in-flight requests on the old instance to finish first). Workers started via `services.package.createWorker()` are terminated automatically by the host.

---

## 3. Unit Testing {#unit-testing}

`definePlugin({...})` returns `{ manifest, module }`: path and storage hooks live on `plugin.module.createInstance`, while processor hooks live on `plugin.module.stages.<stage>.createInstance`.

You can test plugin logic directly with `@picloom/plugin-sdk/testing` without running a full Picloom server:

```ts
import { expect, test } from "bun:test";
import {
  createMemoryFile,
  createTestContext,
  createTestOutputStore,
  createTestRecord,
  createTestServices,
} from "@picloom/plugin-sdk/testing";
import resizePlugin from "../src/index";

test("resizes wide image", async () => {
  const services = createTestServices({ packageRoot: process.cwd() });
  const bytes = await services.images
    .sharp({
      create: { width: 2000, height: 1000, channels: 3, background: "#336699" },
    })
    .png()
    .toBuffer();

  const instance = await resizePlugin.module.stages.upload.createInstance({
    id: "test-step",
    config: { width: 1280 },
    services,
  });
  const outputs = createTestOutputStore();
  const res = await instance.process(
    {
      params: {},
      file: createMemoryFile(bytes, {
        mimeType: "image/png",
        width: 2000,
        height: 1000,
      }),
      record: createTestRecord({ id: "abc" }),
      limits: { maxDimension: 8192, maxPixels: 40_000_000 },
      writeOutput: outputs.writeOutput,
    },
    createTestContext(),
  );
  expect(res.status).toBe("replace");
  if (res.status === "replace") {
    const meta = await services.images
      .sharp(outputs.readOutput(res.output))
      .metadata();
    expect(meta.width).toBe(1280);
  }
});
```

Helpers provided by `@picloom/plugin-sdk/testing`:

| Function signature                               | Description                                                                                                                                                                  |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `createTestServices({ secrets?, packageRoot? })` | Creates an in-memory `InstanceServices` (includes real `sharp`, package asset loading, a `logs` array, and `disposeWorkers()` for manual Worker cleanup)                     |
| `createTestContext(signal?, ownerId?)`           | Creates a test context with `signal`, `data`, `organization`, and a `logs` array (pass `null` as `ownerId` to simulate a guest)                                              |
| `createTestRecord(overrides?)`                   | Generates a test `FileContext` with optional overrides for `{ id, createdAt, ownerId, origin, organization }`                                                                |
| `createMemoryFile(bytes, metadata?, signal?)`    | Builds an in-memory `FileInput` from `Uint8Array` (`mimeType` defaults to `"image/png"`, pass `null` explicitly for unknown MIME, `byteSize` defaults to `bytes.byteLength`) |
| `createTestOutputStore(signal?)`                 | Returns `{ writeOutput, readOutput(token): Uint8Array }` to capture and inspect processor output bytes (supports aborting pending streams via `signal`)                      |

---

## 4. Packaging and Distribution {#packaging}

The standalone scaffold comes preconfigured with typechecking, offline validation, and packaging scripts:

```sh
bun run typecheck  # Static TypeScript typecheck
bun run check      # Offline manifest and bundle structure validation
bun run build      # Bundle and output dist/<id>-<version>.zip
```

Generated ZIP contents (200 MiB max, 400 MiB unpacked):

```text
plugin.json       # Extracted automatically from definePlugin during build
index.js          # Bundled ESM entry including JS dependencies
workers/*.js      # Optional, from src/workers/*.ts
assets/**         # Optional, from assets/
LICENSE* / THIRD_PARTY_NOTICES / licenses/**  # Optional bundled licenses
```

- Picloom **does not** run `bun install` when installing a plugin—all third-party JS dependencies are bundled into the entry point. Node built-ins (`node:*`) are provided natively by Bun, and Sharp is supplied via `services.images.sharp`.
- The build loads the entry file to extract the manifest; do not perform network requests or file writes at module top level.
- To list a public release in the dashboard Plugin Marketplace, see [Publishing to the Marketplace](./marketplace.md).

---

## 5. Version Upgrades and Config Migration {#upgrade-config}

Installing the same `id` and `version` twice is not allowed; bump `version` when releasing changes. Installing a new version does not automatically migrate existing instances—administrators choose **Upgrade configurations**, select the **Target version**, run **Preview upgrade**, and click **Save upgrade** in the dashboard.

### `migrateConfig` {#migrateconfig}

Implement `migrateConfig` only when changing `configSchema` in an incompatible way (alongside bumping `configSchemaVersion`) to transform existing configs into the new shape:

```ts
configSchemaVersion: 2,
async migrateConfig({ from, config }) {
  if (from.configSchemaVersion === 1) {
    const { width, ...rest } = config;
    return { ...rest, maxWidth: width ?? 1280 };
  }
  return config;
},
```

- `from` provides `{ pluginVersion, configSchemaVersion }`, and `config` contains both regular fields and decrypted secrets. Whenever the target version defines `migrateConfig`, it is called to build the upgrade preview; on confirmation, the host validates and saves the configuration submitted by the administrator.
- The host does not backfill default values onto the returned object—populate any newly required fields in `migrateConfig` or leave them for the administrator to fill in on the upgrade preview form (preview validates against the target `configSchema`; `validateConfig` and immutable field constraints are enforced on save).
- Throwing inside `migrateConfig` aborts the upgrade with `PLUGIN_MIGRATION_FAILED` without modifying the existing instance. To surface field-level hints to the administrator, return the transformed object and let the target schema or `validateConfig` report field errors.
- If `migrateConfig` is omitted, the host validates the old config directly against the new schema; compatible upgrades pass preview immediately.
