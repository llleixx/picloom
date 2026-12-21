# Local Development

Local development runs the Bun backend and Vue frontend directly. SQLite is used by default so no database container is needed; runtime data is stored under `data/` at the repository root.

## Prerequisites

Install **Git** and **Bun (1.5.0+)** (**Node.js** is only needed when running Playwright browser end-to-end tests via `bun run test:web`).

```sh
git clone https://github.com/llleixx/picloom.git
cd picloom
bun install --frozen-lockfile
cp .env.example .env
```

The main repository depends on published `@picloom/*` npm packages by default. See [Extension Tooling Maintenance](./tooling-maintenance.md) when developing against local `picloom-tooling` source.

Local source development reads `.env` at the repository root (Docker deployments use `docker/.env.example`). Generate a 64-character hex key for the required `ENCRYPTION_KEY`:

```sh
bun -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

`INITIAL_OWNER_USERNAME` (defaults to `admin` if left blank) and `INITIAL_OWNER_PASSWORD` (at least 6 characters; if left blank, a random password is generated and printed to the terminal on first startup) only create the initial Owner when starting against an empty database and never modify existing accounts. See [Settings & Environment Variables](../reference/settings.md#deployment-parameters) for parameter rules.

## First Startup

With the service stopped, initialize the development configuration, build the frontend, and start the backend:

```sh
bun run init-dev
bun run build:web
bun run dev
```

Open `http://127.0.0.1:7425` and sign in with the initial Owner account to test uploads.

`init-dev` writes a development preset only when the database has no upload profiles yet (built-in random path, `DATA_DIR/originals` local storage, a `Local` storage group, a `Default` upload profile with prefix `/i/`, and an image transform step exposing `w`, `h`, `fit`, `q`, and `format` parameters in the global `Access pipeline`). If upload profiles already exist or the server has already been started, `init-dev` skips without creating an admin account.

## Frontend Development

`bun run dev` watches backend source files and serves `dist/web` directly. For frontend hot reload, keep the backend running and start the Vite dev server in another terminal:

```sh
bun run dev:web
```

Open `http://127.0.0.1:5173`. API and image requests proxy to `http://127.0.0.1:7425` by default (override with `BACKEND_URL=http://127.0.0.1:3001 bun run dev:web` when using a custom backend port). When accessing the backend port directly, rerun `bun run build:web` after frontend changes.

## Verification

Locate the entry point from [Architecture & Codebase](./architecture.md) and run the checks matching your changes:

| Scope                           | Verification Command                                                                                               |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Types, linting, and formatting  | `bun run typecheck`, `bun run lint`, `bun run fmt:check`                                                           |
| Backend business logic          | `bun run test` (runs the suite in parallel, or run a single file such as `bun test tests/task-scheduling.test.ts`) |
| Data access or initial schema   | Verify both SQLite and PostgreSQL per [Required Verification](./persistence.md#required-verification)              |
| Frontend UI and interactions    | `bun run build:web`, `bun run test:web`                                                                            |
| Production image and executable | `bun run test:docker` checks SQLite and PostgreSQL deployments with Docker Compose                                 |
| Built-in plugin examples        | `bun run build:examples && bun test tests/examples.test.ts`                                                        |
| Documentation site              | Build and preview per [Documentation Maintenance](./docs.md)                                                       |

`fixture()` in `tests/helpers.ts` starts a full test instance inside an isolated temporary directory and can be reused directly in unit tests.
