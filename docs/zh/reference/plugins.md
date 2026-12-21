# 官方插件

内置插件随主程序提供；官方外部插件按需安装，可在移除引用后卸载。外部插件的下载、安装、配置接入及版本升级见[安装与使用插件](../guide/plugins.md)。

## 路径插件

| 插件                                   | ID                      |
| -------------------------------------- | ----------------------- |
| [日期路径](./plugins/date-path.md)     | `builtin.date-path`     |
| [随机路径](./plugins/random-path.md)   | `builtin.random-path`   |
| [模板路径](./plugins/template-path.md) | `builtin.template-path` |

## 存储插件

| 插件                               | ID               |
| ---------------------------------- | ---------------- |
| [本地存储](./plugins/local.md)     | `builtin.local`  |
| [S3 兼容存储](./plugins/s3.md)     | `builtin.s3`     |
| [WebDAV 存储](./plugins/webdav.md) | `builtin.webdav` |
| [FTP 存储](./plugins/ftp.md)       | `builtin.ftp`    |

## 处理插件

| 插件                                                | ID                              |
| --------------------------------------------------- | ------------------------------- |
| [图片处理](./plugins/sharp.md)                      | `builtin.sharp`                 |
| [水印](./plugins/watermark.md)                      | `builtin.watermark`             |
| [Telegram 通知](./plugins/telegram-notification.md) | `builtin.telegram-notification` |

## 官方外部插件

由独立的 [picloom-extensions](https://github.com/llleixx/picloom-extensions) 仓库维护，以独立 ZIP 包安装。

| 插件                                                                                                                            | ID                            | 用途                                        |
| ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- | ------------------------------------------- |
| [OpenList 存储](https://github.com/llleixx/picloom-extensions/blob/main/plugins/openlist/README.zh-CN.md)                       | `picloom.openlist`            | 接入 OpenList 挂载的存储                    |
| [NodeImage 存储](https://github.com/llleixx/picloom-extensions/blob/main/plugins/nodeimage/README.zh-CN.md)                     | `picloom.nodeimage`           | 通过 NodeImage 托管图片                     |
| [Telegram 存储](https://github.com/llleixx/picloom-extensions/blob/main/plugins/telegram-storage/README.zh-CN.md)               | `picloom.telegram-storage`    | 将原图保存为 Telegram 文档                  |
| [腾讯云图片审核](https://github.com/llleixx/picloom-extensions/blob/main/plugins/tencent-moderation/README.zh-CN.md)            | `picloom.tencent-moderation`  | 调用腾讯云审核图片                          |
| [本地 NSFW 审核](https://github.com/llleixx/picloom-extensions/blob/main/plugins/nsfw-moderation/README.zh-CN.md)               | `picloom.nsfw-moderation`     | 使用轻量模型在本机离线审核 NSFW 内容        |
| [本地 NSFW 审核（增强版）](https://github.com/llleixx/picloom-extensions/blob/main/plugins/nsfw-moderation-pro/README.zh-CN.md) | `picloom.nsfw-moderation-pro` | 使用分级模型在本机离线按尺度审核 NSFW 内容  |
| [AI 视觉标签](https://github.com/llleixx/picloom-extensions/blob/main/plugins/ai-vision-tagger/README.zh-CN.md)                 | `picloom.ai-vision-tagger`    | 使用视觉模型为图片自动打标并归入集合        |
| [隐私守护](https://github.com/llleixx/picloom-extensions/blob/main/plugins/privacy-guard/README.zh-CN.md)                       | `picloom.privacy-guard`       | 移除 EXIF 或拦截含 GPS 与未获准二维码的图片 |
