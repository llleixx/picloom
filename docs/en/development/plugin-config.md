# Config, Secrets & Host Services

This page covers the four core building blocks of plugin development: declaring config and request parameters, reading encrypted secrets, calling host services (Sharp / files / package assets / Workers), and using context, organization, and SDK helpers.

## 1. Declaring Config and Request Parameters

### Static Configuration (`configSchema`)

Declare administrator-facing settings using a JSON Schema subset. `definePlugin` automatically infers the `config` type in `createInstance` and `validateConfig`:

```ts
configSchemaVersion: 1,
configSchema: {
  type: "object",
  properties: {
    width: {
      type: "integer",
      minimum: 1,
      default: 1280,
      "x-ui": { labelKey: "width.label" },
    },
  },
  required: ["width"],
},
```

- When a plugin has no settings, you may omit `configSchema`, but `configSchemaVersion` is still required (e.g. `1`).
- `default` only initializes new forms in the dashboard; saving or API submissions do not silently backfill missing fields, so mark mandatory fields in `required`.
- See [Config Schema & Localization](./schema.md) for all supported keywords, UI hints, and localization rules.

### Request Parameters (`paramsSchema`)

The `upload` and `access` stages can add `paramsSchema` alongside `configSchema` so callers can pass per-request parameters (such as `?width=800` or `params={"width":800}` in an upload form):

```ts
paramsSchema: {
  type: "object",
  properties: {
    width: { type: "integer", minimum: 1, maximum: 8192 },
  },
},
```

When creating a pipeline step in the dashboard, all declared **Request parameters** are enabled by default and can be toggled off by the administrator. At runtime, read `input.params` and apply your own precedence:

```ts
const width = params.width ?? config.width;
```

> Request parameters only support a flat object of optional strings, numbers, or booleans. `post_save` does not support request parameters.

### Custom Validation (`validateConfig`)

To validate cross-field constraints that JSON Schema cannot express (such as `minWidth <= maxWidth`), add an optional `validateConfig`:

```ts
async validateConfig(config) {
  return config.minWidth > config.maxWidth
    ? [{ path: "/maxWidth", message: "maxWidth must be >= minWidth" }]
    : [];
},
```

The input includes both regular config and sensitive fields. Return an empty array when valid; `path` is an optional JSON Pointer (omit for a config-wide error), and `message` is returned verbatim to the caller.

---

## 2. Instance Lifecycle and Secrets

After configuration is saved in the dashboard, the host calls `createInstance({ id, config, services })` to create a runtime instance:

- `id: string` is the unique ID of the plugin configuration instance (Storage Source ID, path instance ID, or pipeline step ID).
- Saving changes in the dashboard (including replacing only secret fields) calls `dispose()` on the old instance and creates a new one via `createInstance`.
- One instance handles multiple concurrent requests. Only store read-only configuration, reusable clients, or runtime caches in its closure—**never store per-request state in the instance closure**.

### Reading Secrets (`x-sensitive`)

Mark password or token fields with `"x-sensitive": true` in `configSchema`. They are encrypted and stored separately, omitted from `config` (nested objects and sensitive arrays keep their nested shape in the secrets object), and loaded on demand via `services.readSecrets()`:

```ts
readSecrets(): Promise<Readonly<TSecrets>>;
```

```ts
// Load decrypted read-only secrets on demand (missing if optional & unset; {} if none declared)
const secrets = await services.readSecrets();
const token = secrets.token ?? "";
```

---

## 3. Host Services (`services`)

`services` passed to `createInstance` provides:

| Member                  | Signature / Description                                                                                                                                                                              |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `services.images.sharp` | Built-in `sharp` module supplied by the host; reuse it directly instead of bundling native Sharp into your ZIP                                                                                       |
| `services.log`          | `(level: "info" \| "warn" \| "error", event: string, fields?: LogFields) => void` (`LogFields` values are `string \| number \| boolean \| null`), writes structured logs tagged with the instance ID |
| `services.readSecrets`  | `() => Promise<Readonly<TSecrets>>`, reads encrypted credentials for the current instance                                                                                                            |
| `services.package`      | Reads read-only files bundled in the package or starts managed Workers (see below)                                                                                                                   |

### Package Assets and Workers (`services.package`)

