# 发布到扩展市场

第三方插件和主题在各自的公开 GitHub 仓库维护源码并通过 GitHub Release 发版。首次向 [`llleixx/picloom-extensions`](https://github.com/llleixx/picloom-extensions) 提交一次 `community.json` 登记 PR 后，扩展即可展示在 Picloom 后台的插件市场或主题市场中，后续发版自动同步。

## 1. 准备安装包与清单

上架前请确认 `definePlugin({...})` 或 `defineTheme({...})` 满足市场收录约束：

- **`id` 命名**：全局唯一，不能使用保留前缀 `builtin.` 或 `picloom.`（`picloom.` 仅限官方扩展）。建议使用 `<作者或组织>.<扩展名>`，如 `alice.s3-archive`。
- **市场展示信息**：市场卡片从清单提取各语言的 `messages[*]["package.name"]`（`defaultLocale` 必填）和可选的 `"package.description"`，以及 `author`、插件 `kind` / 阶段或主题 `pages`。建议在仓库根目录提供 `README.md`，市场卡片的源码链接会跳至该仓库，供管理员在信任安装前审查代码与查阅配置说明。
- **主题预览图（可选）**：主题声明 `preview`（如 `"assets/preview.webp"`，支持 PNG / JPEG / WebP，包内原图不超过 5 MiB 且像素不超过 4000 万）时，市场索引会自动生成 `960×540` WebP 作为市场卡片封面。

在项目目录执行校验并构建：

```sh
bun run typecheck
bun run check
bun run build
```

确认生成 `dist/<id>-<version>.zip`。市场索引执行与宿主安装相同的体积与结构限制：插件 ZIP 不超过 200 MiB（解压后 400 MiB），主题 ZIP 不超过 20 MiB（解压后 50 MiB），包内文件数不超过 512 个。

## 2. 发布 GitHub Release

1. 将扩展源码推送到公开的 GitHub 仓库（`owner/name`）。
2. 在该仓库创建一个**正式** GitHub Release（不要保存为 **Draft**，也不要勾选 **Set as a pre-release**；市场仅抓取 `releases/latest` 对应的最新正式版）。
3. 将构建产物 `dist/<id>-<version>.zip` 作为 Release 附件（Assets）上传并发布。

> 若同一 Release 附带了其他 `.zip` 文件，扩展包文件名必须保持 `<id>-<version>.zip`，且文件名中的 `<version>` 必须与包内清单的 `version` 一致。

## 3. 提交首次收录登记

向 [`llleixx/picloom-extensions`](https://github.com/llleixx/picloom-extensions) 提交 Pull Request，在根目录 `community.json` 数组中新增一项（仅允许以下三个字段）：

```json
{
  "id": "author.my-extension",
  "type": "plugin",
  "repo": "author/my-extension"
}
```

| 字段   | 说明                                                                              |
| ------ | --------------------------------------------------------------------------------- |
| `id`   | 与安装包内 `plugin.json` 或 `theme.json` 完全一致的扩展 `id`                      |
| `type` | `"plugin"` 或 `"theme"`，须与安装包实际类型一致                                   |
| `repo` | 托管源码与 Release 的公开 GitHub 仓库 `owner/name`（不含 URL 前缀或 `.git` 后缀） |

PR 中的校验脚本会检查字段格式、ID 唯一性与保留前缀。建议在首次提交登记前先发布好首个正式 GitHub Release，合并后即可立刻完成首次收录。

## 4. 自动同步与后续发版

- **定时同步**：登记 PR 合并后，索引工作流会立即运行一次，此后每小时自动检查已登记仓库的最新正式 GitHub Release；后续发版**无需**再次向 `picloom-extensions` 提 PR。
- **版本摘要锁定**：某个 `version` 一旦被市场收录，其 ZIP 的 `sha256` 即被锁定，后续即使替换同版本 Release 附件也不会覆盖已收录摘要（安装被替换的同版本附件会因摘要不匹配被拒绝）。每次更新都必须递增 SemVer `version`，重新构建 `<id>-<version>.zip` 并发布新的正式 GitHub Release。
- **异常回退**：若新发布的 Release 缺少合规 ZIP、清单字段不匹配或超出体积限制，索引器会跳过该 Release 并保留上一个已收录的可用版本。
