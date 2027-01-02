# 外部集成

## 接入 AI 客户端 {#mcp}

1. 按[部署说明](../operations/deploy.md#mcp)启用 MCP。使用站点管理域名，例如 `https://pic.example.com`。
2. 在 **图库 → API 令牌** [创建令牌](./access.md#api-令牌)。找图只需勾选「读取」，切换主题只需「主题管理」。需要操作整个站点时，由 Owner 选择「管理整个站点」。
3. 在支持自定义请求头的客户端中选择 **Streamable HTTP**，地址填 `https://pic.example.com/api/mcp`。在客户端的凭据设置中配置 `Authorization: Bearer <TOKEN>`，将 `<TOKEN>` 换成实际令牌。仅支持浏览器 OAuth 登录的客户端无法直接连接。

试着说“把我最近五张图排成 Markdown 列表”。客户端会看到令牌可用的[工具](../reference/mcp-tools.md)。如果列表为空，检查令牌权限。404 通常表示入口未启用，401 表示凭据缺失或失效，403 时检查代理传递的 Host 和 Origin。

令牌允许客户端直接完成受托的操作。说“先看转换效果”时让客户端停在样图，说“转换整批”时可继续替换原图。使用标为外部处理的选项会把图片发给第三方，可能产生费用。升级插件时先安装目标版本，再迁移选中的配置。更换主题时可指定要保留的设置，新版本不会自动继承旧配置。

本地图片仍可用 [PicGo](#picgo) 或上传 API 发送。远程 MCP 服务无法读取电脑上的文件路径。

## 准备令牌和配置 ID

1. 在 **图库 → API 令牌** [创建令牌](./access.md#api-令牌)，勾选「上传」（`files:upload`），并确保目标上传配置在授权范围内。
2. 如需指定上传配置，在 **配置 → 上传配置** 打开对应项的 **… → 复制 ID**（也可通过 [API 查询](../reference/http-api.md#上传一张图片)）。已设置且有权使用[默认上传配置](./profiles.md#设置默认上传配置)时，可省略 `profileId`。

以下示例用 `YOUR_API_TOKEN` 和 `YOUR_PROFILE_ID` 表示这两个值。

## ShareX

1. 将以下内容保存为 `Picloom.sxcu`，替换站点地址、令牌和配置 ID（省略 `profileId` 时将 `Arguments` 设为 `{}`）：

```json
{
  "Name": "Picloom",
  "DestinationType": "ImageUploader",
  "RequestMethod": "POST",
  "RequestURL": "https://pic.example.com/api/files",
  "Headers": {
    "Authorization": "Bearer YOUR_API_TOKEN"
  },
  "Body": "MultipartFormData",
  "Arguments": {
    "profileId": "YOUR_PROFILE_ID"
  },
  "FileFormName": "file",
  "URL": "{json:url}",
  "ErrorMessage": "{json:error.message}"
}
```

2. 双击文件导入 ShareX，在 **目标 → 图片上传器** 中选择 **自定义图片上传器**，并在 **自定义上传器设置** 中将图片上传器设为 `Picloom`。
3. 启用 **截图后的任务 → 上传图片到图床** 和 **上传后的任务 → 复制 URL 到剪贴板**。更多字段语法见 [ShareX 自定义上传器文档](https://getsharex.com/docs/custom-uploader)。

## PicGo

1. 在 PicGo **插件设置** 搜索 `@picloom/picgo-plugin-picloom` 安装（或执行 `picgo install @picloom/picgo-plugin-picloom`；无 Node.js 手动安装及更多可选配置见 [Picloom PicGo 插件说明](https://github.com/llleixx/picgo-plugin-picloom/blob/main/README.zh-CN.md)），打开 **图床设置 → Picloom**。
2. 按下表填写并设为默认图床（大文件会自动分片上传；也可在 **插件设置** 的 `picloom` 菜单中切换上传配置或测试连接）：

| 配置项                     | 内容                                                           |
| -------------------------- | -------------------------------------------------------------- |
| 站点地址（`serverUrl`）    | `https://pic.example.com`（替换为实际站点根地址，不含 `/api`） |
| API 令牌（`token`）        | `YOUR_API_TOKEN`（站点开启游客上传且以游客身份上传时可留空）   |
| 上传配置 ID（`profileId`） | `YOUR_PROFILE_ID`（使用默认上传配置时留空）                    |
