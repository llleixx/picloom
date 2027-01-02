# Docker 部署

## 选择数据库

| 方案           | 适用情况            | 宿主机数据目录           | 内置备份 |
| -------------- | ------------------- | ------------------------ | -------- |
| SQLite（推荐） | 常规单实例部署      | `./data`                 | 支持     |
| PostgreSQL     | 需要使用 PostgreSQL | `./data` 和 `./postgres` | 支持     |

两种方案均运行单个 Picloom 实例，不可让多个实例共用同一数据目录。更换 Compose 文件不会自动迁移数据库。要切换数据库，请使用[内置备份与恢复](./data.md)。

## 使用 SQLite

按 [快速开始](../guide/quick-start.md) 下载部署文件、配置密钥并启动服务即可，无需额外配置数据库。

## 使用 PostgreSQL

安装 Docker Compose 后，创建部署目录并下载文件：

```sh
mkdir picloom
cd picloom
curl -fL https://raw.githubusercontent.com/llleixx/picloom/main/compose.postgres.yml -o compose.yml
curl -fL https://raw.githubusercontent.com/llleixx/picloom/main/docker/.env.example -o .env
```

编辑 `.env`：

- `ENCRYPTION_KEY`：加密密钥，用 `openssl rand -hex 32` 生成。
- `INITIAL_OWNER_USERNAME`：初始管理员用户名，留空默认为 `admin`；仅在数据库尚无用户时生效，名称规则见[环境变量参考](../reference/settings.md#部署参数)。
- `INITIAL_OWNER_PASSWORD`：初始管理员密码，至少 6 个字符，仅在首次创建 Owner 时生效。
- `POSTGRES_PASSWORD`：数据库密码，使用与 `ENCRYPTION_KEY` 不同的值；该密码会拼入连接 URL，建议另行执行 `openssl rand -hex 32` 生成，避免特殊字符需要转义。

启动服务，Compose 会同时启动 PostgreSQL，并在数据库就绪后启动 Picloom：

```sh
docker compose up -d
```

访问 `http://localhost:7425`，用配置的用户名（默认 `admin`）和初始密码登录。默认存储与上传配置见 [快速开始](../guide/quick-start.md#默认配置)。

## 部署数据目录

以下宿主机路径均相对于 Compose 文件所在目录。两种方案都将 `./data` 挂载到容器的 `/var/lib/picloom`：

| 宿主机路径       | 容器内路径                 | 用途                                                     |
| ---------------- | -------------------------- | -------------------------------------------------------- |
| `./data/app`     | `/var/lib/picloom/app`     | 应用数据（`DATA_DIR`）；默认本地图片位于其中的 `images/` |
| `./data/backups` | `/var/lib/picloom/backups` | 内置备份                                                 |
| `./postgres`     | `/var/lib/postgresql/data` | PostgreSQL 数据，仅 PostgreSQL 方案使用                  |

PostgreSQL 仅替代数据库，插件包、主题包、`site-settings.json` 和默认本地图片仍保存在 `./data/app`。重建或升级容器时，保留原有 `.env`、`DATA_DIR` 和全部挂载目录（含额外挂载的本地存储目录）；修改 Compose 不会自动迁移已保存的存储路径。备份与升级步骤见 [数据、备份与升级](./data.md)。

## 调整端口与访问地址

在 `.env` 中修改后执行 `docker compose up -d` 应用：

| 配置              | 默认值    | 作用                                   |
| ----------------- | --------- | -------------------------------------- |
| `HTTP_PORT`       | `7425`    | 宿主机访问端口，容器内仍使用 `7425`    |
| `PUBLISH_ADDRESS` | `0.0.0.0` | 宿主机监听地址，默认监听所有 IPv4 接口 |

如果反向代理运行在同一宿主机上，可限制应用端口仅供本机访问：

```dotenv
PUBLISH_ADDRESS=127.0.0.1
HTTP_PORT=7425
```

域名、HTTPS 与可信代理配置见 [域名与反向代理](./proxy.md)。

## 启用 MCP {#mcp}

在部署目录的 `.env` 中设置 `MCP_ENABLED=true`，用原 Compose 文件执行 `docker compose up -d` 重建应用容器。沿用旧版 Compose 时，在 `picloom` 服务的 `environment` 中加入 `MCP_ENABLED: ${MCP_ENABLED:-false}`。无需新端口或数据卷。设为 `false` 并重建即可关闭，现有 API 令牌继续有效。

远程使用时先配置[站点地址与反向代理](./proxy.md)，然后[连接客户端](../guide/integrations.md#mcp)。未设置站点地址时，仅支持不带 Origin 的本机回环请求。

## 从源码构建镜像

在部署目录之外获取源码并构建镜像：

```sh
git clone https://github.com/llleixx/picloom.git picloom-src
cd picloom-src
docker build -t llleixx/picloom:latest .
```

回到保存 `compose.yml` 和 `.env` 的部署目录，使用本地镜像重建服务：

```sh
docker compose up -d --pull never --force-recreate
```
