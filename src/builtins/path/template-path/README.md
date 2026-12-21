# Template Path

[English](https://github.com/llleixx/picloom/blob/main/src/builtins/path/template-path/README.md) | [简体中文](https://github.com/llleixx/picloom/blob/main/src/builtins/path/template-path/README.zh-CN.md)

## Purpose

Build custom public image paths and optional storage paths from upload timestamps, sanitized source filenames, image metadata, and file IDs.

`builtin.template-path` · `path`

## Configuration

Select **Template Path** in **Configuration → Upload profiles**, enter a public path template and IANA time zone, and optionally set a separate storage path template under advanced options.

| Field             | Meaning                               | Required | Default                                                           | Constraints                                                                          |
| ----------------- | ------------------------------------- | -------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `template`        | Public path template                  | Yes      | `{year}/{month}/{day}/{original_name[:40] \|\| 'image'}-{id[:8]}` | Non-empty relative path pattern without a trailing file extension                    |
| `timezone`        | Time zone for date and time variables | No       | `UTC`                                                             | Valid IANA time zone (for example `UTC` or `Asia/Shanghai`); empty defaults to `UTC` |
| `storageTemplate` | Storage path template (advanced)      | No       | `""`                                                              | Leave empty to match `logicalKey`; supports `{logical_key}` when set                 |

## Variables and syntax

### Variables

| Variable        | Example                                | Description                                                              |
| --------------- | -------------------------------------- | ------------------------------------------------------------------------ |
| `id`            | `1234567812344abc8def123456789abc`     | 32-character lowercase hexadecimal file ID without hyphens               |
| `uuid`          | `12345678-1234-4abc-8def-123456789abc` | Full 36-character UUID                                                   |
| `year`          | `2026`                                 | 4-digit year in `timezone`                                               |
| `month`         | `12`                                   | 2-digit month (`01`–`12`)                                                |
| `day`           | `07`                                   | 2-digit day (`01`–`31`)                                                  |
| `hour`          | `19`                                   | 2-digit 24-hour clock hour (`00`–`23`)                                   |
| `minute`        | `45`                                   | 2-digit minute (`00`–`59`)                                               |
| `second`        | `09`                                   | 2-digit second (`00`–`59`)                                               |
| `timestamp`     | `1796643909`                           | 10-digit Unix timestamp in seconds                                       |
| `timestamp_ms`  | `1796643909123`                        | 13-digit Unix timestamp in milliseconds                                  |
| `original_name` | `screenshot-1`                         | Sanitized source filename without extension; `""` when absent            |
| `ext`           | `webp`                                 | Final image extension without a dot, usable as a directory or prefix     |
| `width`         | `1920`                                 | Final pixel width, or `""` when unavailable                              |
| `height`        | `1080`                                 | Final pixel height, or `""` when unavailable                             |
| `logical_key`   | `2026/12/07/screenshot-1-12345678`     | Available in `storageTemplate` only: rendered public path without `.ext` |

### Slicing, modifiers, and fallbacks

Inside `{...}`, combine code-point slices, pipe modifiers, and `||` fallbacks:

- **Slice `[start:end]`**: `{id[:8]}` takes the first 8 characters, `{year[-2:]}` takes the last 2 characters, and `{id[0:2]}/{id[2:4]}` creates two 2-character shard directories. Slicing operates on Unicode code points so CJK characters and emoji are never split mid-character; slicing `original_name` or `slug` output trims leading and trailing `.`, `-`, and `_`.
- **Modifiers `| lower`, `| upper`, `| slug`**: `lower` and `upper` change case; `slug` strips diacritics, lowercases ASCII letters, folds non-`[a-z0-9]` runs into `-`, and trims edge hyphens (non-Latin-only names become `""`, triggering `||`). A slice can follow a modifier, such as `{original_name | slug[:32]}`.
- **Fallback `||`**: Evaluates left to right and picks the first non-empty string, accepting another variable chain or a single- or double-quoted literal (for example `{original_name[:40] || 'image'}` or `{original_name[:40] || id[:8]}`).

## Usage examples

For `screenshot (1).png` uploaded on `2026-12-07` and converted to WebP with file ID `12345678-1234-4abc-8def-123456789abc`:

| Scenario                                         | `template`                                                        | `storageTemplate`                    | Result                                                                   |
| ------------------------------------------------ | ----------------------------------------------------------------- | ------------------------------------ | ------------------------------------------------------------------------ |
| Readable filename with collision guard (default) | `{year}/{month}/{day}/{original_name[:40] \|\| 'image'}-{id[:8]}` | _(empty)_                            | `2026/12/07/screenshot-1-12345678.webp`                                  |
| ASCII-only slug with fallback                    | `{year}/{month}/{original_name \| slug[:32] \|\| 'img'}-{id[:8]}` | _(empty)_                            | `2026/12/screenshot-1-12345678.webp`                                     |
| Short public URL, archived storage layout        | `{id[:12]}`                                                       | `{ext}/{year}/{month}/{logical_key}` | Public: `123456781234.webp`<br>Storage: `webp/2026/12/123456781234.webp` |
| Flat public ID with 2-level storage sharding     | `{id}`                                                            | `{id[0:2]}/{id[2:4]}/{logical_key}`  | Public: `12345678...9abc.webp`<br>Storage: `12/34/12345678...9abc.webp`  |

```json
{
  "template": "{year}/{month}/{day}/{original_name[:40] || 'image'}-{id[:8]}",
  "timezone": "Asia/Shanghai",
  "storageTemplate": ""
}
```

## Behavior and limitations

- **Automatic extension**: The final `.jpg`, `.png`, `.webp`, `.svg`, `.gif`, `.avif`, or `.tiff` extension is appended from the post-processing image MIME type. Do not write `.{ext}` or `.jpg` at the end of `template` or `storageTemplate`. Supported final formats are JPEG, PNG, WebP, SVG, GIF, AVIF, and TIFF (also subject to the upload profile's allowed formats).
- **Source filename sanitization**: `original_name` keeps the basename without its last extension, normalizes Unicode to NFC, replaces control characters, whitespace, `\ / ? # : * " < > |`, and brackets or quotes `()[]{}'` with `-` (preventing broken `![](url)` Markdown links on names like `screenshot (1).png`), and trims leading or trailing `.`, `-`, and `_`.
- **Save-time validation**: Saving configuration compiles templates and dry-runs both a normal sample and an empty-metadata sample (`originalName` absent, dimensions `null`). Optional variables used as a standalone path segment must include a fallback such as `{original_name || 'unnamed'}`.
- **No silent overwrites**: Existing public paths are never overwritten; collisions fail with HTTP `409`. Keep an `{id}` or `{uuid}` segment when uploading screenshots or clipboard images whose filenames repeat (such as `image.png`).
