# Data Access & Initialization

The SQL database stores accounts, extension instance configurations, image records, replica locations, and background task progress; it never stores image bytes. Site runtime settings (branding, concurrency limits, caching, hotlink protection, etc.) as well as installed theme configs and enabled state live in `DATA_DIR/site-settings.json`, not in SQL.

## Data & Configuration Tables

| Domain                           | Main Tables                                                                     | Stored Data                                                                                                                                                  |
| -------------------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Accounts & Auth                  | `users`, `sessions`, `api_tokens`, `user_upload_profiles`, `daily_upload_usage` | User roles and quotas, login sessions, API tokens, authorized upload profiles, and daily upload counts                                                       |
| Plugin Instances                 | `plugin_instances`                                                              | Path, storage, or processor instance config (`config_json`), encrypted secrets (`secrets_encrypted`), and init error (`init_error_json`)                     |
| Storage Groups & Upload Profiles | `storage_groups`, `storage_group_members`, `upload_profiles`                    | Storage source grouping and selection policies, plus upload profiles binding path instances, storage groups, upload/post-save pipelines, and public prefixes |
| Pipelines & Steps                | `pipelines`, `pipeline_steps`                                                   | Upload, Access (global singleton), and Post-Save pipelines defining step order, inapplicable behavior, and exposed request parameters                        |
| Files, Replicas & Tasks          | `files`, `file_replicas`, `tasks`, `upload_sessions`                            | Public paths and metadata, per-source replica locations and states, background write/post-save/delete task progress, and chunked upload sessions             |
| Organization                     | `tags`, `collections`, `file_tags`, `collection_files`                          | Registered user tags, collections, and many-to-many file associations                                                                                        |
| Source Cleanups                  | `source_cleanup_jobs`, `source_cleanup_items`                                   | Per-source batch delete or detach jobs, purged image counter (`removed_item_count`), and target replica snapshots                                            |

Full domain types and repository methods are defined in `src/persistence/port.ts`.

## Using Persistence Ports

Core services hold a `Persistence` instance and receive transaction-scoped `Repositories` inside callbacks:

```ts
import type { Persistence } from "../persistence/port";

export async function listEnabledProfiles(db: Persistence) {
  return db.read(async (r) => {
    const profiles = await r.profiles();
    return profiles.filter((profile) => profile.enabled);
  });
}
```

| API                        | Purpose                                                                                                    |
| -------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `db.read(callback)`        | Read data inside a consistent transaction snapshot                                                         |
| `db.transaction(callback)` | Re-verify preconditions and atomically update multiple records in one transaction                          |
| `Repositories`             | Domain data access methods; valid only inside the current callback and must not be cached across callbacks |

State transitions must re-read records and verify preconditions inside the transaction; write methods such as `saveFile(value, expectedStatus)` check the expected status to guard against concurrent overwrites. Operations spanning files, replicas, and tasks should reuse existing helpers under `src/core/`.

## Transactions & External Operations

The persistence layer retries PostgreSQL transactions up to five times after a serialization conflict and up to twice after a deadlock. It varies the delay between serialization retries to reduce repeated conflicts. **Transaction callbacks may execute more than once and must contain only pure database operations.**

Storage I/O, plugin calls, network notifications, and local file deletions must stay outside transactions: register or claim work in a transaction, run external operations outside, then open a new transaction to re-verify current state and commit the outcome. See [File, Replica & Task State Machines](./states.md) for crash recovery and late-result handling.

## Shared Database Implementation

| File (`src/persistence/`)              | Responsibility                                                                                |
| -------------------------------------- | --------------------------------------------------------------------------------------------- |
| `open.ts`                              | Connects to PostgreSQL when `DATABASE_URL` is set, otherwise opens `DATA_DIR/database.sqlite` |
| `port.ts`                              | Domain data models and async repository interfaces                                            |
| `repositories.ts`                      | Shared Kysely queries and column type conversions for both engines                            |
| `store.ts`                             | Transaction wrapper, unique/foreign-key conflict mapping, and PostgreSQL serialization retry  |
| `sqlite/store.ts`, `postgres/store.ts` | Connection pool/worker setup, initial schema creation, and `schema_info` verification         |

SQLite enables foreign keys, WAL, and busy timeout; PostgreSQL uses `repeatable read` for read transactions and `serializable` for write transactions. Booleans are stored as `0/1` integers and timestamps as Unix millisecond integers, converted by `repositories.ts` and `values.ts`.

## Modifying the Database Schema

Schemas are defined in `src/persistence/sqlite/001_initial.sql` and `src/persistence/postgres/001_initial.sql`. When changing the schema, update both SQL files, `port.ts`, `repositories.ts`, and affected business logic together. On startup, the application hashes the SQL file with SHA-256 and compares it against `schema_info`, refusing to start on mismatch.

An empty database is initialized automatically on first server startup, or you can stop the server, configure `.env`, and run `bun run init-db` manually (which opens the full app via `bootstrap`, loading plugins and running recovery).

## Required Verification {#required-verification}

Run SQLite persistence contract tests:

```sh
bun test tests/persistence.test.ts
```

After changing shared queries or initial schemas, run PostgreSQL contract and integration tests against a test database with permission to create schemas:

```sh
TEST_POSTGRES_URL=postgresql://picloom:password@127.0.0.1:5432/picloom_test bun run test:postgres
```

Each test run creates an isolated random schema and drops it on completion. Add new general repository methods to the shared `tests/persistence.contract.ts`. To run `fixture()`-based unit tests from `tests/helpers.ts` against PostgreSQL, pass the `TEST_FIXTURE_POSTGRES_URL` environment variable.
