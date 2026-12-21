# S3 兼容存储

[English](https://github.com/llleixx/picloom/blob/main/src/builtins/storage/s3/README.md) | [简体中文](https://github.com/llleixx/picloom/blob/main/src/builtins/storage/s3/README.zh-CN.md)

## 用途

将图片保存到 Amazon S3 或兼容 S3 的对象存储。

`builtin.s3` · `storage`

## 配置

标为“固定”的字段创建后不可修改。

| 字段                    | 含义                 | 必填          | 默认值    | 约束                                            |
| ----------------------- | -------------------- | ------------- | --------- | ----------------------------------------------- |
| `endpoint`              | 端点                 | 否            | —         | HTTP(S)，不含账号密码；固定                     |
| `region`                | 区域                 | 是            | —         | 固定                                            |
| `bucket`                | 存储桶               | 是            | —         | 固定                                            |
| `keyPrefix`             | 对象前缀             | 否            | `""`      | 固定；高级                                      |
| `forcePathStyle`        | 路径寻址             | 是            | `true`    | 固定                                            |
| `accessKeyId`           | 访问密钥 ID          | 是            | —         | 敏感                                            |
| `secretAccessKey`       | 访问密钥             | 是            | —         | 敏感                                            |
| `sessionToken`          | 会话令牌             | 否            | —         | 敏感；高级                                      |
| `readMode`              | 读取方式             | 是            | `"proxy"` | `proxy`, `signed`, `public`                     |
| `publicBaseUrl`         | 公开访问基础 URL     | `public` 模式 | —         | HTTP(S)，可带路径；不含账号密码、查询参数或片段 |
| `signedUrlSeconds`      | 签名链接有效期（秒） | `signed` 模式 | `300`     | ≥ 1；≤ 604800                                   |
| `multipartThresholdMiB` | 分片阈值（MiB）      | 是            | `64`      | ≥ 5；≤ 5120；高级                               |
| `partSizeMiB`           | 分片大小（MiB）      | 是            | `16`      | ≥ 5；≤ 512；高级                                |
| `partConcurrency`       | 分片并发数           | 是            | `3`       | ≥ 1；≤ 8；高级                                  |

直接读取原图时，`proxy` 由 Picloom 转发内容流，`signed` 重定向到有效期为 `signedUrlSeconds` 的临时签名 URL，`public` 重定向到 `<publicBaseUrl>/<URL 编码后的对象键>` 且不额外拼接桶名（例如 `https://img.example.com/assets/photos/2026/a.png`，对象需已可通过该地址公开访问）。图片处理、缩略图、上传、删除和枚举始终通过 S3 API 执行。

## 使用示例

在 **配置 → 存储源** 创建 **S3 兼容存储**，加入存储组并关联到上传配置。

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

## 行为与限制

支持读写、删除和枚举（导入）。对象键为 `keyPrefix/storageKey`（`keyPrefix` 不要以 `/` 开头或结尾）。`forcePathStyle=true` 使用 `endpoint/bucket` 路径寻址，`false` 使用虚拟主机寻址，按服务商要求选择。写入大小达到 `multipartThresholdMiB` 时采用 S3 分片上传。
