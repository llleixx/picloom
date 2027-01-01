# 插件快速开始

Picloom 插件本质上就是一个 TypeScript 文件：用 `definePlugin({...})` 声明插件信息、配置项和业务方法，打包成 ZIP 上传到后台就能用。不需要 clone 主仓库，也不用把插件发到 npm。

## 准备环境

- **Bun 1.5.0+**：创建项目、类型检查和打包都由 Bun 完成，不需要 Node.js 或系统 `zip` 命令。
- **一台 Picloom 测试实例**及 Owner 账号，用来安装和验证插件（本地部署见 [Docker 快速开始](../guide/quick-start.md)）。

## 1. 创建项目

```sh
bun create @picloom/plugin@0.2.4 ./my-plugin
cd my-plugin
bun install
```

脚手架会生成极简目录：

```text
my-plugin/
├── src/index.ts      # 插件声明、配置 Schema 与业务实现（唯一事实源）
├── package.json      # 依赖与构建脚本
├── tsconfig.json
└── README.md
```

不需要手写 `plugin.json`——构建时 `@picloom/plugin-tools` 会自动从 `definePlugin({...})` 里提取清单并打进 ZIP。

## 2. 认识插件类型

Picloom 支持三类插件，上传时依次按「`upload` 处理 → `path` 生成路径 → `storage` 写入副本 →（发布后异步）`post_save` 处理」执行：

| 类型 (`kind`) | 做什么                                           | 在后台哪里配置           | 教程                            |
| ------------- | ------------------------------------------------ | ------------------------ | ------------------------------- |
| `path`        | 根据上传处理后的图片信息生成相对公开路径和存储键 | 上传配置                 | [路径插件](./plugin-path.md)    |
| `storage`     | 把图片写到目标位置、读取和删除                   | 存储源                   | [存储插件](./plugin-storage.md) |
| `processor`   | 在上传前、访问时或保存后处理图片                 | 处理链步骤和手动处理预设 | [处理插件](./plugin-api.md)     |

## 3. 修改代码

打开 `src/index.ts`，脚手架默认已经写好了一个按 UTC 日期生成路径的插件。先把 `id`、`version` 和显示名称改成自己的，也可以顺手在 `logicalKey` 前加一段目录（如 `albums/`）：

```ts
import { definePlugin } from "@picloom/plugin-sdk";

export default definePlugin({
  id: "example.my-date-path", // 稳定标识，外部插件不能以 builtin. 开头，picloom. 保留给官方扩展
  version: "0.1.0", // 语义化版本（SemVer），决定后台安装的版本号
  kind: "path",
  defaultLocale: "en-US",
  messages: {
    "en-US": { "package.name": "My date path" },
    "zh-CN": { "package.name": "我的日期路径" },
  },
  configSchemaVersion: 1,
  async createInstance() {
    return {
      async generate({ record, metadata }) {
        const ext = metadata.mimeType?.split("/")[1] ?? "bin";
        const date = new Date(record.createdAt)
          .toISOString()
          .slice(0, 10)
          .replaceAll("-", "/");
        return { logicalKey: `albums/${date}/${record.id}.${ext}` };
      },
    };
  },
});
```

> `definePlugin` 会根据你写的 `configSchema`、`paramsSchema` 和 `messages` 自动推导 TypeScript 类型，写错字段名或翻译键时类型检查会直接报错。

### 通用顶层字段速查

所有插件在 `definePlugin({...})` 顶层都会用到这些字段：

| 字段            | 必填 | 说明                                                                                                                                                |
| --------------- | ---- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`            | 是   | 稳定标识；小写字母开头，可含小写字母、数字、`.`、`_`、`-`，最长 100 字符；不能以 `builtin.` 开头，`picloom.` 保留给官方扩展                         |
| `version`       | 是   | 标准 SemVer 版本（如 `1.0.0`、`1.0.0-rc.1`），最长 64 字符；`package.json` 的版本不影响安装版本                                                     |
| `kind`          | 是   | `"path" \| "storage" \| "processor"`                                                                                                                |
| `apiVersion`    | 否   | 宿主协议版本，默认 `1`                                                                                                                              |
| `author`        | 否   | 后台显示的作者名，最长 200 字符                                                                                                                     |
| `defaultLocale` | 是   | 默认语言（规范 BCP 47，如 `en-US`）                                                                                                                 |
| `messages`      | 是   | 多语言字典；`defaultLocale` 必须包含 `"package.name"`（名称），可选 `"package.description"`（简介），详见[配置表单与多语言](./schema.md#多语言字典) |

路径和存储插件在顶层写 `configSchemaVersion`、`configSchema` 和 `createInstance`；处理插件把它们按阶段写在 `stages` 里。

## 4. 构建与安装

```sh
bun run typecheck
bun run build
```

构建产物位于 `dist/<id>-<version>.zip`，内部包含自动提取的 `plugin.json`、打包好的 `index.js`，以及自动从 `src/workers/*.ts` 扫描打包的 `workers/*.js`、可选的 `assets/**` 和许可证文件。

1. 以 Owner 登录 Picloom，进入 **插件** 页面，上传生成的 ZIP 并确认安装。
2. 新建一个上传配置，选择你的路径插件，公开前缀填 `/photos/`。
3. 上传一张图片，确认返回链接形如 `/photos/albums/2026/10/20/<文件ID>.png` 且可以正常打开。

## 下一步

- 按插件类型继续看：[路径插件](./plugin-path.md)、[存储插件](./plugin-storage.md)、[处理插件](./plugin-api.md)
- 需要表单配置、密钥、Sharp 或 Worker：[配置、密钥与宿主能力](./plugin-config.md)
- 写单测、处理报错和版本升级：[错误、测试与打包升级](./plugin-errors.md)
- 上架到后台插件市场：[发布到扩展市场](./marketplace.md)