Place models, fonts, or other static files in `assets/`, and background Worker sources in `src/workers/*.ts` (built automatically into `workers/*.js`). Access them using paths relative to the package root:

```ts
interface PackageResources {
  resolveAsset(relativePath: string): Promise<string>; // Returns absolute disk path
  readAsset(relativePath: string): Promise<Uint8Array>; // Reads bytes into memory
  openAsset(relativePath: string): Promise<ReadableStream<Uint8Array>>; // Opens a read-only stream
  createWorker(entry: string): Worker; // Starts a standard Web Worker
}
```

```ts
const bytes = await services.package.readAsset("assets/banner.txt");
const worker = services.package.createWorker("workers/classifier.js");
```

Workers created via `createWorker` are tracked by the host and automatically terminated when the instance's `dispose()` runs.

---

## 4. Call Context, Files, and Organization

### Call Context (`context`) {#call-context}

Each method invocation receives an isolated `context`:

| Member                 | Signature / Description                                                                                                                                                                                                                                             |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `context.signal`       | `AbortSignal`; pass to `fetch`, stream operations, or `withAbortSignal` to handle cancellation and timeouts                                                                                                                                                         |
| `context.requestId`    | `string`; trace ID for the current request or background job                                                                                                                                                                                                        |
| `context.log`          | `(level: "info" \| "warn" \| "error", event: string, fields?: LogFields) => void` (`LogFields` values are `string \| number \| boolean \| null`)                                                                                                                    |
| `context.data`         | Processor plugins only; synchronous `get(ns: string): Json \| undefined` (returns `undefined` if unset) and `set(ns: string, value: Json): void` to share temporary JSON across steps in the same pipeline run (256 KiB total serialized limit; throws if exceeded) |
| `context.organization` | `upload` and `post_save` stages only; manages tags and collections for the image owner                                                                                                                                                                              |

### File Input and Output {#file-io}

The host passes image data via `FileInput`, abstracting away temporary file storage:

| Member                     | Signature / Description                                                                                                                                                                                                                                                                                        |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `file.metadata`            | `Readonly<{ mimeType: string \| null; byteSize: number \| null; width: number \| null; height: number \| null; animated?: boolean; alpha?: boolean }>`                                                                                                                                                         |
| `file.openRead()`          | `() => Promise<ReadableStream<Uint8Array>>`, best for streaming large files                                                                                                                                                                                                                                    |
| `file.readBytes(options?)` | `(options?: { maxBytes?: number; signal?: AbortSignal }) => Promise<Uint8Array>`; throws `PluginError("RESOURCE_LIMIT")` if `maxBytes` is exceeded, and accepts an optional timeout `signal` (omitting `maxBytes` buffers the entire current input; imported images are not constrained by upload size limits) |

When a processor plugin outputs a replacement image, call `await input.writeOutput(stream | Uint8Array)` to obtain an opaque `OutputToken` (do not construct it or inspect its properties) and return `{ status: "replace", output }`.

### File Context and Organization {#file-context-and-organization}

The `upload`, `path`, and `post_save` stages receive a file snapshot in `input.record`:

```ts
interface FileContext {
  readonly id: string;
  readonly createdAt: number; // Unix ms timestamp
  readonly origin: {
    readonly kind: "upload" | "import";
    readonly userId: string | null;
  };
  readonly ownerId: string | null; // Registered user ID; null for guest images
  readonly organization: {
    readonly tags: readonly { readonly id: string; readonly name: string }[];
    readonly collections: readonly {
      readonly id: string;
      readonly name: string;
    }[];
  };
}
```

Full `context.organization` signature (`limit` defaults to `50`, range `1–100`; `offset` defaults to `0`):

```ts
interface OrganizationWriter {
  listTags(query?: {
    q?: string;
    limit?: number;
    offset?: number;
  }): Promise<{ items: { id: string; name: string }[]; total: number }>;
  listCollections(query?: {
    q?: string;
    limit?: number;
    offset?: number;
  }): Promise<{ items: { id: string; name: string }[]; total: number }>;
  ensureTag(input: { name: string }): Promise<{ id: string; name: string }>;
  ensureCollection(input: {
    name: string;
  }): Promise<{ id: string; name: string }>;
}
```

- **Guest image restriction**: When `record.ownerId === null`, `context.organization` still exists as an object, but calling any method or returning non-empty organization updates throws an error—always check `if (record.ownerId)` first.
- **Appending while preserving existing items**: Returning `organization.tagIds` sets the final tag list; to **append** to existing tags, merge the existing IDs:

