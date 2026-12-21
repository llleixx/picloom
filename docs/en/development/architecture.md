# Architecture & Codebase

Picloom core coordinates file uploads, public access, replica scheduling, and cleanup, while plugins handle path generation, storage backends, and image processing. The database tracks file, replica, and task states, storage plugins manage image bytes, and the admin console and public themes interact with core capabilities through the HTTP API.

## Repository Boundaries

- `picloom`: Main application, built-in plugins, built-in default theme (`themes/default`), and host integration examples (`examples`).
- `picloom-tooling`: Shared rules, plugin/theme SDKs, packaging/validation tools, and project scaffolds.
- `picloom-extensions`: Official external plugins and themes.

Both the main application and official extensions depend on the toolchain via package entry points (`@picloom/*`) rather than cross-repository source imports.

## Startup Flow

During development, `bun run dev` watches and runs `src/main.ts` directly. The production image builds `/app/picloom` with `bun build --compile --no-aot --trim`, keeping the JIT available to external plugins and their workers. Health checks and offline commands use the same executable.

```mermaid
flowchart TD
  main["main.ts: Process entry"] --> runtime["runtime.ts: Runtime orchestration"]
  runtime --> bootstrap["bootstrap.ts: App assembly"]
  bootstrap --> db[Open database and initialize schema]
  db --> services[Create services, plugin and theme managers]
  services --> recovery[Load plugins and themes, recover unfinished work]
  recovery --> ready[Initialize default config and Owner]
  ready --> serve[HTTP server and maintenance loop]
```

| Entry Point        | Responsibility                                                                                                                    |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| `src/release.ts`   | Routes container startup, `healthcheck`, and offline commands to their entry points                                               |
| `src/main.ts`      | Starts the Bun HTTP server, parses trusted proxy addresses, and handles shutdown signals                                          |
| `src/runtime.ts`   | Drives app assembly and initial setup, and coordinates live requests, periodic maintenance, backup/restore, and graceful shutdown |
| `src/bootstrap.ts` | Opens persistence, assembles core services, loads plugins and themes, and recovers unfinished files and upload sessions           |
| `src/cli.ts`       | Runs offline commands such as `init-db`, `init-dev`, and `reset-owner-password` without starting the HTTP server                  |

A data-directory lock prevents multiple processes from reading or writing the same `DATA_DIR` concurrently; stop any server using that directory before running CLI commands.

## Backup & Shutdown Coordination

`runtime.ts` blocks new work before draining in-flight operations during maintenance and shutdown:

| Scenario          | Coordination Sequence                                                                                                                                                                                                                      |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Backup or restore | Enter maintenance state -> wait for in-flight requests and maintenance loop -> pause task claiming and wait for running tasks -> close app -> run backup or restore -> reopen app                                                          |
| Shutdown          | Stop HTTP server and maintenance loop -> wait for active maintenance operations and in-flight requests -> pause task claiming -> close core services, cancel and wait for remaining tasks -> release plugins, database, and directory lock |

