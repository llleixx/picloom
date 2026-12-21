# Publishing to the Marketplace

Third-party plugins and themes maintain their source code and publish releases in their own public GitHub repositories. After a one-time registration pull request to `community.json` in [`llleixx/picloom-extensions`](https://github.com/llleixx/picloom-extensions), your extension appears in the Plugin or Theme Marketplace in the Picloom dashboard, and subsequent releases sync automatically.

## 1. Prepare the Package

Before publishing, verify that `definePlugin({...})` or `defineTheme({...})` meets the Marketplace requirements:

- **`id` naming**: Globally unique; cannot start with the reserved `builtin.` or `picloom.` prefixes (`picloom.` is reserved for official extensions). Use `<author-or-org>.<name>`, such as `alice.s3-archive`.
- **Marketplace metadata**: Marketplace cards read `messages[*]["package.name"]` (required in `defaultLocale`) and optional `"package.description"` across locales, along with `author`, plugin `kind` / stages, or theme `pages`. Include a `README.md` at the repository root—Marketplace cards link directly to your repository so administrators can inspect the source code and setup instructions before trusting community packages.
- **Theme preview image (optional)**: When a theme declares `preview` (for example `"assets/preview.webp"`, supporting PNG / JPEG / WebP up to 5 MiB and 40M pixels inside the archive), the Marketplace indexer automatically generates a `960×540` WebP cover image for the card.

Validate and build the package locally:

```sh
bun run typecheck
bun run check
bun run build
```

Confirm that `dist/<id>-<version>.zip` is produced. The Marketplace enforces the same archive limits as host installation: plugin ZIPs up to 200 MiB (400 MiB unpacked), theme ZIPs up to 20 MiB (50 MiB unpacked), and at most 512 entries per archive.

## 2. Publish a GitHub Release

1. Push your source code to a public GitHub repository (`owner/name`).
2. Create a formal GitHub Release in that repository (do not save it as a **Draft** or mark **Set as a pre-release**—the Marketplace only indexes the latest formal release returned by `releases/latest`).
3. Upload `dist/<id>-<version>.zip` as a Release asset and publish the release.

> If a Release includes multiple `.zip` assets, the extension archive must be named `<id>-<version>.zip`, with `<version>` matching `version` in the embedded manifest.

## 3. Register in `community.json`

Open a pull request against [`llleixx/picloom-extensions`](https://github.com/llleixx/picloom-extensions) adding an entry to the root `community.json` array (only these three fields are allowed):

```json
{
  "id": "author.my-extension",
  "type": "plugin",
  "repo": "author/my-extension"
}
```

| Field  | Description                                                                                            |
| ------ | ------------------------------------------------------------------------------------------------------ |
| `id`   | Exact extension `id` matching `plugin.json` or `theme.json` inside the archive                         |
| `type` | `"plugin"` or `"theme"`, matching the package type                                                     |
| `repo` | Public GitHub `owner/name` repository hosting the source and Releases (no URL prefix or `.git` suffix) |

CI validates the schema, ID uniqueness, and reserved prefixes on the pull request. Publish your initial GitHub Release before or alongside the pull request so the extension is indexed immediately once merged.

## 4. Automatic Sync and Future Releases

- **Scheduled sync**: Merging the registration PR triggers an immediate sync, and the registry workflow polls registered repositories hourly for new formal GitHub Releases. You **do not** need to open another PR to `picloom-extensions` for future versions.
- **Locked version checksums**: Once a `version` is indexed, its ZIP `sha256` checksum is locked—re-uploading a modified asset to an existing version will not overwrite the indexed digest (and installs will fail checksum verification). Bump the SemVer `version`, rebuild `<id>-<version>.zip`, and publish a new formal GitHub Release for every change.
- **Fallback on invalid releases**: If a new Release is missing a valid ZIP, fails manifest checks, or exceeds archive limits, the indexer skips it and retains the last valid indexed version.
