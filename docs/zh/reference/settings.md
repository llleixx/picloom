# 设置与环境变量

表中的 Web 字段名即 `GET/PUT /api/settings` 使用的 JSON 键名；Web 界面会按输入框标注的单位自动换算字节与时间。

## 设置入口

| 配置方式     | 适用内容                                       | 生效方式                                                     |
| ------------ | ---------------------------------------------- | ------------------------------------------------------------ |
| 环境变量     | 密钥、数据库、监听地址，以及运行设置的初始值   | 部署参数在每次启动时读取；运行设置仅在首次初始化时读取       |
| Web **设置** | 网站、域名、防盗链、缓存、游客额度、容量与并发 | 保存到 `DATA_DIR/site-settings.json`，立即生效并在重启后保留 |

首次启动会自动持久化运行设置，已有部署请在 Web **设置** 页面修改（若旧版 `site-settings.json` 缺少 `trustedProxies`，启动时会用 `TRUSTED_PROXIES` 补入一次）。Docker 部署使用 `docker/.env.example`，源码开发使用根目录 `.env.example`；Compose 目录下的 `.env` 仅替换 Compose 文件中引用的变量，新增环境变量需同步写入容器 `environment`。

## 部署参数

| 环境变量                 | 默认值 / 要求                                                | 用途                                                                                                                                                                     |
| ------------------------ | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `ENCRYPTION_KEY`         | 必填，64 位十六进制                                          | 加密插件凭据与会话 CSRF 摘要；已保存数据的部署不可直接更换此值                                                                                                           |
| `DATA_DIR`               | 源码 `./data`；Docker `/var/lib/picloom/app`                 | 应用数据根目录，保存 SQLite 数据库、设置、插件、主题与临时缓存，也是插件本地目录相对路径的解析基准                                                                       |
| `DATABASE_URL`           | 空                                                           | 空值使用 `DATA_DIR/database.sqlite`；非空时使用 `postgres://` 或 `postgresql://` 连接指定数据库（支持 `sslmode`，经事务连接池如 PgBouncer 连接时可附加 `prepare=false`） |
| `HOST` / `PORT`          | `127.0.0.1` / `7425`（端口 1–65535）                         | 进程监听地址与端口；Docker 镜像内固定 `HOST=0.0.0.0`、`PORT=7425`，宿主机映射由 `PUBLISH_ADDRESS` 与 `HTTP_PORT` 控制                                                    |
| `INITIAL_OWNER_USERNAME` | `admin`                                                      | 仅数据库尚无用户时生效；去首尾空白并转小写，1–64 位 `a-z0-9_.-`，非法值会阻止首次启动                                                                                    |
| `INITIAL_OWNER_PASSWORD` | 空；指定时至少 6 字符                                        | 仅首次创建 Owner 时生效；留空时随机生成并打印一次                                                                                                                        |
| `REGISTRY_URL`           | `https://llleixx.github.io/picloom-extensions/registry.json` | 扩展市场索引地址，须为不含账号密码的公网 `https://` URL                                                                                                                  |

目录挂载见 [Docker 部署](../operations/deploy.md)，反向代理见 [域名与反向代理](../operations/proxy.md)。

## 网站与域名