If a shutdown signal arrives while reopening the app after a backup, task claiming is paused immediately upon reopen and shutdown proceeds. See [Cancellation and Restart](./states.md#cancellation-and-restart) for file recovery rules and [Data, Backups & Upgrades](../operations/data.md) for backup details.

## Upload Flow

```mermaid
flowchart TD
  request[HTTP upload request] --> intake[Validate auth, quota, and upload profile]
  intake --> temporary[Receive content into temporary cache]
  temporary --> processing["Upload Pipeline"]
  processing --> path[Generate storage path via path plugin]
  path --> register[Register file, replicas, and write tasks in transaction]
  register --> write[Task runner writes replicas concurrently]
  write --> publish[Upload flow publishes file on first success]
  publish --> response[Return image URL]
  publish --> tasks[Continue remaining writes and post-save processing]
```

Chunked upload sessions are managed by `core/uploads.ts` and enter this same main upload flow once merged. `core/files.ts` handles upload orchestration, pipeline execution, and file lifecycle; the client receives success as soon as the first replica is ready and published, while remaining replica writes and post-save processing continue in the background.

## Image Access Flow

```mermaid
flowchart TD
  request[Full public path] --> lookup[Look up file and check access conditions]
  lookup --> processing{Needs access processing?}
  processing -->|No| original[Select available replica, stream content or redirect]
  processing -->|Yes| cache{Derived cache hit?}
  cache -->|Yes| stream[Return cached file stream]
  cache -->|No| transform["Read original and run Access Pipeline"]
  transform --> response[Return result, write cache if eligible]
```

`core/derived-images.ts` coalesces concurrent requests with identical parameters and schedules access processing, `core/cache.ts` manages the on-disk derived cache, and `core/image-response.ts` builds response headers and byte streams. When multiple requests share the same derived computation, a single client disconnect does not abort processing while other callers are still waiting.

## Module Responsibilities

| Location          | Responsibility                                                                                                              | Modification Boundary                                                                             |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `src/http`        | HTTP routes, auth, request parsing, hotlink protection, and response mapping                                                | Delegate business state changes to `src/core`                                                     |
| `src/core`        | Upload, access, replacement, import, source cleanup, organization, config, auth, and background task orchestration          | Read/write data through async persistence ports; keep external I/O outside database transactions  |
| `src/persistence` | Persistence port (`port.ts`), shared Kysely queries, and SQLite / PostgreSQL adapters                                       | Core layer must not depend on SQL dialects                                                        |
| `src/plugins`     | Plugin package discovery (`packages.ts`), config validation/migration, and runtime instance lease management (`manager.ts`) | Hold an instance lease during plugin calls; built-in and external plugins share the same protocol |
| `src/themes`      | Theme package installation, manifest and config validation, active state, and preview management (`manager.ts`)             | Theme state and config persist to `site-settings.json`                                            |
| `src/builtins`    | Built-in path, storage, and image processor plugins                                                                         | Use only public capabilities from `@picloom/plugin-sdk`                                           |
| `themes/default`  | Built-in default public home and login theme                                                                                | Follow the browser-side `@picloom/theme-sdk` contract                                             |
| `src/infra`       | Safe file paths, temp space, package staging, site settings store, encryption, and backups                                  | External files and remote objects do not roll back with database transactions                     |
| `shared`          | Shared API types, localization, organization, runtime settings, and default theme manifest                                  | Browser-compatible only; no database or server modules                                            |
| `web`             | Vue 3 admin console and public theme mount host                                                                             | Read/write state exclusively via HTTP API                                                         |

## Finding Code by Task

| Task                                                                     | Entry Files (omit `src/` prefix for backend)                                                         |
| ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| Upload limits, chunked sessions, and cancellation                        | `core/uploads.ts`, `core/files.ts`                                                                   |
| Image replacement, existing-object import, and source batch cleanup      | `core/file-replacement.ts`, `core/import.ts`, `core/source-cleanups.ts`                              |
| Image access, derived transforms, and caching                            | `core/files.ts`, `core/derived-images.ts`, `core/cache.ts`, `core/image-response.ts`                 |
| Background task scheduling, retries, and replica cleanup                 | `core/tasks.ts`, `core/files.ts`, `persistence/repositories.ts`                                      |
| Tags and collections                                                     | `core/organization.ts`, `http/organization.ts`                                                       |
| Upload profiles, storage groups, and pipelines                           | `core/configuration.ts`, `core/request-params.ts`, `http/configuration.ts`                           |
| Plugin/theme package installation, instances, and frontend theme context | `plugins/packages.ts`, `plugins/manager.ts`, `themes/manager.ts`, `web/src/themes/context.ts`        |
| Site runtime settings and defaults                                       | `shared/runtime-settings.ts`, `src/config.ts`, `core/delivery-settings.ts`, `infra/site-settings.ts` |
| In-app backup, restore, and shutdown coordination                        | `src/runtime.ts`, `infra/backup.ts`                                                                  |

See [Data Access & Initialization](./persistence.md) for database transactions and dual-database support, and [File, Replica & Task State Machines](./states.md) for state transitions.

## Package Configuration & Localization

ZIP extraction checks and two-phase staging confirmation for both plugins and themes share `src/infra/package-staging.ts` via `src/plugins/packages.ts` and `src/themes/manager.ts`. Plugin runtime instance lifecycles, config validation, and version migrations are managed by `src/plugins/manager.ts`.

Package ID/version rules, relative asset path constraints, schema validation, and localized string resolution are provided by `@picloom/package-rules` for both the host and build tools; plugin and theme development contracts are exported by `@picloom/plugin-sdk` and `@picloom/theme-sdk`, respectively. See [Config Schema & Localization](./schema.md) for form keywords and localization fallback rules.
