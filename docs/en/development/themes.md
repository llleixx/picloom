# Theme Development Guide

A theme is a browser-side ESM module that the host mounts into the home (`/`) or login (`/login`) container and supplies with all state and actions via `ThemeContext`. Themes never call HTTP APIs directly or manage chunked uploads, CSRF tokens, or permissions.

## 1. Declaring a Theme (`defineTheme`)

All theme metadata is declared via `defineTheme({...})` in `src/index.ts`, from which `@picloom/theme-tools` extracts `theme.json` at the package root during build:

| Field           | Required | Description                                                                                                                                                                                                              |
| --------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `id`            | Yes      | Stable identifier; starts with a lowercase letter, may contain lowercase letters, digits, `.`, `_`, `-`, max 100 chars; external themes cannot start with `builtin.`, and `picloom.` is reserved for official extensions |
| `version`       | Yes      | Standard SemVer string (e.g. `1.0.0`), max 64 chars                                                                                                                                                                      |
| `apiVersion`    | No       | Host protocol version, defaults to `1`                                                                                                                                                                                   |
| `author`        | No       | Author name, max 200 chars                                                                                                                                                                                               |
| `defaultLocale` | Yes      | Default fallback locale for theme copy and localized config fields (canonical BCP 47, e.g. `en-US`)                                                                                                                      |
| `messages`      | Yes      | UI and form localization dictionary; `defaultLocale` must include `"package.name"` and may include `"package.description"`                                                                                               |
| `pages`         | No       | Array `["home"]` or object `{ home: { styles?: ["assets/home.css"] }, login: {} }`; defaults to supporting both `home` and `login` (place per-page stylesheets under `public/assets/` and omit `public/` here)           |
| `styles`        | No       | Shared stylesheet paths; CSS imported by `src/index.ts` is bundled into `style.css` and added automatically                                                                                                              |
| `preview`       | No       | Relative path to a preview image shown on theme cards in the dashboard (e.g. `"assets/preview.webp"`, placed under `public/assets/`; PNG / JPEG / WebP supported)                                                        |
| `configSchema`  | No       | Dashboard configuration form schema; omitting means no settings (config is `{}`)                                                                                                                                         |
| `mount`         | Yes      | Mount entry `(container: HTMLElement, ctx: ThemeContext) => ({ dispose() }) \| Promise<{ dispose() }>`                                                                                                                   |

> Theme ZIP packages are capped at 20 MiB (50 MiB uncompressed, max 512 files). Frameworks and dependencies are bundled into the entry point, and static package assets are served publicly at `/assets/themes/:id/:version/...`—never include sensitive files.

## 2. Mounting and Reactive State (Vue / Vanilla JS)

### Recommended for Vue 3: `useTheme`

Import `useTheme(context)` from `@picloom/theme-sdk/vue`. It returns `{ ctx, config, state, t, localized, formatLink }`, where `state` is a `ShallowRef<Snapshot>`, `t`, `localized`, and `formatLink` track locale and copy format reactively, and the subscription is cleaned up automatically on unmount:

```vue
<script setup lang="ts">
import { computed } from "vue";
import { useTheme } from "@picloom/theme-sdk/vue";
import type { AppThemeContext } from "./index";

const props = defineProps<{ context: AppThemeContext }>();
const { state, config, t, localized, formatLink } = useTheme(props.context);

const title = computed(
  () => localized(config.heading) || state.value.site.name,
);
</script>

<template>
  <div :class="{ dark: state.dark }">
    <main v-if="state.page === 'home'">{{ title }}</main>
    <main v-else>{{ t("login.heading") }}</main>
  </div>
</template>
```

### Vanilla JS or Other Frameworks

Subscribe directly with `ctx.subscribe(listener)` (invoked synchronously once upon registration) and clean up listeners and DOM nodes in `dispose()`:

```ts
mount(container, ctx) {
  const stop = ctx.subscribe((state) => {
    container.textContent = state.site.name;
  });
  return {
    dispose() {
      stop();
      container.replaceChildren();
    },
  };
}
```

## 3. `Snapshot` Field Reference

`state.value` (i.e. `ctx.getSnapshot()`) contains all live state needed to render the home and login pages:

