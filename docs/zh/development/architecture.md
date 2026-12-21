# 架构与代码导航

Picloom 核心负责协调文件上传、公开访问、副本调度与清理，路径生成、底层存储和图片处理由插件执行。数据库记录文件、副本与任务状态，图片字节由存储插件管理；管理后台与公开主题通过 HTTP API 操作核心能力。

## 仓库边界

- `picloom`：主程序、内置插件、内置默认主题（`themes/default`）与宿主集成示例（`examples`）。
- `picloom-tooling`：公共规则、插件/主题 SDK、打包检查工具与项目脚手架。
- `picloom-extensions`：官方外置插件与主题。

主程序与官方扩展均通过包入口（`@picloom/*`）依赖工具链，不跨仓库引用源码路径。

## 启动流程

开发时，`bun run dev` 直接监视并运行 `src/main.ts`。生产镜像用 `bun build --compile --no-aot --trim` 打包为 `/app/picloom`，保留 JIT 供外置插件及其 Worker 使用。镜像内的健康检查和离线命令共用这个可执行文件。

```mermaid
flowchart TD
  main[main.ts：进程入口] --> runtime[runtime.ts：运行期协调]
  runtime --> bootstrap[bootstrap.ts：组装应用]
  bootstrap --> db[打开数据库并初始化结构]
  db --> services[创建业务服务、插件与主题管理器]
  services --> recovery[加载插件与主题，恢复未完成工作]
  recovery --> ready[初始化默认配置与 Owner]
  ready --> serve[HTTP 服务与维护循环]
```

| 入口               | 职责                                                                            |
| ------------------ | ------------------------------------------------------------------------------- |
| `src/release.ts`   | 将镜像启动、`healthcheck` 和离线命令分派到对应入口                              |
| `src/main.ts`      | 启动 Bun HTTP 服务，解析可信代理地址，监听停机信号                              |
| `src/runtime.ts`   | 驱动应用组装与首次初始化，协调在线请求、定时维护、备份恢复与优雅停机            |
| `src/bootstrap.ts` | 打开持久化层、组装核心服务、加载插件与主题、恢复未完成文件与分片会话            |
| `src/cli.ts`       | 执行 `init-db`、`init-dev`、`reset-owner-password` 等离线命令，不启动 HTTP 服务 |

数据目录锁防止多个进程同时读写同一 `DATA_DIR`；执行 CLI 命令前需先停止占用同一数据目录的服务进程。

## 备份与停机协调

`runtime.ts` 在维护与停机时先阻断新工作，再等待在途操作排空：

| 场景       | 协调顺序                                                                                                                           |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| 备份或恢复 | 进入维护状态 → 等待在途请求与维护循环 → 暂停任务领取并等待运行中任务 → 关闭应用 → 执行备份或恢复 → 重新打开应用                    |
| 停机       | 停止 HTTP 服务与维护循环 → 等待已有维护操作和在途请求 → 暂停任务领取 → 关闭业务服务、取消并等待剩余任务 → 释放插件、数据库和目录锁 |

