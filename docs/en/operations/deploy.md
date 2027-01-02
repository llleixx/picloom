# Docker Deployment

## Choose a Database

| Option               | Best for                             | Host data directories     | Built-in backup |
| -------------------- | ------------------------------------ | ------------------------- | --------------- |
| SQLite (Recommended) | Standard single-instance deployments | `./data`                  | Supported       |
| PostgreSQL           | Deployments requiring PostgreSQL     | `./data` and `./postgres` | Supported       |

Both options run a single Picloom instance. Never share the same data directory across multiple instances. To switch databases, use [built-in backup and restore](./data.md). Switching Compose files alone does not migrate data.

## Using SQLite

Follow [Quick Start](../guide/quick-start.md) to download the deployment files, configure keys, and start the service. No extra database setup is required.

## Using PostgreSQL

After installing Docker Compose, create a deployment directory and download the files:

```sh
mkdir picloom
cd picloom
curl -fL https://raw.githubusercontent.com/llleixx/picloom/main/compose.postgres.yml -o compose.yml
curl -fL https://raw.githubusercontent.com/llleixx/picloom/main/docker/.env.example -o .env
```

Edit `.env`:

- `ENCRYPTION_KEY`: Encryption key generated with `openssl rand -hex 32`.
- `INITIAL_OWNER_USERNAME`: Initial administrator username (defaults to `admin` if left blank). Only applies when the database has no users yet; see [Environment Variables Reference](../reference/settings.md#deployment-parameters) for naming rules.
- `INITIAL_OWNER_PASSWORD`: Initial administrator password (at least 6 characters). Only applies when creating the first Owner.
- `POSTGRES_PASSWORD`: Database password. Use a value different from `ENCRYPTION_KEY`. Because this password is interpolated into the connection URL, generate it separately with `openssl rand -hex 32` to avoid characters that require URL escaping.

Start the services. Compose starts PostgreSQL first and launches Picloom once the database is ready:

```sh
docker compose up -d
```

Open `http://localhost:7425` and sign in with the configured username (`admin` by default) and initial password. See [Quick Start](../guide/quick-start.md#default-configuration) for default storage and upload settings.

## Deployment Data Directories

The host paths below are relative to the directory containing your Compose file. Both setups mount `./data` to `/var/lib/picloom` inside the container:

| Host path        | Container path             | Purpose                                                                         |
| ---------------- | -------------------------- | ------------------------------------------------------------------------------- |
| `./data/app`     | `/var/lib/picloom/app`     | Application data (`DATA_DIR`); default local images live in `images/` inside it |
| `./data/backups` | `/var/lib/picloom/backups` | Built-in backups                                                                |
| `./postgres`     | `/var/lib/postgresql/data` | PostgreSQL data (PostgreSQL setup only)                                         |

PostgreSQL replaces only the database. Plugin packages, theme packages, `site-settings.json`, and default local images are still stored in `./data/app`. When recreating or upgrading containers, keep your existing `.env`, `DATA_DIR`, and all mounted directories (including any extra mounted local storage directories); modifying Compose does not automatically migrate saved storage paths. For backup and upgrade steps, see [Data, Backups & Upgrades](./data.md).

## Change Ports and Listen Addresses

Edit `.env` and run `docker compose up -d` to apply changes:

| Setting           | Default   | Purpose                                                      |
| ----------------- | --------- | ------------------------------------------------------------ |
| `HTTP_PORT`       | `7425`    | Host port; the container still listens on `7425`             |
| `PUBLISH_ADDRESS` | `0.0.0.0` | Host bind address; listens on all IPv4 interfaces by default |

If a reverse proxy runs on the same host, restrict the application port to localhost:

```dotenv
PUBLISH_ADDRESS=127.0.0.1
HTTP_PORT=7425
```

For domains, HTTPS, and trusted proxies, see [Domains & Reverse Proxy](./proxy.md).

## Enable MCP {#mcp}

Set `MCP_ENABLED=true` in your deployment’s `.env`. Recreate the application with `docker compose up -d` using your existing Compose file. For older Compose files, add `MCP_ENABLED: ${MCP_ENABLED:-false}` to the `picloom` service’s `environment`. No new port or volume is needed. To disable MCP, set it to `false` and recreate the container. Existing API tokens remain valid.

For remote access, [configure the site URL and reverse proxy](./proxy.md) before [connecting a client](../guide/integrations.md#mcp). Without a configured site URL, only loopback requests without an Origin header are accepted.

## Build from Source {#build-from-source}

Outside your deployment directory, clone the source repository and build the image:

```sh
git clone https://github.com/llleixx/picloom.git picloom-src
cd picloom-src
docker build -t llleixx/picloom:latest .
```

Return to the deployment directory containing `compose.yml` and `.env`, then recreate the service with the local image:

```sh
docker compose up -d --pull never --force-recreate
```
