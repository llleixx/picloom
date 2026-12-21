# Date Path

[English](https://github.com/llleixx/picloom/blob/main/src/builtins/path/date-path/README.md) | [简体中文](https://github.com/llleixx/picloom/blob/main/src/builtins/path/date-path/README.zh-CN.md)

## Purpose

Build image paths from the upload date and the hyphenless file ID.

`builtin.date-path` · `path`

## Configuration

| Field      | Meaning                                          | Required | Default | Constraints                                                                          |
| ---------- | ------------------------------------------------ | -------- | ------- | ------------------------------------------------------------------------------------ |
| `timezone` | Time zone used to calculate year, month, and day | No       | `UTC`   | Valid IANA time zone (for example `UTC` or `Asia/Shanghai`); empty defaults to `UTC` |

## Usage example

Select **Date Path** in **Configuration → Upload profiles**. A JPEG uploaded on `2026-10-18` with file ID `12345678-1234-1234-1234-123456789abc` produces `2026/10/18/12345678123412341234123456789abc.jpg`; with public prefix `/i/`, its URL path is `/i/2026/10/18/12345678123412341234123456789abc.jpg`.

## Behavior and limitations

The extension is derived from the final image MIME type after upload processing, ignoring the original filename. Only `logicalKey` is returned, so `storageKey` matches the path inside the public prefix.
