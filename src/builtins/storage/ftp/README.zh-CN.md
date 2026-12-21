# FTP 存储

[English](https://github.com/llleixx/picloom/blob/main/src/builtins/storage/ftp/README.md) | [简体中文](https://github.com/llleixx/picloom/blob/main/src/builtins/storage/ftp/README.zh-CN.md)

## 用途

通过被动模式 FTP 或 FTPS 保存并以流式方式读取图片。

`builtin.ftp` · `storage`

## 配置

标为“固定”的字段创建后不可修改。

| 字段             | 含义             | 必填          | 默认值       | 约束                                            |
| ---------------- | ---------------- | ------------- | ------------ | ----------------------------------------------- |
| `host`           | FTP 主机         | 是            | —            | 域名或 IP，不含协议、端口或路径；固定           |
| `port`           | 端口             | 是            | `21`         | ≥ 1；≤ 65535；固定                              |
| `tls`            | 加密方式         | 是            | `"explicit"` | `explicit`, `implicit`, `none`                  |
| `basePath`       | 基础目录         | 否            | `""`         | 相对登录初始目录或以 `/` 开头的绝对路径；固定   |
| `username`       | 用户名           | 是            | —            | 不含控制字符；敏感；固定                        |
| `password`       | 密码             | 是            | —            | 不含控制字符；敏感                              |
| `readMode`       | 读取方式         | 是            | `"proxy"`    | `proxy`, `public`                               |
| `publicBaseUrl`  | 公开访问基础 URL | `public` 模式 | —            | HTTP(S)，可带路径；不含账号密码、查询参数或片段 |
| `tlsVerify`      | 校验 TLS 证书    | 是            | `true`       | 高级                                            |
| `maxConnections` | 最大并发连接数   | 是            | `4`          | ≥ 1；≤ 16；高级                                 |
| `timeoutMs`      | 超时（毫秒）     | 是            | `30000`      | ≥ 100；≤ 120000；高级                           |

直接读取原图时，`proxy` 由 Picloom 通过 FTP 转发内容流，`public` 重定向到 `<publicBaseUrl>/<URL 编码后的 storageKey>`（`publicBaseUrl` 应指向 `basePath` 目录对应的公开根地址，文件需已可通过该地址公开访问）。图片处理、缩略图、上传、删除和导入始终通过 FTP 连接执行。

## 使用示例

在 **配置 → 存储源** 创建 **FTP 存储**，加入存储组并关联到上传配置。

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

## 行为与限制

固定使用被动模式（`EPSV` 优先，自动回退 `PASV`）、二进制传输（`TYPE I`）和 UTF-8 路径，不要求服务端开放主动模式入站连接，但服务端被动端口范围需对 Picloom 可达。启用 `explicit` 或 `implicit` FTPS 时控制通道与数据通道（`PROT P`）均加密；自签名证书可在高级设置中关闭 `tlsVerify`。`maxConnections` 限制单存储源并发 FTP 会话数，避免触发服务端单 IP 连接上限。

写入会自动创建缺失的子目录，先写入同目录下的 `.picloom-part` 临时文件并校验字节数，完成后通过 `RNFR`/`RNTO` 改名为目标文件；检查目标是否存在或确认删除时会在 `SIZE` 不可用或返回未找到后读取父目录列表，因此账号需具备目录列举、写入、改名与删除权限。写入中断或断连时远端可能残留 `.picloom-part` 临时文件（重试同任务会自动覆写，导入也会跳过）。写入前检查目标路径，不覆盖已有文件；但 FTP 协议无原生条件创建语义，无法拦截外部客户端在同一时刻写入同名路径。

导入支持 `MLSD` 及标准 Unix/DOS `LIST` 目录列表，扫描范围相对于解析后的 `basePath`，自动跳过列表可识别的符号链接与 `.picloom-part` 临时文件。单次目录列表响应上限为 8 MiB（超出上限的目录无法完成导入扫描或基于列表的存在性校验）；由于 FTP 目录列表无服务端分页，跨页续扫同一目录会重新获取该目录列表，目录读取失败或返回无法解析的条目会直接报错。
