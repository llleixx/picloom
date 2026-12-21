# Quick Start

## 1. Start the Service

With Docker Compose installed, create a directory and download the deployment files:

```sh
mkdir picloom
cd picloom
curl -fL https://raw.githubusercontent.com/llleixx/picloom/main/compose.sqlite.yml -o compose.yml
curl -fL https://raw.githubusercontent.com/llleixx/picloom/main/docker/.env.example -o .env
```

Edit `.env` and set `ENCRYPTION_KEY` (keep the same value across upgrades and manual restores):

```sh
openssl rand -hex 32
```

Set `INITIAL_OWNER_PASSWORD` (at least 6 characters). You can customize the initial username with `INITIAL_OWNER_USERNAME`, or leave it blank to default to `admin`; see [Settings & Environment Variables](../reference/settings.md#deployment-parameters) for naming rules. If the password is left blank, first startup generates a random password and prints it in `docker compose logs picloom`. Both variables only apply when the database has no users yet.

Start the service:

```sh
docker compose up -d
```

Open `http://localhost:7425` and sign in with the configured username (default `admin`) and initial password.

Data is stored in `data/` alongside `compose.yml`: `data/app/` holds application data and local images, and `data/backups/` holds built-in backups. Keep `data/` and your original `.env` when recreating the container. Before exposing the service publicly, configure [Domains & Reverse Proxy](../operations/proxy.md); for PostgreSQL and other setups, see [Docker Deployment](../operations/deploy.md).

## 2. Upload and Access

On the homepage, the upload profile defaults to `Default` (with all default formats enabled). Drop, paste, or select images (or paste a public image URL) to upload, then copy the result as URL, Markdown, HTML, or BBCode.

Copy the returned public link to view the image directly without signing in. Uploaded images can be viewed and managed in the admin workspace under **Library → Images**.

See [Understanding Picloom](./concepts.md) for how configuration pieces fit together. To compress stored uploads automatically or enable on-the-fly resizing such as `?w=320&format=webp`, see [Compress Images on Upload](./recipes.md#compress-images-on-upload) and [Generate Multiple Sizes from One Original](./recipes.md#generate-multiple-sizes).

## Default Configuration {#default-configuration}

First startup initializes the following configuration:

| Section                         | Default Setting                                                                                                                                                                |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Configuration → Storage Sources | `Default`: `Local Storage`, root directory `./images` (`./data/app/images` on the host)                                                                                        |
| Configuration → Storage Groups  | `Default`: includes the source above, `Priority` strategy, `1` copy                                                                                                            |
| Configuration → Upload Profiles | `Default`: public prefix `/i/`, `Random Path` (directory shard depth `2`), linked to the `Default` storage group, all default formats allowed, enabled and set as site default |
| Configuration → Pipelines       | Global access pipeline `Access pipeline` (no steps); no upload or post-save pipeline bound                                                                                     |

Guest uploads are disabled by default. To connect S3 or other storage backends, see [Storage Sources & Groups](./storage.md).
