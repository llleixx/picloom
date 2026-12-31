# Data, Backups & Upgrades

## Data to Preserve

| Data              | Contents                                                                                                                                                                         | How to preserve                                                                                                            |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Database          | Accounts, file records, public paths, replica relations, tags, collections, and plugin configs                                                                                   | Built-in backups for SQLite and PostgreSQL                                                                                 |
| Application files | `site-settings.json` (runtime settings and active theme snapshot), plugin packages (`plugins/`), theme packages (`themes/`), upload and task staging files (`uploads/`, `temp/`) | Back up together with the database                                                                                         |
| Image content     | Original images in local storage directories, or remote objects in S3, WebDAV, etc.                                                                                              | Plugin-declared local directories are included in built-in backups; remote objects are protected by their storage provider |
| Deployment config | `compose.yml`, `.env` (including `ENCRYPTION_KEY`), volume mounts                                                                                                                | Back up separately                                                                                                         |

Derived cache (`cache/`) can be regenerated on demand and does not need to be backed up. Copying only the image directory cannot restore accounts, public paths, or replica records. If a broken theme prevents you from accessing the UI, see [Restore Default Pages](../guide/themes.md#restore-default-pages) to recover admin access.

## Create a Built-in Backup

For both databases, the Owner manages backups in **System → Maintenance → Backup & Restore**:

| Scope    | Contents                                                                                                                                                     |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Included | `database.sqlite`, `site-settings.json`, `plugins/`, `themes/`, `uploads/`, `temp/`, local directories declared by storage plugins, current `ENCRYPTION_KEY` |
| Excluded | Remote storage objects (such as S3), derived cache, `compose.yml`, and `.env`                                                                                |

Both backends store Picloom data in `database.sqlite` inside the archive. PostgreSQL exports only Picloom application tables and requires no `pg_dump` installation. Keep other instances and external writers stopped during backup and restore.

Backup limits: `5 GiB` maximum compressed archive size, `50 GiB` maximum expanded size (about 1,000,000 entries). Local storage directories must not contain the application data or backup directory, and symbolic links are not supported. Backup archives contain plugin credentials and the decryption key—restrict access after downloading.

1. Click **Create Backup**. The service enters maintenance mode, waits for in-flight requests and background tasks to finish, and writes the snapshot.
2. Once ready, click **Download** in the list to store the `.tar.gz` archive off-server, and keep your deployment config backed up separately. Docker stores backups in `./data/backups` on the host by default.

Owner can also automate backups with a [Backups and restore token](../guide/access.md#api-tokens). This permission includes downloading the archive, which contains secrets, even without **View saved secrets**. See the [HTTP API](../reference/http-api.md#other-management-endpoints).

## Restore from a Built-in Backup

The backup must match the running Picloom version. Restore checks the database schema and upgrades recognized older schemas automatically.

You can restore between SQLite and PostgreSQL in either direction. The target deployment’s `DATABASE_URL` determines which database receives the data. To migrate, download the source backup, stop the source site, then sign in as Owner on a fresh deployment of the same version.

**Create and download a backup of the current site before restoring.** The saved directory excludes the previous PostgreSQL database. A failed import or directory swap rolls back the transaction. If startup fails after commit or power is lost during restore, stop writes and check that the files and database match. If needed, restore your saved backup on a fresh deployment of the same version.

1. Under **System → Maintenance → Backup & Restore**, click **Import backup** to upload a `.tar.gz` archive (this only adds it to the list without overwriting data), or pick an existing backup in the list.
2. Click **Restore** next to the target backup, confirm **Restore** in the dialog, and sign in again after completion.

| Item                          | Behavior after restore                                                                                                                                                                                       |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Database and application data | Replaced as a complete set with the backup contents; the previous application directory is moved to a sibling `app.before-restore-<random-id>` directory (delete it manually once verified)                  |
| Local images                  | Migrated into `DATA_DIR/originals/<storage-source-id>` with storage source paths updated automatically; not written back to original external mount paths, and original external directories are not deleted |
| Plugin credentials            | Decrypted using the key stored in the backup and re-encrypted with the current deployment's `ENCRYPTION_KEY`; no need to edit the target `.env` key                                                          |
| Accounts and credentials      | Restores accounts, passwords and API tokens from the snapshot. Browser sessions expire.                                                                                                                      |

**Check tokens after restoring.** Tokens issued after the snapshot disappear, including the token that requested the restore if it was created later. Tokens revoked after the snapshot may work again if still valid. Sign in with the restored account, review **API Tokens** and revoke any token that should no longer work.

## PostgreSQL & Manual Backups

Follow these steps to back up the site manually with native database tools.

1. Stop Picloom so the database and local files stop changing.
2. Export PostgreSQL using `pg_dump` or similar tools (for manual SQLite backups, copy `database.sqlite` while stopped), and back up the full `DATA_DIR` along with all external local storage directories.
3. Back up `compose.yml`, `.env`, and volume mappings separately, then start the service again.

Never copy a running PostgreSQL data directory as a backup. Manual restores do not re-encrypt credentials automatically—you must restore the database and files as a matched set and keep the original `ENCRYPTION_KEY` from the time of backup.

## Upgrades

Review the [GitHub Releases](https://github.com/llleixx/picloom/releases) notes and back up your data first, then pull the new image and recreate the container in your deployment directory:

```sh
docker compose pull
docker compose up -d
```

Keep your existing data directories, mount paths, and `.env` across upgrades. When deploying from source, update by following [Build from Source](./deploy.md#build-from-source).

Startup automatically upgrades recognized older schemas. An unknown checksum stops startup with `SCHEMA_MISMATCH`. Switching back to an older image alone will not revert database changes—to roll back, run the previous image version alongside a backup from that version.
