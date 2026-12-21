# 文档站维护

文档站基于 VitePress 构建，依赖独立安装在 `docs/` 目录，不进入应用运行镜像。

## 文档目录

| 位置                                             | 内容                                                                            |
| ------------------------------------------------ | ------------------------------------------------------------------------------- |
| `docs/en/`                                       | 英文文档（通过 `rewrites` 映射为站点根路径 `/`）                                |
| `docs/zh/`                                       | 中文文档（访问前缀 `/zh/`，目录结构与 `docs/en/` 一一对应）                     |
| `docs/<locale>/guide/`                           | 用户概念与操作指南                                                              |
| `docs/<locale>/operations/`                      | 部署、备份与运行维护                                                            |
| `docs/<locale>/development/`                     | 插件开发、主题开发与核心开发                                                    |
| `docs/<locale>/reference/`                       | 设置、环境变量、HTTP API、官方插件与术语参考                                    |
| `docs/.vitepress/en.ts`、`docs/.vitepress/zh.ts` | 英文与中文顶栏、侧栏及界面文案配置                                              |
| `docs/.vitepress/config.mts`                     | 站点基础路径、`rewrites`、多语言、本地搜索与 Mermaid 配置                       |
| `docs/.vitepress/theme/`                         | 自定义样式与主题扩展                                                            |
| `docs/public/`                                   | 站点图标等静态资源（`picloom.svg` 与 `web/public/assets/picloom.svg` 保持一致） |
| `docs/package.json`、`docs/bun.lock`             | 文档站独立依赖与锁文件                                                          |
| `.github/workflows/docs.yml`                     | GitHub Pages 构建与部署工作流                                                   |

`docs/dev/` 为本地忽略的内部设计草稿目录，不纳入文档站构建。

## 本地修改与预览

首次安装文档依赖并启动本地热更新预览：

```sh
bun install --cwd docs --frozen-lockfile
bun run docs:dev
```

增删页面或调整标题时，同步更新 `docs/en/` 与 `docs/zh/`、`docs/.vitepress/en.ts` 与 `docs/.vitepress/zh.ts` 侧栏及相关相对链接、锚点。提交前按线上基础路径验证完整构建（VitePress 会自动检查死链）：

```sh
DOCS_BASE=/picloom/ bun run docs:build
DOCS_BASE=/picloom/ bun run docs:preview
```

## 示例与流程图

插件开发页面可直接通过 VitePress 片段语法引入 `examples/` 下的可运行源码（如 `<<< ../../../examples/path/src/index.ts`）；修改 `examples/` 后需运行 `bun run build:examples && bun test tests/examples.test.ts` 验证打包与宿主安装。架构与状态流转图直接使用 `mermaid` 代码块编写。

## 发布到 GitHub Pages

`.github/workflows/docs.yml` 在 `docs/**`、`examples/**`、`src/builtins/**` 或工作流文件变更时自动运行：Pull Request 仅执行构建检查；推送到 `main` 分支或手动触发（`workflow_dispatch`）时构建产物并部署到 GitHub Pages。

站点基础路径默认取 `/<仓库名>/`（即 `/picloom/`）；使用自定义根域名或 `<user>.github.io` 仓库时，可在仓库 Actions variables 中设置 `DOCS_BASE=/` 覆盖。

## 多语言结构

英文源码位于 `docs/en/`，通过 `rewrites: { "en/:rest*": ":rest*" }` 映射为站点根路径 `/`；中文源码位于 `docs/zh/`（访问前缀 `/zh/`）。各语言处于相同目录层级（`docs/<locale>/...`），`<!--@include: ...-->` 与 `<<<` 代码片段的相对层级保持一致。

新增其他语言时：

1. 在 `docs/<locale>/` 下按 `docs/en/` 目录结构创建对应页面。
2. 新增对应语言配置文件（参考 `docs/.vitepress/zh.ts`），配置 `/<locale>/` 前缀导航与侧栏。
3. 在 `docs/.vitepress/config.mts` 的 `locales` 中注册该语言并补充本地搜索界面翻译。
