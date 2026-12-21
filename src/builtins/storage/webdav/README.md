# WebDAV Storage

[English](https://github.com/llleixx/picloom/blob/main/src/builtins/storage/webdav/README.md) | [简体中文](https://github.com/llleixx/picloom/blob/main/src/builtins/storage/webdav/README.zh-CN.md)

## Purpose

Store and stream images through an authenticated WebDAV server.

`builtin.webdav` · `storage`

## Configuration

Fields marked `immutable` cannot be changed after creation.

| Field       | Meaning                  | Required | Default | Constraints                                           |
| ----------- | ------------------------ | -------- | ------- | ----------------------------------------------------- |
| `endpoint`  | WebDAV endpoint          | Yes      | —       | HTTP(S), no credentials, query or fragment; immutable |
| `keyPrefix` | Directory prefix         | No       | `""`    | immutable                                             |
| `timeoutMs` | Timeout (ms)             | Yes      | `30000` | ≥ 100; ≤ 120000; advanced                             |
| `username`  | Username                 | Yes      | —       | no `:` or control characters; secret                  |
| `password`  | Password or app password | Yes      | —       | no control characters; secret                         |

## Usage example

Create a **WebDAV Storage** source in **Configuration → Storage sources** using an existing WebDAV root URL and credentials, add it to a storage group, and select that group in an upload profile.

```json
{
  "keyPrefix": "",
  "timeoutMs": 30000,
  "endpoint": "https://dav.example.com/images/",
  "username": "YOUR_USERNAME",
  "password": "YOUR_APP_PASSWORD"
}
```

## Behavior and limitations

Uses HTTP Basic authentication with `PUT`, `GET`, `DELETE` and `MKCOL` (creating missing subdirectories automatically). Supply the final WebDAV URL; HTTP redirects are rejected. `keyPrefix` is a plain relative directory under `endpoint` (do not URL-encode). Reads always stream through Picloom without client redirects. Writes use conditional creation (`If-None-Match: *`) and never overwrite existing objects.

Import requires `PROPFIND` support and directory read permission. Scan scope is relative to `endpoint` + `keyPrefix` (for example, with `keyPrefix` `"archive"`, remote `archive/2026/photo.jpg` has `storageKey` `"2026/photo.jpg"`). Directories are scanned one level at a time without downloading images; because WebDAV has no standard pagination, resuming within a directory refetches its listing, and each single-directory `PROPFIND` response is capped at 8 MiB. Directory read errors or invalid paths abort the scan rather than skipping entries.
