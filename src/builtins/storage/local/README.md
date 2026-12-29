# Local Storage

[English](https://github.com/llleixx/picloom/blob/main/src/builtins/storage/local/README.md) | [简体中文](https://github.com/llleixx/picloom/blob/main/src/builtins/storage/local/README.zh-CN.md)

## Purpose

Store images in a local directory accessible to the server.

`builtin.local` · `storage`

## Configuration

Fields marked `immutable` cannot be changed after creation.

| Field  | Meaning        | Required | Default | Constraints          |
| ------ | -------------- | -------- | ------- | -------------------- |
| `root` | Root directory | Yes      | —       | non-empty; immutable |

## Usage example

Create a **Local Storage** source in **Configuration → Storage sources**, add it to a storage group, and select that group in an upload profile. In Docker deployments, mount the target directory into the container so stored files persist across container recreation.

```json
{
  "root": "./images"
}
```

## Behavior and limitations

Supports streamed reads and writes, deletion, enumeration (import), and built-in backups for SQLite and PostgreSQL. Relative `root` paths are resolved against `DATA_DIR` (the application data directory, `/var/lib/picloom/app` in Docker), not the process working directory. `root` must be readable and writable, cannot be the filesystem root (`/`), and must not contain `DATA_DIR` or the built-in `backups/` directory.

`.picloom/` inside `root` records write operations for idempotency and must be kept intact. Enumeration skips symlinks, `.picloom/`, and temporary `.part` files.
