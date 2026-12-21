# Path Plugins

Path plugins run **after `upload` processing completes** to generate relative paths (such as `2026/10/18/abc.jpg`) from the final image metadata. Public URL prefixes (such as `/photos/`) are prepended by Upload Profiles, and storage directories are managed by storage plugins—a path plugin only returns string keys.

## Complete Example

The 33-line example below implements a path plugin keyed by UTC date and file ID. You can copy it directly into `src/index.ts` (replace `id` and `version` before distributing):

<<< ../../../examples/path/src/index.ts

After installing, create an Upload Profile in the dashboard, select **Example date path**, set the public prefix to `/photos/`, and upload an image to see the generated UTC date-based URL.

## Interface Reference

The object returned by `createInstance` only needs to implement `generate`:

```ts
generate(
  input: {
    readonly record: FileContext;
    readonly metadata: Readonly<Metadata>;
    readonly originalName?: string;
  },
  context: Context,
): Promise<{ logicalKey: string; storageKey?: string }>;
```

### Input

| Field          | Description                                                                                                                                                                                                       |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `record`       | File ID (`record.id`), creation time (`createdAt` Unix ms timestamp), origin, owner, and organization data; see [File Context and Organization](./plugin-config.md#file-context-and-organization)                 |
| `metadata`     | Final image metadata after upload processing: `mimeType: string \| null`, `byteSize: number \| null`, `width: number \| null`, `height: number \| null`, plus optional `animated?: boolean` and `alpha?: boolean` |
| `originalName` | Optional original filename. Sanitize special characters before embedding it into a path—never use it verbatim                                                                                                     |
| `context`      | Contains abort `signal: AbortSignal`, `requestId: string`, and `log(level, event, fields?)`                                                                                                                       |

### Return Value

| Field        | Required | Description                                                                     |
| ------------ | -------- | ------------------------------------------------------------------------------- |
| `logicalKey` | Yes      | Relative public path appended after the Upload Profile's public prefix          |
| `storageKey` | No       | Object key passed to storage plugins; **defaults to `logicalKey` when omitted** |

Returning `logicalKey` alone is enough for most cases. To decouple the public URL path from the underlying storage key, return both:

```ts
return {
  logicalKey: "2026/10/18/abc.jpg", // Public URL: /photos/2026/10/18/abc.jpg
  storageKey: "objects/abc.jpg", // Storage key: objects/abc.jpg
};
```

## Path Constraints and Notes

- **Valid relative paths**: Must not start with `/`, and must not contain empty segments (`//`), `.`, `..`, backslashes, control characters, or `?`, `#`, `:`. Maximum length is 2048 characters. Validate with `logicalKey(key: string): string` exported from `@picloom/plugin-sdk` (returns `key` unchanged if valid, or throws `PluginError("INVALID_INPUT")`).
- **Do not add domains or URL-encode**: Return the raw relative path; the host handles URL encoding and prefix joining.
- **Keep keys unique**: Including `record.id` in the filename avoids collisions; never share a `storageKey` across different files.
- **Applies only to future uploads**: Changing config or upgrading a path plugin does not rewrite existing image URLs.
- **Failure handling**: Throw [`PluginError`](./plugin-errors.md#pluginerror) when a format is unsupported or a path cannot be generated; the upload will abort immediately.
