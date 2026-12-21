# Upload Processing

Upload processing runs synchronously before the image is written to storage. It is suited for resizing, format conversion, watermarking, or auto-organizing images before saving. The image produced by this stage becomes the final stored original.

## Complete Example

The example below uses the host-provided `services.images.sharp` to scale down static images wider than 1280px, while allowing an optional `width` request parameter to override the target width per upload:

<<< ../../../../examples/processor/src/index.ts

After installing, create an **Upload Pipeline** in **Pipelines** under **Configuration**, add **Example resize**, and bind it to an Upload Profile to test.

## Interface Reference

```ts
process(
  input: UploadProcessInput,
  context: UploadProcessContext,
): Promise<UploadResult>;
```

### Input

| Field                 | Description                                                                                                                                                                                                                                                     |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `params`              | Request parameters passed on this upload and enabled on the pipeline step (excluding static config)                                                                                                                                                             |
| `file`                | Current image; read metadata via `file.metadata` and bytes via `file.openRead()` or `file.readBytes()`                                                                                                                                                          |
| `record`              | File identity, owner, and organization snapshot                                                                                                                                                                                                                 |
| `limits`              | `{ maxDimension: number; maxPixels: number }`, host-configured dimension and pixel limits to pass to decoders like Sharp to prevent memory exhaustion                                                                                                           |
| `writeOutput(source)` | `(source: ReadableStream<Uint8Array> \| Uint8Array) => Promise<OutputToken>`, writes the replacement bytes or stream and resolves to an opaque `OutputToken` (for small/medium files, you can pass `await image.toBuffer()` directly without stream conversion) |

In addition to `signal`, `requestId`, `log`, and step-shared `data`, `context` provides `context.organization` to look up or create tags and collections for registered users (see [File Context and Organization](../plugin-config.md#file-context-and-organization)).

### Return Value {#return-value}

```ts
type UploadResult =
  | { status: "pass"; organization?: OrganizationUpdate }
  | {
      status: "replace";
      output: OutputToken;
      organization?: OrganizationUpdate;
    }
  | { status: "reject"; reason: string }
  | { status: "unsupported"; reason?: string };
```

| `status`      | Host behavior                                                                                                                                           |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pass`        | Keep the current image unchanged and proceed to the next step                                                                                           |
| `replace`     | Replace the current image with `output` from `await writeOutput(...)` and proceed to the next step                                                      |
| `reject`      | Reject by business rule; abort the upload immediately and return `reason`                                                                               |
| `unsupported` | Image is not applicable (e.g., animated image); follow the step's **Unsupported behavior** setting (**Skip if unsupported** or **Stop if unsupported**) |

- **Updating organization**: `organization: { tagIds?, collectionIds? }` **replaces the entire list** for each provided field (omitting a field preserves its current value; passing `[]` clears it; to **append** a tag while keeping existing ones, merge `[...record.organization.tags.map((t) => t.id), newTag.id]`). Limited to 100 IDs per field and only valid for registered users' own tags/collections.
- **Execution errors**: Throw [`PluginError`](../plugin-errors.md#pluginerror) for network, I/O, or internal failures—do not disguise them as `unsupported`.
