# Documentation Maintenance

The documentation site is built with VitePress. Its dependencies are installed separately under `docs/` and are not included in the application runtime image.

## Directory Layout

| Location                                         | Contents                                                                                            |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| `docs/en/`                                       | English documentation (rewritten to root `/` via `rewrites`)                                        |
| `docs/zh/`                                       | Chinese documentation (served under `/zh/`, mirroring `docs/en/`)                                   |
| `docs/<locale>/guide/`                           | User concepts and operational guides                                                                |
| `docs/<locale>/operations/`                      | Deployment, backups, and maintenance                                                                |
| `docs/<locale>/development/`                     | Plugin development, theme development, and core development                                         |
| `docs/<locale>/reference/`                       | Settings, environment variables, HTTP API, official plugins, and glossary                           |
| `docs/.vitepress/en.ts`, `docs/.vitepress/zh.ts` | English and Chinese top navigation, sidebars, and UI labels                                         |
| `docs/.vitepress/config.mts`                     | Site base path, `rewrites`, locales, local search, and Mermaid configuration                        |
| `docs/.vitepress/theme/`                         | Custom styles and theme extensions                                                                  |
| `docs/public/`                                   | Static assets such as site icons (`picloom.svg` stays in sync with `web/public/assets/picloom.svg`) |
| `docs/package.json`, `docs/bun.lock`             | Isolated documentation dependencies and lockfile                                                    |
| `.github/workflows/docs.yml`                     | GitHub Pages build and deploy workflow                                                              |

`docs/dev/` is a locally ignored directory for internal design drafts and is excluded from the documentation build.

## Local Editing & Preview

Install documentation dependencies once and start the local dev server with hot reload:

```sh
bun install --cwd docs --frozen-lockfile
bun run docs:dev
```

When adding, removing, or renaming pages or headings, update both `docs/en/` and `docs/zh/`, the sidebars in `docs/.vitepress/en.ts` and `docs/.vitepress/zh.ts`, and any affected relative links or anchors. Before committing, verify a full production build using the live base path (VitePress automatically checks for dead links):

```sh
DOCS_BASE=/picloom/ bun run docs:build
DOCS_BASE=/picloom/ bun run docs:preview
```

## Examples & Diagrams

Plugin development pages can embed runnable source code from `examples/` using VitePress snippet syntax (such as `<<< ../../../examples/path/src/index.ts`). After updating `examples/`, run `bun run build:examples && bun test tests/examples.test.ts` to verify packaging and host installation. Architecture and state diagrams are written directly in `mermaid` code blocks.

## Publishing to GitHub Pages

`.github/workflows/docs.yml` runs automatically on changes to `docs/**`, `examples/**`, `src/builtins/**`, or the workflow file itself: pull requests run build checks only, while pushes to `main` or manual `workflow_dispatch` runs build and deploy to GitHub Pages.

The site base path defaults to `/<repo-name>/` (`/picloom/`). When deploying to a custom root domain or a `<user>.github.io` repository, set `DOCS_BASE=/` in repository Actions variables to override it.

## Multilingual Structure

English source files live under `docs/en/` and are mapped to the root URL `/` via `rewrites: { "en/:rest*": ":rest*" }`. Chinese source files live under `docs/zh/` and are served at `/zh/`. Because both locales sit at the same directory depth (`docs/<locale>/...`), `<!--@include: ...-->` and `<<<` snippet relative paths are identical across languages.

To add another language:

1. Create mirrored pages under `docs/<locale>/` matching `docs/en/`.
2. Add a locale config file (referencing `docs/.vitepress/zh.ts`) with `/<locale>/` prefixed navigation and sidebars.
3. Register the locale in `locales` inside `docs/.vitepress/config.mts` and add local search UI translations.