| Web 字段          | 环境变量 / 默认                            | 校验与用途                                                                                                                                                            |
| ----------------- | ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `enabledLocales`  | 无环境变量，`["zh-CN", "en-US"]`           | 首页（`/`）启用语言列表，至少 1 项且不重复；登录页与管理后台始终使用全部内置语言（`zh-CN`、`en-US`）                                                                  |
| `defaultLocale`   | 无环境变量，`"en-US"`                      | 默认语言，必须包含在 `enabledLocales` 中；按“用户显式选择 → 浏览器偏好首个匹配项 → `defaultLocale`”解析                                                               |
| `content`         | 无环境变量，初始化中英文 `Picloom` 与简介  | 按规范语言代码保存 `{ name?, description? }`，`name` ≤ 100 字符、`description` ≤ 300 字符                                                                             |
| `siteLogoUrl`     | 无环境变量，初始化 `"/assets/picloom.svg"` | ≤ 2048 字符，不含账号密码的 HTTP(S) 图片 URL 或 `/assets/picloom.svg`；留空不显示                                                                                     |
| `siteFaviconUrl`  | 无环境变量，初始化 `"/assets/picloom.svg"` | ≤ 2048 字符，规则同 `siteLogoUrl`；留空移除标签页图标                                                                                                                 |
| `publicOrigin`    | `PUBLIC_ORIGIN`，空                        | 站点地址（如 `https://pic.example.com`），仅含 HTTP(S) 协议与主机端口；用于 API `Origin` 校验、HTTPS Cookie `Secure` 标记与默认链接生成                               |
| `imageOrigin`     | `IMAGE_ORIGIN`，`null`（跟随站点地址）     | 独立图片公开地址，格式同 `publicOrigin`；留空时依次使用 `publicOrigin`、当前请求来源                                                                                  |
| `blockedImageUrl` | 无环境变量，默认为空                       | 封禁图片的公开直链默认返回内置 WebP（`200`）；填写 HTTP(S) 图片 URL 后跳转至该地址（`302`）。最多 2048 字符，不含账号密码。两种响应均使用 `Cache-Control: no-store`。 |

后台保存后通知等任务没有浏览器请求来源，需生成完整图片 URL 时应配置 `publicOrigin` 或 `imageOrigin`。

站点名称与简介按语言独立存储，例如：

```json
{
  "enabledLocales": ["zh-CN", "en-US"],
  "defaultLocale": "zh-CN",
  "content": {
    "zh-CN": { "name": "拾光图床", "description": "收集和分享生活中的图片" },
    "en-US": { "description": "Collect and share moments from your life." }
  }
}
```

文案只读取当前界面语言的实际值，不向基础语言、`defaultLocale` 或内置文案回退（上例在英文界面下站点名称为空）。初始名称、简介和图标仅在新站点首次初始化时写入，主动清空后不会自动补回，停用语言也不会删除已保存的内容。当前页面若暂未启用用户已选语言偏好，不会覆盖浏览器中已保存的偏好。

## 防盗链

| Web 字段              | 环境变量 / 默认                 | 校验与用途                                                                                               |
| --------------------- | ------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `hotlinkEnabled`      | `HOTLINK_ENABLED=false`         | 是否按请求 `Referer` 限制公开图片访问                                                                    |
| `hotlinkAllowedHosts` | `HOTLINK_ALLOWED_HOSTS`，空列表 | 允许的主机名列表，最多 200 条，单条主机名 ≤ 253 字符；支持子域名通配 `*.example.com`（不匹配根域名本身） |
| `hotlinkAllowEmpty`   | `HOTLINK_ALLOW_EMPTY=true`      | 是否允许不带 `Referer` 的请求                                                                            |

`publicOrigin` 与 `imageOrigin` 所在主机始终允许访问。Web 每行填写一个主机名，环境变量用逗号分隔，不要包含协议或路径。CDN 与反向代理注意事项见 [域名与反向代理](../operations/proxy.md)。

## 缓存

| Web 字段           | 环境变量 / 默认                         | 校验与用途                                                                             |
| ------------------ | --------------------------------------- | -------------------------------------------------------------------------------------- |
| `uploadTempBytes`  | `UPLOAD_TEMP_BYTES=1073741824`（1 GiB） | 正整数（字节）；临时缓存总配额，覆盖上传分片、合并、处理中间文件与后台任务保留的源文件 |
| `cacheBytes`       | `CACHE_BYTES=1073741824`（1 GiB）       | 正整数（字节）；服务端派生缓存上限，空间不足时淘汰旧缓存，单项过大时不写入缓存         |
| `cacheTtlMs`       | `CACHE_TTL_MS=86400000`（24 小时）      | 正整数（毫秒）；派生缓存保留时长                                                       |
| `imageCacheMaxAge` | `IMAGE_CACHE_MAX_AGE=300`（5 分钟）     | 非负整数（秒）；公开图片响应 `Cache-Control` 有效期，`0` 要求每次重新验证              |

