# FTP Storage

[English](https://github.com/llleixx/picloom/blob/main/src/builtins/storage/ftp/README.md) | [简体中文](https://github.com/llleixx/picloom/blob/main/src/builtins/storage/ftp/README.zh-CN.md)

## Purpose

Store and stream images over passive-mode FTP or FTPS.

`builtin.ftp` · `storage`

## Configuration

Fields marked `immutable` cannot be changed after creation.

| Field            | Meaning                    | Required         | Default      | Constraints                                               |
| ---------------- | -------------------------- | ---------------- | ------------ | --------------------------------------------------------- |
| `host`           | FTP host                   | Yes              | —            | hostname or IP without scheme, port or path; immutable    |
| `port`           | Port                       | Yes              | `21`         | ≥ 1; ≤ 65535; immutable                                   |
| `tls`            | Encryption                 | Yes              | `"explicit"` | `explicit`, `implicit`, `none`                            |
| `basePath`       | Base directory             | No               | `""`         | relative to login directory or `/`-prefixed; immutable    |
| `username`       | Username                   | Yes              | —            | no control characters; secret; immutable                  |
| `password`       | Password                   | Yes              | —            | no control characters; secret                             |
| `readMode`       | Read mode                  | Yes              | `"proxy"`    | `proxy`, `public`                                         |
| `publicBaseUrl`  | Public base URL            | In `public` mode | —            | HTTP(S), optional path; no credentials, query or fragment |
| `tlsVerify`      | Verify TLS certificate     | Yes              | `true`       | advanced                                                  |
| `maxConnections` | Max concurrent connections | Yes              | `4`          | ≥ 1; ≤ 16; advanced                                       |
| `timeoutMs`      | Timeout (ms)               | Yes              | `30000`      | ≥ 100; ≤ 120000; advanced                                 |

For direct image reads, `proxy` streams content through Picloom over FTP, and `public` redirects to `<publicBaseUrl>/<encodedStorageKey>` (`publicBaseUrl` should point to the public root matching `basePath`, and files must already be publicly readable there). Image processing, thumbnails, uploads, deletion and enumeration always use FTP.

## Usage example

Create an **FTP Storage** source in **Configuration → Storage sources**, add it to a storage group, and select that group in an upload profile.

```json
{
  "host": "ftp.example.com",
  "port": 21,
  "tls": "explicit",
  "basePath": "uploads",
  "readMode": "proxy",
  "tlsVerify": true,
  "maxConnections": 4,
  "timeoutMs": 30000,
  "username": "YOUR_USERNAME",
  "password": "YOUR_PASSWORD"
}
```

## Behavior and limitations

Uses passive mode (`EPSV` first, falling back to `PASV`), binary transfers (`TYPE I`), and UTF-8 paths. The FTP server's passive port range must be reachable from Picloom. With `explicit` or `implicit` FTPS, both control and data channels (`PROT P`) are encrypted; disable `tlsVerify` under advanced settings only for trusted self-signed certificates. `maxConnections` caps concurrent FTP sessions per storage source to stay within per-IP server connection limits.

Writes create missing subdirectories automatically, upload to a same-directory `.picloom-part` temporary file, verify the transferred byte count, and publish via `RNFR`/`RNTO`. Existence and deletion checks fall back to listing the parent directory when `SIZE` is unsupported or reports not found, so the FTP account needs directory listing, write, rename, and delete permissions. Uploads interrupted by connection loss may leave a `.picloom-part` file behind (overwritten if the same task retries and ignored during import). Existing target paths are checked before upload and never overwritten by Picloom, though the FTP protocol has no atomic conditional-create primitive against concurrent external writers.

Import supports `MLSD` as well as standard Unix and DOS `LIST` directory output. Scan scope is relative to the resolved `basePath`, skipping recognizable symbolic links and `.picloom-part` temporary files. Each single-directory listing is capped at 8 MiB (directories exceeding this limit cannot complete scan or listing-backed checks); because FTP has no server-side listing pagination, resuming within a directory refetches its listing, and unreadable directories or unparseable entries abort the operation.
