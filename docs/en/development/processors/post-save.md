# Post-Save Processing

Post-save processing runs asynchronously in the background after an image is published. It is suited for content moderation (block/delete), Webhook notifications, asynchronous transcoding replacement, or auto-organization.

> Because execution is asynchronous, post-save processing has not finished yet when an upload completes—an image may already be accessible before moderation completes.

## Complete Example

The example below checks image width, returns `block` when the threshold is exceeded, and records the actual width and threshold in `details` for display on the image details panel in the dashboard:

<<< ../../../../examples/post-save/src/index.ts

After installing, create a **Post-Save Pipeline** under **Pipelines**, add **Example width review**, and bind it to an Upload Profile to test.

## Interface Reference

```ts
process(
  input: PostSaveProcessInput,
  context: PostSaveContext,
): Promise<PostSaveResult>;
```

### Input

| Field                 | Description                                                                                                                                                                                                                              |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `operationId`         | Operation ID for this step; stays constant across job retries and can be used to deduplicate external notifications                                                                                                                      |
| `record`              | File identity, owner, and current organization                                                                                                                                                                                           |
| `publicPath` / `url`  | Public path and full URL (`url` may be a relative path if no site domain is configured)                                                                                                                                                  |
| `file`                | Current image (which may have been replaced by a prior step); read bytes from `file` rather than fetching `url`                                                                                                                          |
| `currentDisposition`  | Accumulated disposition from prior steps: `"pass" \| "block" \| "delete"`                                                                                                                                                                |
| `previousResults`     | `readonly Readonly<PostSaveStepResult>[]`, results of completed steps in this attempt; each entry includes `stepId`, `pluginId`, `pluginVersion`, `completedAt` (Unix ms timestamp), `status`, and optional `organization?` / `details?` |
| `limits`              | `{ maxDimension: number; maxPixels: number }`, per-dimension and total pixel limits                                                                                                                                                      |
| `writeOutput(source)` | `(source: ReadableStream<Uint8Array> \| Uint8Array) => Promise<OutputToken>`, writes the replacement image and resolves to an `OutputToken`                                                                                              |

`context` provides `signal`, `requestId`, `log`, step-shared `data`, and `organization` for registered users' images.

### Return Value {#return-value}

```ts
type PostSaveResult = {
  readonly organization?: OrganizationUpdate;
  readonly details?: Config;
} & (
  | { readonly status: "pass" | "block" | "delete" }
  | { readonly status: "replace"; readonly output: OutputToken }
);
```

| `status`  | Host behavior                                                                                                                                               |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pass`    | Keep the current image and accumulated disposition, and continue to the next step                                                                           |
| `replace` | Pass the new content to subsequent steps; if the entire pipeline succeeds and is not deleted, publish the replacement while keeping the original public URL |
| `block`   | Accumulate a "block" disposition and continue to the next step                                                                                              |
| `delete`  | Accumulate a "delete" disposition and continue to the next step                                                                                             |

- **Disposition precedence**: Accumulated as `delete > block > pass`. Once an earlier step returns `block` or `delete`, a later `pass` or `replace` cannot revert it.
- **`details` summary**: Any JSON object; shown in the image details view and passed to subsequent steps (total serialized size across the pipeline is capped at 64 KiB). Do not put secrets or image bytes in `details`.
- **Failures and retries**: `post_save` has no `unsupported` return status; throw `new PluginError("UNSUPPORTED", ...)` for unsupported inputs (`retryable: false` by default, so automatic retries stop immediately while the published original stays available). If a later step throws an error, intermediate `replace` outputs are not published, whereas earlier `block`/`delete` dispositions still take effect. Background retries restart from the first step of the pipeline—use `operationId` to deduplicate external notifications.
