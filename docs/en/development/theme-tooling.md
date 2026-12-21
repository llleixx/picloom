# Theme Development Quick Start

Picloom themes replace the public **home page** and **login page** (the admin dashboard always uses the built-in interface). After creating a project from the standalone template, you can preview locally with hot reload and upload a ZIP package in the dashboard.

## Prerequisites

- **Bun 1.5.0+**
- **A Picloom test instance** with an Owner account for final installation testing.

## 1. Create a Project and Start Preview

```sh
bun create @picloom/theme@0.2.2 ./my-theme
cd my-theme
bun install
bun run dev
```

Open `http://127.0.0.1:5173/` (if the port is busy, run `bun run dev --port 5174`). Use the simulation panel in the bottom-right corner to switch between the home/login pages, locales, light/dark mode, login state, and upload scenarios (loading, uploading, success, failure, etc.). **All uploads and logins are simulated locally without a real backend.**

The generated project layout is minimal and requires no manual `theme.json` or `vite.config.ts`:

```text
my-theme/
├── src/index.ts        # defineTheme({...}): manifest, config schema, and mount entry
├── src/Page.vue        # Home and login page component
├── src/style.css       # Theme styles
├── public/assets/      # Static images and assets, referenced via ctx.asset()
├── dev/config.json     # Local test config generated automatically on first dev launch
└── package.json        # dev / preview / build / check scripts
```

> If you need custom Vite path aliases or component bundling plugins, add a `vite.config.ts` at the project root; `@picloom/theme-tools` merges it automatically with the default configuration (`src/index.ts` runs in Bun with path alias support during manifest extraction, while custom Vite plugins apply to component and style bundling).

## 2. Update Theme Metadata and Config

Open `src/index.ts` and update `id`, `version`, and the display name in `defineTheme({...})`:

```ts
import { createApp } from "vue";
import { defineTheme, type ThemeContextOf } from "@picloom/theme-sdk";
import Page from "./Page.vue";
import "./style.css";

const theme = defineTheme({
  id: "example.my-theme",
  version: "0.1.0",
  defaultLocale: "en-US",
  messages: {
    "en-US": {
      "package.name": "My theme",
      "heading.label": "Hero heading",
      "login.heading": "Sign in",
    },
    "zh-CN": {
      "package.name": "我的主题",
      "heading.label": "首页标题",
      "login.heading": "登录",
    },
  },
  configSchema: {
    type: "object",
    properties: {
      heading: {
        type: "string",
        "x-localized": true,
        "x-ui": { labelKey: "heading.label" },
        default: { "en-US": "Welcome", "zh-CN": "欢迎" },
      },
    },
  },
  mount(container, context) {
    const app = createApp(Page, { context });
    app.mount(container);
    return { dispose: () => app.unmount() };
  },
});

export type AppThemeContext = ThemeContextOf<typeof theme>;
export default theme;
```

- In Vue components, use `defineProps<{ context: AppThemeContext }>()` with `const { state, config, t, localized } = useTheme(props.context)` (from `@picloom/theme-sdk/vue`) to retain full type inference for `config` and `t()`. Read localized config fields with `localized(config.heading)` so text updates reactively when the locale changes.
- `src/index.ts` is executed in Bun during development and manifest extraction—keep any browser-only setup that touches `document` or `window` inside `mount()`.
- Place static images in `public/assets/bg.webp` and resolve their URL in components with `ctx.asset("assets/bg.webp")`. In extra CSS files under `public/assets/`, reference sibling images with relative paths like `url("./bg.webp")` rather than root-absolute `/assets/...` paths so deployments under subpaths do not 404.
- Editing `dev/config.json` re-validates and reloads the preview immediately. When adding new config fields after `dev/config.json` already exists, update it with valid test values matching your schema.

## 3. Build, Verify, and Install

```sh
bun run typecheck
bun run check      # Runs offline validation in a temporary directory without altering build output
bun run build      # Outputs dist/<id>-<version>.zip
bun run preview    # Previews the built package artifact locally
```

Install in Picloom:

1. Log in as Owner, open **Themes** under **Configuration**, upload the ZIP, and click **Install**.
2. Click **Configure**, fill out the form and save, inspect **Preview home** / **Preview login**, and click **Apply to site**.
3. Open the public home page and upload a real image, then test the login flow on the login page.

Bump `version` in `defineTheme` for future releases (installing the same ID and version twice is not allowed). See [Theme Development Guide](./themes.md) for the full API reference and [Publishing to the Marketplace](./marketplace.md) to list your theme publicly.
