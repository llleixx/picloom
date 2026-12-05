# Install & Use Themes

Themes replace the public homepage and login page, while the admin workspace keeps the default interface. Configure the site name, short description, logo URL, favicon URL, and enabled homepage languages in **Administration → Settings** under **Website**.

## Install and Configure

1. Prepare a theme ZIP package (such as [Horizon](https://github.com/llleixx/picloom-extensions/blob/main/themes/horizon/README.md)), sign in as `Owner`, go to **Configuration → Themes**, click **Upload theme package** in the top-right corner, review the package details and trust confirmation, and click **Install**.
2. Click **Configure** on the theme card, edit the theme fields, and click **Save draft** (saving a draft does not change the live site).
3. Click **Preview home** or **Preview login** to check the saved draft.
4. Click **Apply to site** to publish that theme version together with its current configuration.

Each theme version stores its configuration independently; installing a new version starts from defaults without copying the old version's settings. Any page not provided by a theme falls back to the built-in default page.

## Languages and Field Editing

For multilingual fields, switch the active editing language using the **Language** selector at the top of the configuration panel, or click **Edit translations** next to a field to enter text per language, then click **Save draft** or **Apply to site**. Adding, removing, or reordering list items applies across all languages.

On the public pages, text falls back in order: active UI language → base language → theme default language → first non-empty translation.

## Restore Default Pages {#restore-default-pages}

If a custom theme fails to load or blocks navigation, visit `/?theme=default` or `/login?theme=default` to sign in using the built-in pages. Then go to **Configuration → Themes**, click **Configure** on **Default theme**, and click **Apply to site** to switch the whole site back.

Inactive external theme versions can be removed via **… → Uninstall** on their cards (which also deletes their drafts). For theme file backups, see [Data, Backups & Upgrades](../operations/data.md).