临时缓存与派生缓存配额相互独立。临时缓存不足时拒绝新上传或写入，不会删除运行中任务正在使用的文件；`imageCacheMaxAge` 控制客户端与 CDN 缓存行为，不占用服务端磁盘配额。

## 游客与上传

游客能否上传以及可使用哪些上传配置，在各上传配置中单独授权；以下游客字段仅限制额度。

| Web 字段                | 环境变量 / 默认                             | 校验与用途                                                                                              |
| ----------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `trustedProxies`        | `TRUSTED_PROXIES`，空列表                   | 可信代理 IPv4/IPv6 地址或 CIDR 网段（Web 每行一条，环境变量逗号分隔）；仅直连来源命中时采用 `X-Real-IP` |
| `guestMaxUploadBytes`   | 无环境变量，`null`                          | 正整数（字节）或 `null`；游客单文件上限，`null` 跟随全局上限                                            |
| `guestDailyUploadLimit` | 无环境变量，`null`                          | 非负整数或 `null`；按游客 IP 与 UTC 日期统计的每日上传次数，`null` 不限，`0` 禁止游客上传               |
| `maxUploadBytes`        | `MAX_UPLOAD_BYTES=52428800`（50 MiB）       | `1` – `5368709120`（5 GiB）；全局单文件大小上限，实际生效值取全局、用户与上传配置三者最小值             |
| `chunkThresholdBytes`   | `CHUNK_THRESHOLD_BYTES=8388608`（8 MiB）    | `1` – `5368709120`（5 GiB）；Web 上传器切换为分片上传的文件大小阈值                                     |
| `chunkPartBytes`        | `CHUNK_PART_BYTES=4194304`（4 MiB）         | `1` – `67108864`（64 MiB）；新建分片会话的分片大小，已有会话保持创建时的值                              |
| `uploadSessionLimit`    | `UPLOAD_SESSION_LIMIT=100`                  | 正整数；允许同时存在的待完成／完成中分片会话总数                                                        |
| `uploadSessionTtlMs`    | `UPLOAD_SESSION_TTL_MS=86400000`（24 小时） | 正整数（毫秒）；分片会话自创建起的有效期                                                                |

## 并发与图片处理

| Web 字段                | 环境变量 / 默认            | 校验范围    | 用途                                                          |
| ----------------------- | -------------------------- | ----------- | ------------------------------------------------------------- |
| `uploadConcurrency`     | `UPLOAD_CONCURRENCY=4`     | `1` – `32`  | 上传接收与完成处理的并发数，同时返回给 Web 上传器控制文件并发 |
| `partConcurrency`       | `PART_CONCURRENCY=2`       | `1` – `16`  | 单文件分片会话同时接收的分片数，同时返回给 Web 上传器         |
| `processingConcurrency` | `PROCESSING_CONCURRENCY=2` | `1` – `128` | 上传处理链、访问处理链与缩略图共用的处理并发数                |
| `processingQueue`       | `PROCESSING_QUEUE=16`      | 正整数      | 图片处理并发占满后允许排队的数量，超限返回 `BUSY`             |
| `writeConcurrency`      | `WRITE_CONCURRENCY=4`      | `1` – `128` | 存储写入并发数（含首次上传、剩余副本写入与重试）              |
| `postSaveConcurrency`   | `POST_SAVE_CONCURRENCY=2`  | `1` – `128` | 保存后处理链并发数，每条完整处理链占 1 个名额                 |
| `deleteConcurrency`     | `DELETE_CONCURRENCY=2`     | `1` – `128` | 远端副本删除并发数                                            |
| `retryLimit`            | `RETRY_LIMIT=5`            | 正整数      | 可重试后台任务的最大尝试次数（含首次执行）                    |
| `maxDimension`          | `MAX_DIMENSION=8192`       | 正整数      | 单边像素上限（px），传入插件并用于校验处理输出                |
| `maxPixels`             | `MAX_PIXELS=40000000`      | 正整数      | 图片总像素上限，限制解码与处理输出规模                        |

运行配额与队列关系见 [容量与并发](../operations/resources.md)，内置图片处理参数见 [图片处理插件](./plugins/sharp.md)。
