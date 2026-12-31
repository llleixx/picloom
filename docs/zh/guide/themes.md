# 安装与使用主题

主题可替换公开首页、登录页或两者，不影响管理后台。站点名称、站点简介、标志链接、浏览器图标和启用语言在 **管理 → 设置** 的 **「网站」** 分区配置。

Owner 可以为工具勾选「主题管理」权限，允许它通过 [API 令牌安装扩展](../reference/http-api.md#packages)。

## 安装与配置

以 Owner 登录，打开 **配置 → 主题**。市场提供 [Horizon](https://github.com/llleixx/picloom-extensions/blob/main/themes/horizon/README.md)、[Studio](https://github.com/llleixx/picloom-extensions/blob/main/themes/studio/README.md)、[Terminal](https://github.com/llleixx/picloom-extensions/blob/main/themes/terminal/README.md) 等官方主题和社区主题。

1. 在 **市场** 选择主题，或点击 **上传主题包** 选择本地 ZIP。核对来源，确认信任后点击 **安装**。
2. 点击 **配置** 编辑并保存设置，然后预览效果。卡片上没有 **配置** 时，从 **…** 菜单预览。
3. 点击 **启用** 即可通过专属链接访问。选择 **… → 设为默认** 会同时启用该主题。

卡片只显示主题支持的链接，首页为 `/?theme=<id>@<version>`，登录页为 `/login?theme=<id>@<version>`。缺少的页面使用内置主题。

各版本独立保存配置，新版本不继承旧版设置。

## 语言与字段编辑

使用 **语言** 切换编辑语言，或点击字段旁的 **编辑翻译** 一次填写多种语言。修改后点击 **保存配置** 或 **保存并设为默认**。增删列表项或调整顺序会影响所有语言。

前台优先显示当前语言的译文，缺失时依次尝试基础语言、主题默认语言和首个非空译文。

## 恢复默认页面

若自定义主题无法使用，访问 `/login?theme=default` 登录后台，或用 `/?theme=default` 打开内置首页。在 **配置 → 主题** 的「默认主题」卡片上选择 **… → 设为默认**，即可恢复全站默认页面。

停用外部主题后，可通过 **… → 卸载** 删除该版本及其配置。备份方法见 [数据、备份与升级](../operations/data.md)。
