# Official Plugins

Built-in plugins ship with Picloom; official external plugins can be installed as needed and uninstalled once their configuration references are removed. For downloading, installing, configuring, and upgrading external plugins, see [Install & Use Plugins](../guide/plugins.md).

## Path Plugins

| Plugin                                      | ID                      |
| ------------------------------------------- | ----------------------- |
| [Date Path](./plugins/date-path.md)         | `builtin.date-path`     |
| [Random Path](./plugins/random-path.md)     | `builtin.random-path`   |
| [Template Path](./plugins/template-path.md) | `builtin.template-path` |

## Storage Plugins

| Plugin                                   | ID               |
| ---------------------------------------- | ---------------- |
| [Local Storage](./plugins/local.md)      | `builtin.local`  |
| [S3-Compatible Storage](./plugins/s3.md) | `builtin.s3`     |
| [WebDAV Storage](./plugins/webdav.md)    | `builtin.webdav` |
| [FTP Storage](./plugins/ftp.md)          | `builtin.ftp`    |

## Processor Plugins

| Plugin                                                      | ID                              |
| ----------------------------------------------------------- | ------------------------------- |
| [Image Processing](./plugins/sharp.md)                      | `builtin.sharp`                 |
| [Watermark](./plugins/watermark.md)                         | `builtin.watermark`             |
| [Telegram Notification](./plugins/telegram-notification.md) | `builtin.telegram-notification` |

## Official External Plugins

Maintained in the separate [picloom-extensions](https://github.com/llleixx/picloom-extensions) repository and installed as standalone ZIP packages.

| Plugin                                                                                                                     | ID                            | Purpose                                                               |
| -------------------------------------------------------------------------------------------------------------------------- | ----------------------------- | --------------------------------------------------------------------- |
| [OpenList Storage](https://github.com/llleixx/picloom-extensions/blob/main/plugins/openlist/README.md)                     | `picloom.openlist`            | Connect storage mounted via OpenList                                  |
| [NodeImage Storage](https://github.com/llleixx/picloom-extensions/blob/main/plugins/nodeimage/README.md)                   | `picloom.nodeimage`           | Host images through NodeImage                                         |
| [Telegram Storage](https://github.com/llleixx/picloom-extensions/blob/main/plugins/telegram-storage/README.md)             | `picloom.telegram-storage`    | Store original images as Telegram documents                           |
| [Tencent Cloud Moderation](https://github.com/llleixx/picloom-extensions/blob/main/plugins/tencent-moderation/README.md)   | `picloom.tencent-moderation`  | Moderate images using Tencent Cloud                                   |
| [Local NSFW Moderation](https://github.com/llleixx/picloom-extensions/blob/main/plugins/nsfw-moderation/README.md)         | `picloom.nsfw-moderation`     | Fast offline NSFW moderation on your host                             |
| [Local NSFW Moderation Pro](https://github.com/llleixx/picloom-extensions/blob/main/plugins/nsfw-moderation-pro/README.md) | `picloom.nsfw-moderation-pro` | Graded offline NSFW moderation across risk levels                     |
| [AI Vision Tagger](https://github.com/llleixx/picloom-extensions/blob/main/plugins/ai-vision-tagger/README.md)             | `picloom.ai-vision-tagger`    | Suggest tags and an optional collection using a vision model          |
| [Privacy Guard](https://github.com/llleixx/picloom-extensions/blob/main/plugins/privacy-guard/README.md)                   | `picloom.privacy-guard`       | Strip EXIF or reject uploads with GPS metadata or disallowed QR codes |
