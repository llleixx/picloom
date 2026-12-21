# S3-Compatible Storage

[English](https://github.com/llleixx/picloom/blob/main/src/builtins/storage/s3/README.md) | [简体中文](https://github.com/llleixx/picloom/blob/main/src/builtins/storage/s3/README.zh-CN.md)

## Purpose

Store images in Amazon S3 or an S3-compatible object store.

`builtin.s3` · `storage`

## Configuration

Fields marked `immutable` cannot be changed after creation.

| Field                   | Meaning                       | Required         | Default   | Constraints                                               |
| ----------------------- | ----------------------------- | ---------------- | --------- | --------------------------------------------------------- |
| `endpoint`              | Endpoint                      | No               | —         | HTTP(S), no credentials; immutable                        |
| `region`                | Region                        | Yes              | —         | immutable                                                 |
| `bucket`                | Bucket                        | Yes              | —         | immutable                                                 |
| `keyPrefix`             | Object prefix                 | No               | `""`      | immutable; advanced                                       |
| `forcePathStyle`        | Path-style addressing         | Yes              | `true`    | immutable                                                 |
| `accessKeyId`           | Access Key ID                 | Yes              | —         | secret                                                    |
| `secretAccessKey`       | Secret Access Key             | Yes              | —         | secret                                                    |
| `sessionToken`          | Session Token                 | No               | —         | secret; advanced                                          |
| `readMode`              | Read mode                     | Yes              | `"proxy"` | `proxy`, `signed`, `public`                               |
| `publicBaseUrl`         | Public base URL               | In `public` mode | —         | HTTP(S), optional path; no credentials, query or fragment |
| `signedUrlSeconds`      | Signed URL lifetime (seconds) | In `signed` mode | `300`     | ≥ 1; ≤ 604800                                             |
| `multipartThresholdMiB` | Multipart threshold (MiB)     | Yes              | `64`      | ≥ 5; ≤ 5120; advanced                                     |
| `partSizeMiB`           | Part size (MiB)               | Yes              | `16`      | ≥ 5; ≤ 512; advanced                                      |
| `partConcurrency`       | Part concurrency              | Yes              | `3`       | ≥ 1; ≤ 8; advanced                                        |

For direct image reads, `proxy` streams content through Picloom, `signed` redirects to a presigned S3 URL for `signedUrlSeconds`, and `public` redirects to `<publicBaseUrl>/<encodedObjectKey>` without adding the bucket name (for example `https://img.example.com/assets/photos/2026/a.png`; objects must already be publicly readable at that URL). Image processing, thumbnails, uploads, deletion and enumeration always use the S3 API.

## Usage example

Create an **S3-Compatible Storage** source in **Configuration → Storage sources**, add it to a storage group, and select that group in an upload profile.

```json
{
  "multipartThresholdMiB": 64,
  "partSizeMiB": 16,
  "partConcurrency": 3,
  "keyPrefix": "",
  "forcePathStyle": true,
  "readMode": "proxy",
  "endpoint": "https://s3.example.com",
  "region": "your-region",
  "bucket": "picloom",
  "accessKeyId": "YOUR_ACCESS_KEY",
  "secretAccessKey": "YOUR_SECRET_KEY"
}
```

## Behavior and limitations

Supports reads, writes, deletion and enumeration (import). Stored object keys are `keyPrefix/storageKey` (`keyPrefix` must not start or end with `/`). `forcePathStyle=true` uses `endpoint/bucket` path-style URLs; `false` uses virtual-hosted-style URLs. Writes at or above `multipartThresholdMiB` use S3 multipart uploads.
