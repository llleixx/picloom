# 快速开始

## 1. 启动服务

安装 Docker Compose 后，创建目录并下载部署文件：

```sh
mkdir picloom
cd picloom
curl -fL https://raw.githubusercontent.com/llleixx/picloom/main/compose.sqlite.yml -o compose.yml
curl -fL https://raw.githubusercontent.com/llleixx/picloom/main/docker/.env.example -o .env
```

编辑 `.env`，填写 `ENCRYPTION_KEY`（升级和手动恢复时保留原值）：

```sh
openssl rand -hex 32
```

设置 `INITIAL_OWNER_PASSWORD`（至少 6 个字符）。可通过 `INITIAL_OWNER_USERNAME` 自定义初始用户名，留空默认为 `admin`；命名规则见[环境变量参考](../reference/settings.md#部署参数)。若密码留空，首次启动会生成随机密码并输出到 `docker compose logs picloom`。这两项仅在数据库尚无用户时生效。

启动服务：

```sh
docker compose up -d
```

访问 `http://localhost:7425`，使用配置的用户名（默认 `admin`）和初始密码登录。

数据保存在 `compose.yml` 同级的 `data/` 目录：`data/app/` 保存应用数据和本地图片，`data/backups/` 保存内置备份。重建容器时保留 `data/` 和原有 `.env`。对外提供服务前请配置 [域名与反向代理](../operations/proxy.md)；PostgreSQL 等其他部署方式见 [Docker 部署](../operations/deploy.md)。

## 2. 上传并访问

打开首页，上传配置已默认选中 `Default`（支持全部默认格式）。拖入、粘贴或选择图片（也可粘贴公开图片直链）即可上传，结果支持复制为 URL、Markdown、HTML 或 BBCode。

复制返回的公开链接即可直接访问图片，无需登录。已上传的图片可在 **管理后台 → 图片**（侧栏 **图库 → 图片**）中查看和管理。

各配置项的组合关系见 [理解 Picloom](./concepts.md)；如需自动压缩存储体积或让链接支持 `?w=320&format=webp` 动态缩放，分别见 [上传压缩](./recipes.md#上传时自动压缩图片) 与 [缩略图场景](./recipes.md#用同一张原图生成不同尺寸)。

## 默认配置

首次启动会初始化以下配置：

| 配置入口        | 默认设置                                                                                                                   |
| --------------- | -------------------------------------------------------------------------------------------------------------------------- |
| 配置 → 存储源   | `Default`：本地存储，根目录 `./images`（对应宿主机 `./data/app/images`）                                                   |
| 配置 → 存储组   | `Default`：包含上述存储源，按优先级选择，副本数 `1`                                                                        |
| 配置 → 上传配置 | `Default`：公开路径前缀 `/i/`，随机路径（分片目录层数 `2`），关联 `Default` 存储组，支持全部默认格式，已启用并设为站点默认 |
| 配置 → 处理链   | 全局访问处理链 `Access pipeline`（无步骤）；未绑定上传处理链与保存后处理链                                                 |

访客上传默认关闭。连接 S3 等其他存储见 [存储源与存储组](./storage.md)。
