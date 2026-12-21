# 本地开发

本地开发直接运行 Bun 后端和 Vue 前端。默认使用 SQLite，无需启动数据库容器；运行数据保存在仓库根目录下的 `data/`。

## 准备环境

需要安装 **Git** 与 **Bun（1.5.0+）**（运行 Playwright 浏览器端到端测试 `bun run test:web` 时另需 **Node.js**）。

```sh
git clone https://github.com/llleixx/picloom.git
cd picloom
bun install --frozen-lockfile
cp .env.example .env
```

主仓库默认依赖已发布的 `@picloom/*` npm 包；需要联调 `picloom-tooling` 源码时参阅[扩展工具链维护](./tooling-maintenance.md)。

本地源码开发读取根目录 `.env`（Docker 部署使用 `docker/.env.example`）。生成 64 位十六进制密钥填入必填项 `ENCRYPTION_KEY`：

```sh
bun -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

`INITIAL_OWNER_USERNAME`（留空默认为 `admin`）与 `INITIAL_OWNER_PASSWORD`（至少 6 个字符；留空则首次启动自动生成随机密码并输出到终端）仅在空数据库首次启动时创建初始 Owner，不会修改已有账号。参数规则见[设置与环境变量](../reference/settings.md#部署参数)。

## 第一次启动

在服务未运行时初始化开发配置、构建前端并启动后端：

```sh
bun run init-dev
bun run build:web
bun run dev
```

打开 `http://127.0.0.1:7425`，使用初始 Owner 账号登录即可上传验证。

`init-dev` 仅在数据库尚无上传配置时写入一套开发预设（内置随机路径、`DATA_DIR/originals` 本地存储、`Local` 存储组、前缀 `/i/` 的 `Default` 上传配置，并在全局访问处理链中加入开放 `w`、`h`、`fit`、`q`、`format` 参数的图片变换步骤）；已有上传配置或已先启动过服务时直接跳过，且不创建管理员账号。

## 修改前端

`bun run dev` 监视后端源码并直接托管 `dist/web`。需要前端热更新时，保持后端运行，另开终端启动 Vite 开发服务器：

```sh
bun run dev:web
```

访问 `http://127.0.0.1:5173`，API 与图片请求默认代理到 `http://127.0.0.1:7425`（自定义后端端口时使用 `BACKEND_URL=http://127.0.0.1:3001 bun run dev:web`）。直接通过后端端口访问时，修改前端后需重新执行 `bun run build:web`。

## 修改与验证

从[架构与代码导航](./architecture.md)定位模块入口后，按改动范围运行检查：

| 改动范围                 | 验证命令                                                                                    |
| ------------------------ | ------------------------------------------------------------------------------------------- |
| 类型、静态检查与代码格式 | `bun run typecheck`、`bun run lint`、`bun run fmt:check`                                    |
| 后端业务逻辑             | `bun run test`（并行执行全量测试，或指定单文件如 `bun test tests/task-scheduling.test.ts`） |
| 数据访问或初始表结构     | 按[数据访问与初始化](./persistence.md#必要验证)验证 SQLite 与 PostgreSQL                    |
| 前端界面与交互           | `bun run build:web`、`bun run test:web`                                                     |
| 生产镜像与打包入口       | `bun run test:docker`（使用 Docker Compose 验证 SQLite 和 PostgreSQL 部署）                 |
| 内置插件示例             | `bun run build:examples && bun test tests/examples.test.ts`                                 |
| 文档站                   | 按[文档站维护](./docs.md)构建预览                                                           |

`tests/helpers.ts` 中的 `fixture()` 在隔离临时目录内启动完整测试实例，业务单测可直接复用。