若备份重开应用期间收到停机信号，重新打开后会立即暂停任务领取并衔接关闭流程。文件恢复规则见[取消与重启](./states.md#取消与重启)，备份说明见[数据、备份与升级](../operations/data.md)。

## 上传流程

```mermaid
flowchart TD
  request[HTTP 上传请求] --> intake[认证、额度与上传配置校验]
  intake --> temporary[接收内容到临时缓存]
  temporary --> processing["上传处理链"]
  processing --> path[路径插件生成存储路径]
  path --> register[事务登记文件、副本与写入任务]
  register --> write[任务执行器并发写入副本]
  write --> publish[首份成功后由上传流程事务发布文件]
  publish --> response[返回图片链接]
  publish --> tasks[其他副本继续写入与保存后处理]
```

分片上传会话由 `core/uploads.ts` 管理，合并完成后进入同一上传主流程。`core/files.ts` 负责上传编排、处理链执行和文件生命周期；首份副本就绪并发布即向客户端返回成功，其余副本写入与保存后处理在后台继续执行。

## 图片访问流程

```mermaid
flowchart TD
  request[完整公开路径] --> lookup[查找文件并检查访问条件]
  lookup --> processing{需要访问处理？}
  processing -->|否| original[选择可用副本，返回内容流或跳转]
  processing -->|是| cache{派生缓存命中？}
  cache -->|是| stream[返回缓存文件流]
  cache -->|否| transform["读取原图并执行访问处理链"]
  transform --> response[返回结果，符合条件时写入缓存]
```

`core/derived-images.ts` 合并并发同参请求并调度访问处理，`core/cache.ts` 管理磁盘派生缓存，`core/image-response.ts` 生成响应头与字节流。多个请求共享同一派生计算时，单个客户端断开不会中止其余请求仍在等待的处理。

## 模块职责

| 位置              | 职责                                                                             | 修改边界                                             |
| ----------------- | -------------------------------------------------------------------------------- | ---------------------------------------------------- |
| `src/http`        | HTTP 路由、鉴权、请求解析、防盗链与响应转换                                      | 业务状态变更委托给 `src/core`                        |
| `src/core`        | 上传、访问、替换、导入、源清理、归类、配置、鉴权与后台任务编排                   | 通过异步持久化接口读写数据，外部 IO 置于数据库事务外 |
| `src/persistence` | 持久化接口（`port.ts`）、Kysely 共用查询与 SQLite / PostgreSQL 适配              | 核心层不依赖具体 SQL 方言                            |
| `src/plugins`     | 插件包安装发现（`packages.ts`）、配置校验/迁移与运行实例租约管理（`manager.ts`） | 插件调用期间持有实例租约，内置与外置插件走同一协议   |
| `src/themes`      | 主题包安装、清单与配置校验、启用状态及预览管理（`manager.ts`）                   | 主题状态与配置持久化到 `site-settings.json`          |
| `src/builtins`    | 内置路径、存储与图片处理插件                                                     | 仅使用 `@picloom/plugin-sdk` 公共能力                |
| `themes/default`  | 内置默认公开首页与登录页主题                                                     | 遵循 `@picloom/theme-sdk` 浏览器端契约               |
| `src/infra`       | 文件安全路径、临时空间、包解压暂存、站点设置存储、加密与备份                     | 外部文件与远端对象不随数据库事务回滚                 |
| `shared`          | 前后端共用的 API 类型、本地化、归类、运行设置与默认主题清单                      | 纯浏览器兼容代码，不引入数据库或服务端模块           |
| `web`             | Vue 3 管理后台与公开页面主题挂载容器                                             | 通过 HTTP API 读写状态                               |

## 按任务查找代码

| 任务                                     | 入口文件（服务端省略 `src/` 前缀）                                                                   |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| 上传限制、分片会话与取消                 | `core/uploads.ts`、`core/files.ts`                                                                   |
| 图片替换、存量扫描导入与存储源批量清理   | `core/file-replacement.ts`、`core/import.ts`、`core/source-cleanups.ts`                              |
| 图片访问、派生变换与缓存                 | `core/files.ts`、`core/derived-images.ts`、`core/cache.ts`、`core/image-response.ts`                 |
| 后台任务调度、重试与副本清理             | `core/tasks.ts`、`core/files.ts`、`persistence/repositories.ts`                                      |
| 标签与集合归类                           | `core/organization.ts`、`http/organization.ts`                                                       |
| 上传配置、存储组与处理链配置             | `core/configuration.ts`、`core/request-params.ts`、`http/configuration.ts`                           |
| 插件包与主题包安装、实例及前端主题上下文 | `plugins/packages.ts`、`plugins/manager.ts`、`themes/manager.ts`、`web/src/themes/context.ts`        |
| 站点运行设置与默认值                     | `shared/runtime-settings.ts`、`src/config.ts`、`core/delivery-settings.ts`、`infra/site-settings.ts` |
| 应用内备份、恢复与停机协调               | `src/runtime.ts`、`infra/backup.ts`                                                                  |

数据库事务与双库适配详见[数据访问与初始化](./persistence.md)；文件、副本与任务状态流转详见[文件、副本与任务状态机](./states.md)。

## 包配置与文案

插件与主题的 ZIP 解压检查、两阶段暂存确认由 `src/plugins/packages.ts` 与 `src/themes/manager.ts` 共用 `src/infra/package-staging.ts` 完成；插件运行实例的生命周期、配置校验与版本迁移由 `src/plugins/manager.ts` 管理。

包标识/版本规则、资源相对路径约束、Schema 校验及多语言文案解析统一由 `@picloom/package-rules` 提供，供宿主与构建工具共用；插件与主题开发侧协议分别由 `@picloom/plugin-sdk` 与 `@picloom/theme-sdk` 导出。表单关键字与多语言回退规则见[配置表单与多语言](./schema.md)。