| Field                      | Type                                                                       | Description                                                                                                                                                                                                                                                                                                        |
| -------------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `page`                     | `"home" \| "login"`                                                        | Page currently being rendered; single-component themes switch views using this field                                                                                                                                                                                                                               |
| `site`                     | `{ name, description, logoUrl, faviconUrl }`                               | Site branding fields (all `string`, `""` when unset)                                                                                                                                                                                                                                                               |
| `user`                     | `{ name: string } \| null`                                                 | Currently signed-in user, or `null` for guests                                                                                                                                                                                                                                                                     |
| `locale` / `defaultLocale` | `string`                                                                   | Active locale tag and site default locale tag                                                                                                                                                                                                                                                                      |
| `locales`                  | `readonly string[]`                                                        | Locale tags available for switching (e.g. `["en-US", "zh-CN"]`)                                                                                                                                                                                                                                                    |
| `languages`                | `readonly { tag: string; name: string; direction: string }[]`              | Metadata for language selectors (localized `name` and text `direction`)                                                                                                                                                                                                                                            |
| `mode` / `dark`            | `"light" \| "dark" \| "auto"` / `boolean`                                  | `mode` is the user's selected preference; `dark` is the resolved boolean factoring in OS preference—use `state.dark` for styling                                                                                                                                                                                   |
| `loading` / `error`        | `boolean` / `string`                                                       | Initial bootstrap loading flag and localized global load error (`""` when none)                                                                                                                                                                                                                                    |
| `profiles`                 | `readonly Profile[]`                                                       | Upload profiles: `{ id, name, enabled, available, maxUploadBytes: number, allowedMimeTypes: string[], reason: string \| null }` (`reason` is the localized unavailability message)                                                                                                                                 |
| `selectedProfileId`        | `string`                                                                   | Currently selected Upload Profile ID, or `""` if none are available                                                                                                                                                                                                                                                |
| `uploads`                  | `readonly Upload[]`                                                        | Upload queue items: `{ id, name, size: number, profileName, sourceUrl?, status, progress, resumable?, error?, result?: { id: string; url: string } }` (`size` is `0` for remote URL uploads; `status` is `"queued" \| "uploading" \| "processing" \| "success" \| "failed" \| "cancelled"`; `progress` is `0–100`) |
| `organization`             | `{ tagIds: readonly string[]; collectionIds: readonly string[] }`          | Tags and collections selected for the next queued uploads (always empty arrays for guests)                                                                                                                                                                                                                         |
| `login`                    | `{ busy: boolean; error: string; expired: boolean; unavailable: boolean }` | Login form state: localized `error` message and session `expired` flag                                                                                                                                                                                                                                             |
| `copy`                     | `{ format: string; auto: boolean; formats: readonly string[] }`            | Link copy preferences; `formats` is `["URL", "Markdown", "HTML", "BBCode"]`                                                                                                                                                                                                                                        |
| `notice`                   | `string`                                                                   | Ephemeral host toast message (cleared automatically after 4 seconds; `""` when empty)                                                                                                                                                                                                                              |

## 4. `ThemeContext` Methods and SDK Helpers

### Site, Locale, and Navigation

- `ctx.config`: Mounted theme configuration object (constant for the lifetime of a mount)
- `ctx.t(key, params?)`: Resolves a key from theme `messages` and interpolates `{name}` placeholders
- `ctx.localized(value)`: Resolves an `x-localized` config field using the locale fallback chain
- `ctx.asset(path: string): string`: Converts a package-relative path (such as `"assets/bg.webp"`) into a full accessible URL
- `ctx.setLocale(locale: string): void`: Switches to a locale in `state.locales` (in preview mode, updates in-memory state without writing `localStorage`)
- `ctx.setMode(mode: "light" | "dark" | "auto"): void`: Switches appearance mode
- `ctx.navigate(page: "home" | "login" | "app"): void`: Navigates between home, login, or the dashboard (`/app/images`)
- `ctx.refresh(): Promise<void>`: Refetches site settings, session, and upload profiles

### Upload Queue and Paste Helpers

- `ctx.selectProfile(id: string): void`: Selects an available Upload Profile
- `ctx.uploads.add(files: File[]): void`: Enqueues local files (convert `<input type="file">` `FileList` with `Array.from(files)`)
- `ctx.uploads.addUrls(urls: string[]): void`: Enqueues remote `http(s)://` image URLs
- `ctx.uploads.cancel(id): Promise<void>` / `resume(id): void` / `dismiss(id): Promise<void>`: Cancels, resumes (when `resumable === true`), or dismisses a queue item
- Reaching `progress === 100` may transition into `status === "processing"` (server-side processing and persistence); treat an item as complete only when `status === "success"` and `result.url` is set.

