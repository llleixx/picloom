# Settings & Environment Variables

The web field names in the tables below are the exact JSON keys used by `GET/PUT /api/settings`. The web UI automatically converts between bytes/milliseconds and the units shown on each input.

## Where Settings Live {#where-settings-live}

| Method                | Covers                                                                               | How it takes effect                                                                              |
| --------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| Environment variables | Keys, database, listen address, and initial values for runtime settings              | Deployment parameters are read on every startup; runtime settings are read only on initial setup |
| Web **Settings**      | Website, domains, hotlink protection, cache, guest quotas, capacity, and concurrency | Saved to `DATA_DIR/site-settings.json`; takes effect immediately and persists across restarts    |

Runtime settings are persisted on first startup, so modify existing deployments through the web **Settings** page (if an older `site-settings.json` lacks `trustedProxies`, `TRUSTED_PROXIES` is backfilled once on startup). Docker deployments use `docker/.env.example` and source deployments use `.env.example` at the repo root. In a Compose directory, `.env` only substitutes variables referenced by the Compose file; any additional environment variables must also be passed into the container's `environment`.

## Deployment Parameters {#deployment-parameters}

| Variable                 | Default / requirement                                        | Purpose                                                                                                                                                                                                    |
| ------------------------ | ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ENCRYPTION_KEY`         | Required, 64 hex characters                                  | Encrypts plugin credentials and session CSRF digests; never change this directly on a deployment with existing data                                                                                        |
| `DATA_DIR`               | Source `./data`; Docker `/var/lib/picloom/app`               | Root directory for application data (SQLite database, settings, plugins, themes, temp cache) and the base path for resolving relative local directories in plugins                                         |
| `DATABASE_URL`           | Empty                                                        | Uses `DATA_DIR/database.sqlite` when empty; connects to PostgreSQL via `postgres://` or `postgresql://` when set (supports `sslmode`; append `prepare=false` behind transaction poolers such as PgBouncer) |
| `HOST` / `PORT`          | `127.0.0.1` / `7425` (port 1–65535)                          | Process listen address and port; inside the Docker image these are fixed to `HOST=0.0.0.0` and `PORT=7425`, while host mapping is controlled by `PUBLISH_ADDRESS` and `HTTP_PORT`                          |
| `INITIAL_OWNER_USERNAME` | `admin`                                                      | Applied only when the database has no users; trimmed and lowercased, 1–64 chars matching `a-z0-9_.-`; invalid values block initial startup                                                                 |
| `INITIAL_OWNER_PASSWORD` | Empty; at least 6 chars when set                             | Applied only when creating the initial Owner; if empty, a random password is generated and printed once                                                                                                    |
| `REGISTRY_URL`           | `https://llleixx.github.io/picloom-extensions/registry.json` | Extension marketplace index URL; must be a public `https://` URL without embedded credentials                                                                                                              |

For volume mounts, see [Docker Deployment](../operations/deploy.md). For reverse proxies, see [Domains & Reverse Proxy](../operations/proxy.md).

## Website & Domains

