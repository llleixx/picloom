# Access Processing

Access processing runs on demand when a public image is requested and misses the derived cache (requests without query parameters also trigger it, which works for fixed watermarks; requests with query parameters like `?width=320` enable on-demand thumbnails). It only transforms the response image without modifying the stored original, and the output is cached by the host by default.

## Complete Example

The example below generates dynamic thumbnails via `?width=320` and returns `pass` immediately when `width` is omitted—avoiding any storage read:

<<< ../../../../examples/access/src/index.ts

After installing, add **Example thumbnail** to the global `Access pipeline` under **Pipelines**, enable the `width` parameter, and open an image URL with `?width=320` to verify resizing.

## Interface Reference

```ts
process(
  input: AccessProcessorInput,
  context: PipelineContext,
): Promise<ImageProcessResult>;
```

### Input

| Field                 | Description                                                                                                                                                      |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `params`              | Request parameters parsed and validated from the URL query string                                                                                                |
| `metadata`            | Metadata of the current image; check this first to decide whether processing is needed                                                                           |
| `getFile()`           | `() => Promise<FileInput>`, **lazily** fetches the current image object on demand; returning `pass` without calling `getFile()` avoids unnecessary storage reads |
| `limits`              | `{ maxDimension: number; maxPixels: number }`, per-dimension and total pixel limits                                                                              |
| `writeOutput(source)` | `(source: ReadableStream<Uint8Array> \| Uint8Array) => Promise<OutputToken>`, writes the derived image and resolves to an `OutputToken`                          |

`context` provides `signal`, `requestId`, structured `log`, and `data` shared across steps in the same access pipeline run (`record` and `organization` are not available in the access stage).

### Return Value

```ts
type ImageProcessResult =
  | { status: "pass" }
  | { status: "replace"; output: OutputToken }
  | { status: "reject"; reason: string }
  | { status: "unsupported"; reason?: string };
```

Each status has the same semantics as in [Upload Processing](./upload.md#return-value).

## Cache Control

Access processing allows the host to share derived caches by default (cache hits bypass the pipeline). If your plugin's output depends on time, randomness, or other uncacheable factors, disable caching statically in `stages.access`:

```ts
stages: {
  access: {
    configSchemaVersion: 1,
    cacheable: false,
    // ...
  },
},
```

> Do not use access processors for "per-request hit counters or notifications"—besides the host cache, browser and CDN caches also prevent repeat requests from reaching Picloom.
