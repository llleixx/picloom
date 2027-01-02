# 域名与反向代理

管理页面、上传和图片访问可共用同一域名（如 `https://pic.example.com`）。先将域名解析到服务器并准备好 HTTPS 证书，下面以宿主机上的 Nginx 为例。

## 配置 Picloom

已有部署先在 **设置 → 网站 → 站点地址** 填写 `https://pic.example.com` 并保存；`PUBLIC_ORIGIN` 仅用于首次启动初始化。站点地址包含协议，不带路径和末尾斜杠。

在部署目录的 `.env` 中限制监听地址（首次启动前可一并设置 `PUBLIC_ORIGIN`）：

```dotenv
PUBLIC_ORIGIN=https://pic.example.com
PUBLISH_ADDRESS=127.0.0.1
HTTP_PORT=7425
```

应用配置：

```sh
docker compose up -d
```

已有部署将站点地址改为 HTTPS 后，需通过 HTTPS 地址重新登录。

## 配置 Nginx

将以下配置放入 Nginx 站点配置文件（由 `http` 块加载），替换域名与证书路径：

```nginx
server {
    listen 80;
    server_name pic.example.com;
    return 301 https://pic.example.com$request_uri;
}

server {
    listen 443 ssl;
    server_name pic.example.com;

    ssl_certificate /etc/nginx/certs/pic.example.com/fullchain.pem;
    ssl_certificate_key /etc/nginx/certs/pic.example.com/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;

    client_max_body_size 256m;

    location / {
        proxy_pass http://127.0.0.1:7425;
        proxy_set_header Host $http_host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_read_timeout 180s;
    }
}
```

`client_max_body_size 256m` 限制单次 HTTP 请求体大小，覆盖默认的 `50 MiB` 单文件上限、`4 MiB` 分片大小以及最大 `200 MiB` 的插件包上传（应用自身仍按接口分别限制请求体大小）。调高单文件或分片上限，或通过后台直传最大 `5 GiB` 的备份包时，需同步调大该值。

检查配置并重载：

```sh
sudo nginx -t && sudo nginx -s reload
```

若 Nginx 运行在另一容器中，将两者加入同一 Docker 网络，并把上游改为 `http://picloom:7425`。

启用 [MCP](../guide/integrations.md#mcp) 后，`/api/mcp` 使用管理域名。代理应保留 Host、Origin、Authorization、MCP-Protocol-Version、Mcp-Method 和 Mcp-Name，允许 POST 返回 JSON 或事件流。若代理缓冲导致客户端等待，请为该路径关闭响应缓冲。

## 获取真实客户端 IP

游客每日额度等功能依赖客户端 IP。Picloom 仅在直连来源命中可信代理列表时读取 `X-Real-IP`，否则使用直连来源 IP。

在 **设置 → 游客上传 → 可信代理** 填写代理连接 Picloom 时实际使用的 IP，每行一个 IPv4、IPv6 地址或 CIDR 网段，保存后立即生效；留空则不信任任何代理。代理必须覆盖 `X-Real-IP`（上方 Nginx 示例已配置）。环境变量初始化规则见[设置参考](../reference/settings.md#设置入口)。

若前端还有 CDN，需先在 Nginx 侧仅信任该 CDN 回源网段以还原真实客户端 IP，再写入 `X-Real-IP` 转发给 Picloom。

## 单独使用图片域名（可选）

需要区分管理入口与图片链接时，分别配置：

| 设置位置                               | 示例                      | 用途                               |
| -------------------------------------- | ------------------------- | ---------------------------------- |
| **设置 → 网站 → 站点地址**             | `https://pic.example.com` | 管理与上传入口、请求来源校验       |
| **设置 → 公开图片访问 → 图片公开地址** | `https://img.example.com` | 生成图片公开链接；留空跟随站点地址 |

为图片域名配置 DNS 解析、HTTPS 证书和反向代理，同样转发到 Picloom；该设置只改变生成的链接域名，不限制该域名仅访问图片。后台保存后通知等任务没有浏览器请求上下文，需生成完整图片 URL 时应填写站点地址或图片公开地址。

## CDN 与防盗链（可选）

CDN 按图片路径缓存，并遵循响应的 `Cache-Control`；管理页面、认证和上传 API 不要配置强制缓存。启用访问处理参数时，CDN 缓存键需保留查询参数，避免不同尺寸共用同一缓存。缓存有效期说明见[服务端缓存与客户端缓存](./resources.md#服务端缓存与客户端缓存)。

防盗链按 `Referer` 检查来源主机，支持精确主机名、`*.example.com` 子域名通配以及允许空 `Referer`。CDN 命中缓存或存储直连重定向不会经过 Picloom，需在 CDN 或存储服务侧另行配置防盗链规则。
