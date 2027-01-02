# Domains & Reverse Proxy

Admin pages, uploads, and image URLs can share the same domain (for example, `https://pic.example.com`). Point your DNS records to the server and prepare an HTTPS certificate first. The examples below use Nginx on the host.

## Configure Picloom

For an existing deployment, set **Settings → Website → Site origin** to `https://pic.example.com` and save (`PUBLIC_ORIGIN` is only used during initial startup). The site origin must include the protocol, with no path or trailing slash.

In your deployment directory's `.env`, restrict the bind address (and optionally set `PUBLIC_ORIGIN` before first startup):

```dotenv
PUBLIC_ORIGIN=https://pic.example.com
PUBLISH_ADDRESS=127.0.0.1
HTTP_PORT=7425
```

Apply the configuration:

```sh
docker compose up -d
```

After changing an existing deployment's site origin to HTTPS, sign in again via the HTTPS URL.

## Configure Nginx

Place the following configuration in an Nginx site config file (loaded inside the `http` block), replacing the domain name and certificate paths:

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

`client_max_body_size 256m` caps the HTTP request body size, covering the default `50 MiB` single-file limit, `4 MiB` chunk size, and plugin packages up to `200 MiB` (Picloom still enforces per-endpoint body limits). Increase this value if you raise the file or chunk limits above it, or upload backup archives up to `5 GiB` through the web UI.

Test and reload Nginx:

```sh
sudo nginx -t && sudo nginx -s reload
```

If Nginx runs in another container, attach both containers to the same Docker network and change the upstream to `http://picloom:7425`.

When [MCP](../guide/integrations.md#mcp) is enabled, route `/api/mcp` through the management domain. Preserve Host, Origin, Authorization, MCP-Protocol-Version, Mcp-Method and Mcp-Name. Allow JSON and event-stream responses to POST requests. If the proxy delays events, disable response buffering for this path.

## Forward Real Client IPs {#forward-real-client-ips}

Features such as guest daily quotas rely on the client IP. Picloom reads `X-Real-IP` only when the direct connection source matches the trusted proxy list; otherwise it uses the direct peer IP.

Under **Settings → Guest Uploads → Trusted proxies**, enter the IP addresses used by the proxy when connecting to Picloom—one IPv4 address, IPv6 address, or CIDR range per line. Changes take effect immediately upon saving; leave blank to trust no proxies. The proxy must overwrite `X-Real-IP` (as in the Nginx example above). For environment variable initialization rules, see [Settings Reference](../reference/settings.md#where-settings-live).

If a CDN sits in front of Nginx, configure Nginx to trust only that CDN's origin-pull IP ranges to restore the real client IP before setting `X-Real-IP` for Picloom.

## Use a Separate Image Domain (Optional)

To separate the admin portal from public image URLs, configure both fields:

| Setting                                                  | Example                   | Purpose                                                                        |
| -------------------------------------------------------- | ------------------------- | ------------------------------------------------------------------------------ |
| **Settings → Website → Site origin**                     | `https://pic.example.com` | Admin and upload portal; request origin validation                             |
| **Settings → Public image access → Public image origin** | `https://img.example.com` | Base origin for generated public image URLs; leave blank to follow Site origin |

Configure DNS, HTTPS certificates, and reverse proxy forwarding to Picloom for the image domain as well. This setting only changes the domain used in generated links; it does not restrict that domain to image-only traffic. Background tasks such as post-save notifications run without a browser request context, so configure either Site origin or Public image origin if they need full image URLs.

## CDN & Hotlink Protection (Optional)

CDNs cache by image path and honor the response `Cache-Control` header; do not force-cache admin pages, authentication, or upload APIs. If you enable access processing parameters, include query strings in the CDN cache key so different dimensions do not share the same cached object. For cache lifetime details, see [Server Cache and Client Cache](./resources.md#server-and-client-cache).

Hotlink protection validates the request `Referer` host, supporting exact hostnames, `*.example.com` subdomain wildcards, and optionally allowing empty `Referer` headers. CDN cache hits and direct storage redirects bypass Picloom, so configure equivalent hotlink rules on your CDN or storage provider if needed.