| Web field         | Environment variable / default                                            | Validation & purpose                                                                                                                                                                                      |
| ----------------- | ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `enabledLocales`  | No env var, `["zh-CN", "en-US"]`                                          | Languages enabled on the homepage (`/`), at least 1 unique locale; sign-in and admin pages always enable all built-in locales (`zh-CN`, `en-US`)                                                          |
| `defaultLocale`   | No env var, `"en-US"`                                                     | Default language, must appear in `enabledLocales`; resolved in order: explicit user choice → first matching browser preference → `defaultLocale`                                                          |
| `content`         | No env var, initialized with Chinese & English `Picloom` and descriptions | Stores `{ name?, description? }` per normalized locale code; `name` ≤ 100 chars, `description` ≤ 300 chars                                                                                                |
| `siteLogoUrl`     | No env var, initialized to `"/assets/picloom.svg"`                        | ≤ 2048 chars, HTTP(S) image URL without credentials or `/assets/picloom.svg`; leave empty to hide                                                                                                         |
| `siteFaviconUrl`  | No env var, initialized to `"/assets/picloom.svg"`                        | ≤ 2048 chars, same rules as `siteLogoUrl`; leave empty to omit the tab icon                                                                                                                               |
| `publicOrigin`    | `PUBLIC_ORIGIN`, empty                                                    | Site origin (e.g. `https://pic.example.com`), HTTP(S) scheme + host/port only; used for API `Origin` checks, HTTPS cookie `Secure` flag, and default link generation                                      |
| `imageOrigin`     | `IMAGE_ORIGIN`, `null` (follows site origin)                              | Separate public image origin, same format as `publicOrigin`; when empty, falls back to `publicOrigin` then the current request origin                                                                     |
| `blockedImageUrl` | No env var, empty by default                                              | Public links to blocked images return the built-in WebP (`200`), or redirect (`302`) to this HTTP(S) image URL. Up to 2048 characters, without credentials. Both responses use `Cache-Control: no-store`. |

Background tasks such as post-save notifications have no browser request context, so configure `publicOrigin` or `imageOrigin` if they need full image URLs.

Site names and descriptions are stored independently per locale, for example:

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

The UI reads only the exact entry for the active locale without falling back to a base language, `defaultLocale`, or built-in copy (in the example above, the site name is blank in the English UI). Default names, descriptions, and icons are written only during initial site setup; clearing them manually will not re-populate them, and disabling a locale does not delete its saved content. If a user's saved locale preference is not currently enabled on the page, their browser preference is preserved rather than overwritten.

## Hotlink Protection

| Web field             | Environment variable / default      | Validation & purpose                                                                                                                         |
| --------------------- | ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `hotlinkEnabled`      | `HOTLINK_ENABLED=false`             | Restricts public image access based on the request `Referer` header                                                                          |
| `hotlinkAllowedHosts` | `HOTLINK_ALLOWED_HOSTS`, empty list | Allowed hostnames, up to 200 entries, ≤ 253 chars each; supports `*.example.com` subdomain wildcards (does not match the apex domain itself) |
| `hotlinkAllowEmpty`   | `HOTLINK_ALLOW_EMPTY=true`          | Whether to allow requests without a `Referer` header                                                                                         |

Hosts matching `publicOrigin` and `imageOrigin` are always allowed. Enter one hostname per line in the web UI or comma-separated values in the environment variable, without schemes or paths. For CDN and reverse proxy caveats, see [Domains & Reverse Proxy](../operations/proxy.md).

## Cache {#cache}

| Web field          | Environment variable / default         | Validation & purpose                                                                                                                                                  |
| ------------------ | -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `uploadTempBytes`  | `UPLOAD_TEMP_BYTES=1073741824` (1 GiB) | Positive integer (bytes); total temporary cache quota covering upload chunks, merged files, intermediate processing files, and source files kept for background tasks |
| `cacheBytes`       | `CACHE_BYTES=1073741824` (1 GiB)       | Positive integer (bytes); server derived cache limit; evicts old entries when full and skips caching items larger than the budget                                     |
| `cacheTtlMs`       | `CACHE_TTL_MS=86400000` (24 hours)     | Positive integer (milliseconds); derived cache retention period                                                                                                       |
| `imageCacheMaxAge` | `IMAGE_CACHE_MAX_AGE=300` (5 minutes)  | Non-negative integer (seconds); `Cache-Control` max-age on public image responses; `0` requires revalidation on every request                                         |

Temporary cache and derived cache quotas are independent. When temporary cache is full, new uploads and writes are rejected without deleting files used by running tasks. `imageCacheMaxAge` governs browser and CDN caching and does not consume server disk quota.

## Guests & Uploads

Whether guests can upload and which upload profiles they may use are granted per upload profile; the guest settings below only control quotas.

