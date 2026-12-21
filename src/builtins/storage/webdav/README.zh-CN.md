# WebDAV 存储

[English](https://github.com/llleixx/picloom/blob/main/src/builtins/storage/webdav/README.md) | [简体中文](https://github.com/llleixx/picloom/blob/main/src/builtins/storage/webdav/README.zh-CN.md)

## 用途

通过带认证的 WebDAV 服务保存并以流式方式读取图片。

`builtin.webdav` · `storage`

## 配置

标为“固定”的字段创建后不可修改。

| 字段        | 含义           | 必填 | 默认值  | 约束                                        |
| ----------- | -------------- | ---- | ------- | ------------------------------------------- |
| `endpoint`  | WebDAV 端点    | 是   | —       | HTTP(S)，不含账号密码、查询参数或片段；固定 |
| `keyPrefix` | 目录前缀       | 否   | `""`    | 固定                                        |
| `timeoutMs` | 超时（毫秒）   | 是   | `30000` | ≥ 100；≤ 120000；高级                       |
| `username`  | 用户名         | 是   | —       | 不含 `:` 或控制字符；敏感                   |
| `password`  | 密码或应用密码 | 是   | —       | 不含控制字符；敏感                          |

## 使用示例

在 **配置 → 存储源** 填写已存在的 WebDAV 根目录 URL 与账号凭据，创建 **WebDAV 存储**，加入存储组并关联到上传配置。

```json
{
  "keyPrefix": "",
  "timeoutMs": 30000,
  "endpoint": "https://dav.example.com/images/",
  "username": "YOUR_USERNAME",
  "password": "YOUR_APP_PASSWORD"
}
```

## 行为与限制

使用 HTTP Basic 认证，通过 `PUT`、`GET`、`DELETE` 和 `MKCOL` 操作文件（缺失子目录会自动创建）。`endpoint` 需指向最终服务地址，拒绝 HTTP 重定向；`keyPrefix` 为端点下的相对目录，不要进行 URL 编码。读取始终返回内容流，不提供客户端跳转；写入使用条件创建（`If-None-Match: *`），不覆盖已有对象。

导入要求服务端支持 `PROPFIND` 且账号具备目录读取权限。扫描范围相对于 `endpoint` + `keyPrefix`（例如 `keyPrefix` 为 `"archive"` 时，远端 `archive/2026/photo.jpg` 的 `storageKey` 为 `"2026/photo.jpg"`）。扫描逐层读取目录而不下载图片；由于 WebDAV 无标准分页，跨页续扫同一目录会重新获取该目录列表，且单次目录 `PROPFIND` 响应上限为 8 MiB。目录读取失败或返回非法路径会直接报错，不会跳过。
