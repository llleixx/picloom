# Random Path

[English](https://github.com/llleixx/picloom/blob/main/src/builtins/path/random-path/README.md) | [简体中文](https://github.com/llleixx/picloom/blob/main/src/builtins/path/random-path/README.zh-CN.md)

## Purpose

Default path plugin that derives a stable 32-character filename from the random file ID.

`builtin.random-path` · `path`

## Configuration

| Field            | Meaning               | Required | Default | Constraints   |
| ---------------- | --------------------- | -------- | ------- | ------------- |
| `directoryDepth` | Directory shard depth | Yes      | `2`     | `0`, `1`, `2` |

## Usage example

Select **Random Path** in **Configuration → Upload profiles** and set the shard depth. For file ID `12345678-1234-1234-1234-123456789abc` and PNG content, `logicalKey` is `12345678123412341234123456789abc.png` and `storageKey` is `12/34/12345678123412341234123456789abc.png`.

```json
{
  "directoryDepth": 2
}
```

## Behavior and limitations

Each shard level uses two filename characters (`0` disables sharding). Sharding applies only to `storageKey`, keeping public URLs flat and omitting dates or original filenames. Supported final formats are JPEG, PNG, WebP, SVG, GIF, AVIF and TIFF (also subject to the upload profile's allowed formats).

When re-importing sharded storage directories, set **Public path strip depth** to the original `directoryDepth` (for example `2` maps `ab/cd/abcdef.jpg` to `abcdef.jpg`) to preserve flat public URLs without moving stored files.