| Web field               | Environment variable / default              | Validation & purpose                                                                                                                                                  |
| ----------------------- | ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `trustedProxies`        | `TRUSTED_PROXIES`, empty list               | Trusted proxy IPv4/IPv6 addresses or CIDR ranges (one per line in web UI, comma-separated in env var); `X-Real-IP` is honored only when the direct connection matches |
| `guestMaxUploadBytes`   | No env var, `null`                          | Positive integer (bytes) or `null`; guest per-file size limit (`null` follows the global limit)                                                                       |
| `guestDailyUploadLimit` | No env var, `null`                          | Non-negative integer or `null`; daily upload limit per guest IP and UTC day (`null` for unlimited, `0` to disable guest uploads)                                      |
| `maxUploadBytes`        | `MAX_UPLOAD_BYTES=52428800` (50 MiB)        | `1` – `5368709120` (5 GiB); global per-file size limit; effective limit is the minimum of global, user, and upload profile limits                                     |
| `chunkThresholdBytes`   | `CHUNK_THRESHOLD_BYTES=8388608` (8 MiB)     | `1` – `5368709120` (5 GiB); file size threshold where the web uploader switches to chunked upload                                                                     |
| `chunkPartBytes`        | `CHUNK_PART_BYTES=4194304` (4 MiB)          | `1` – `67108864` (64 MiB); chunk size for new upload sessions (existing sessions keep their creation-time size)                                                       |
| `uploadSessionLimit`    | `UPLOAD_SESSION_LIMIT=100`                  | Positive integer; maximum concurrent pending/completing chunked upload sessions                                                                                       |
| `uploadSessionTtlMs`    | `UPLOAD_SESSION_TTL_MS=86400000` (24 hours) | Positive integer (milliseconds); chunked upload session lifetime from creation                                                                                        |

## Concurrency and Image Processing {#concurrency-and-image-processing}

| Web field               | Environment variable / default | Allowed range    | Purpose                                                                                                            |
| ----------------------- | ------------------------------ | ---------------- | ------------------------------------------------------------------------------------------------------------------ |
| `uploadConcurrency`     | `UPLOAD_CONCURRENCY=4`         | `1` – `32`       | Concurrency limit for upload reception and completion; also returned to the web uploader to bound concurrent files |
| `partConcurrency`       | `PART_CONCURRENCY=2`           | `1` – `16`       | Concurrent chunks accepted per chunked upload session; also returned to the web uploader                           |
| `processingConcurrency` | `PROCESSING_CONCURRENCY=2`     | `1` – `128`      | Shared concurrency limit for upload pipelines, access pipelines, and thumbnails                                    |
| `processingQueue`       | `PROCESSING_QUEUE=16`          | Positive integer | Maximum queued requests when image processing concurrency is full; excess requests return `BUSY`                   |
| `writeConcurrency`      | `WRITE_CONCURRENCY=4`          | `1` – `128`      | Storage write concurrency (initial uploads, remaining replica writes, and retries)                                 |
| `postSaveConcurrency`   | `POST_SAVE_CONCURRENCY=2`      | `1` – `128`      | Post-Save Pipeline concurrency; each full pipeline execution holds 1 slot                                          |
| `deleteConcurrency`     | `DELETE_CONCURRENCY=2`         | `1` – `128`      | Remote replica deletion concurrency                                                                                |
| `retryLimit`            | `RETRY_LIMIT=5`                | Positive integer | Maximum attempts for retryable background tasks (including the first attempt)                                      |
| `maxDimension`          | `MAX_DIMENSION=8192`           | Positive integer | Maximum output dimension per side (px), passed to plugins and enforced on processed outputs                        |
| `maxPixels`             | `MAX_PIXELS=40000000`          | Positive integer | Maximum total pixel count, bounding decoding and processed output size                                             |

For how runtime quotas and queues interact, see [Capacity & Concurrency](../operations/resources.md). For built-in processor options, see [Image Processing Plugin](./plugins/sharp.md).