`@picloom/theme-sdk` exports three browser helpers for drag/drop, paste handling, and file size formatting:

```ts
// Returns true for input / textarea / select / contentEditable so normal typing and pasting aren't hijacked
isEditableElement(target: EventTarget | null): boolean;

// Extracts image files or HTTP(S) URLs from paste e.clipboardData (prefers files when present)
extractClipboardUploads(data: DataTransfer | null | undefined): { files: File[]; urls: string[] };

// Formats byte counts into compact human-readable text (e.g. "840 B", "1.5 MB")
formatBytes(bytes: number): string;
```

### Login and Link Copying

- `ctx.login(username: string, password: string): Promise<void>`: Submits credentials. **On success, the host refreshes the session and redirects to the return target** (`?return=...` or the dashboard), so the theme should not call `ctx.navigate` manually. Failures never reject; errors are written to `state.login.error`.
- `ctx.logout(): Promise<void>`: Signs out the current session in place, clears `state.user` and `state.organization`, and refreshes available upload profiles. Failures never reject; network or server errors are written to `state.notice`.
- `ctx.links.format(url: string): string`: Formats a URL using `state.copy.format` (in Vue, use `formatLink(url)` from `useTheme`)
- `ctx.links.copy(url: string): Promise<void>` / `ctx.links.copyAll(): Promise<void>`: Copies one or all succeeded links to the clipboard in the active format. **Both success and clipboard errors are written to `state.notice` by the host (never rejects)**—render `state.notice` rather than showing duplicate notifications.
- `ctx.links.setPreferences(format: string, auto: boolean): void`: Sets the link format (case-sensitive: `"URL" | "Markdown" | "HTML" | "BBCode"`, or iterate `state.copy.formats`) and auto-copy-on-upload toggle

### Upload Organization (Authenticated Users Only)

- `ctx.organization.list(kind: "tags" | "collections", query?: { q?: string; limit?: number; offset?: number }): Promise<{ items: { id: string; name: string }[]; total: number }>`: Searches and paginates the signed-in user's tags or collections (`limit` defaults to `50`, range `1–100`); rejects with a localized `Error.message` on failure
- `ctx.organization.create(kind: "tags" | "collections", name: string): Promise<{ id: string; name: string }>`: Creates a tag or collection; rejects with a localized `Error.message` on duplicate or validation errors (does not write `state.notice`)
- `ctx.organization.select(selection: { tagIds: readonly string[]; collectionIds: readonly string[] }): void`: Updates `state.organization`; each file snapshots the active selection at the moment it is queued (hide organization controls when `state.user === null`)

## 5. Config Forms and Localized Text

Add `"x-localized": true` to string fields in `configSchema` so administrators can enter per-locale values via the **Edit translations** dialog in the dashboard:

```ts
configSchema: {
  type: "object",
  properties: {
    heading: {
      type: "string",
      "x-localized": true,
      minLength: 1,
      default: { "en-US": "Welcome", "zh-CN": "欢迎" },
      "x-ui": { labelKey: "heading.label" },
    },
  },
},
```

- **Stored shape**: Saved as a `{ [bcp47Locale]: string }` map; length, regex, `enum`, and combinator constraints apply to every locale entry. Theme strings without `maxLength` default to a 10,000-character limit.
- **Fallback chain**: `localized(val)` / `ctx.localized(val)` resolves in order: **active locale → base language (e.g. `zh`) → theme `defaultLocale` → first non-empty entry → `""`**.
- **Validation and activation**: Saving, previewing, and applying run the same full validation. Clicking **Apply to site** snapshots the current configuration so subsequent edits do not affect the live site until applied again.
- **Locale decoupling**: Visitor-selectable languages are controlled by site settings rather than the theme package; themes do not declare `supportedLocales`.
- **Security boundary**: Theme configuration is public data and does not support `x-sensitive` or `x-immutable`. `x-ui.widget: "password"` only masks UI input and must never be used for secrets.

See [Config Schema & Localization](./schema.md) for full schema rules, and the official [Horizon theme](https://github.com/llleixx/picloom-extensions/blob/main/themes/horizon/README.md) (`picloom.horizon`) for a complete real-world example.