```ts
if (record.ownerId) {
  const tag = await context.organization.ensureTag({ name: "Landscape" });
  const tagIds = [...record.organization.tags.map((t) => t.id), tag.id];
  return { status: "pass", organization: { tagIds } };
}
```

---

## 5. SDK Helper Subpaths {#sdk-helper-subpaths}

| Import path                       | Function signature                                                                                                                                                                                                  | Purpose                                                                                                                                                                                          |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `@picloom/plugin-sdk` (and `/fs`) | `logicalKey(key: string): string`                                                                                                                                                                                   | Validates a relative path key; returns it if valid or throws `PluginError("INVALID_INPUT")`                                                                                                      |
| `@picloom/plugin-sdk` (and `/fs`) | `withAbortSignal<T extends { destroy(): unknown }, R>(resource: T, signal: AbortSignal \| undefined, op: () => Promise<R>): Promise<R>`                                                                             | Calls `resource.destroy()` automatically if `signal` aborts or `op` throws (useful around Sharp instances)                                                                                       |
| `@picloom/plugin-sdk` (and `/fs`) | `retainStream(stream: ReadableStream<Uint8Array>, release: () => void \| Promise<void>, signal?: AbortSignal): ReadableStream<Uint8Array>`                                                                          | Wraps a returned stream to run `release` cleanup when reading finishes, errors, or cancels                                                                                                       |
| `@picloom/plugin-sdk/fs`          | `contained(root: string, key: string): string`                                                                                                                                                                      | Pure path resolution ensuring `key` stays within `root`; returns an absolute path                                                                                                                |
| `@picloom/plugin-sdk/fs`          | `safePath(root: string, key: string, createParents = false): Promise<string>`                                                                                                                                       | Verifies path containment without symlinks; creates parent directories when `createParents` is `true`                                                                                            |
| `@picloom/plugin-sdk/fs`          | `writeStream(path: string, stream: ReadableStream<Uint8Array>, limit: number, signal?: AbortSignal): Promise<number>`                                                                                               | Writes a stream exclusively (`wx`) with `fsync`, throws `RESOURCE_LIMIT` above `limit` bytes, and returns bytes written                                                                          |
| `@picloom/plugin-sdk/fs`          | `remove(path: string): Promise<void>`                                                                                                                                                                               | Removes a file, ignoring `ENOENT` if absent                                                                                                                                                      |
| `@picloom/plugin-sdk/http`        | `timeoutSignal(signal: AbortSignal, timeoutMs: number): AbortSignal`                                                                                                                                                | Combines a request abort signal with a millisecond timeout signal                                                                                                                                |
| `@picloom/plugin-sdk/http`        | `safeHttpUrl(raw: unknown, options?: { httpsOnly?: boolean; redactTokens?: readonly string[] }): string`                                                                                                            | Validates an HTTP(S) URL without embedded credentials or leaked sensitive substrings; throws `INVALID_DATA` if invalid                                                                           |
| `@picloom/plugin-sdk/http`        | `withMultipart<T>(file: FileInput, fieldName: string, filename: string, fields: Record<string, string>, signal: AbortSignal, send: (body: ReadableStream<Uint8Array>, headers: Headers) => Promise<T>): Promise<T>` | Streams a `multipart/form-data` request body with `Content-Length` without buffering the whole image and verifies transmitted byte count                                                         |
| `@picloom/plugin-sdk/scan`        | `scanScope(scope?: string): string`                                                                                                                                                                                 | Trims whitespace and leading/trailing `/`, and validates non-empty values as relative path segments                                                                                              |
| `@picloom/plugin-sdk/scan`        | `encodeCursor(scope: string, state: unknown): string`                                                                                                                                                               | Encodes scan scope and custom pagination state into a `base64url` cursor (max `32,768` chars; throws `INVALID_INPUT` if exceeded)                                                                |
| `@picloom/plugin-sdk/scan`        | `decodeCursor<T>(cursor: string \| undefined, scope: string): T \| null`                                                                                                                                            | Validates cursor length (`<= 32,768`), format version, and matching `scope` (returns `null` when `cursor === undefined`; throws `INVALID_INPUT` on mismatch; plugin validates `state` structure) |
