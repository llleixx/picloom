# Install & Use Themes

Themes replace the public homepage and login page, while the admin workspace keeps the default interface. Configure the site name, short description, logo URL, favicon URL, and enabled homepage languages in **Administration → Settings** under **Website**.

## Install and Configure

1. Sign in as `Owner` and go to **Configuration → Themes**. Switch to **Marketplace** to install an official theme (such as [Horizon](https://github.com/llleixx/picloom-extensions/blob/main/themes/horizon/README.md), [Studio](https://github.com/llleixx/picloom-extensions/blob/main/themes/studio/README.md), or [Terminal](https://github.com/llleixx/picloom-extensions/blob/main/themes/terminal/README.md)) or a community theme directly, or click **Upload package** in the top-right corner to upload a local ZIP; review the package details (verify the source repository for community themes) and trust confirmation, then click **Install**.
2. If the theme has settings, click **Configure** on the theme card to open the side drawer, edit the theme fields, and click **Save configuration**.
3. Preview the saved configuration with **Preview home** or **Preview login**. For themes without settings, use the menu at the bottom of the card. Only pages provided by the theme have preview actions.
4. Click **Enable** on the card or save **Enable theme** in the drawer. The card shows a public link for each supported page, `/?theme=<id>@<version>` for home and `/login?theme=<id>@<version>` for login. **Set as default** also enables the theme.

Each theme version stores its configuration independently; installing a new version starts from defaults without copying the old version's settings. Any page not provided by a theme falls back to the built-in default page.

## Languages and Field Editing

For multilingual fields, switch the active editing language using the **Language** selector in the configuration drawer, or click **Edit translations** next to a field to enter text per language, then click **Save configuration** or **Save and set as default**. Adding, removing, or reordering list items applies across all languages.

On the public pages, text falls back in order: active UI language → base language → theme default language → first non-empty translation.

## Restore Default Pages {#restore-default-pages}

If a custom theme fails to load or blocks navigation, visit `/?theme=default` or `/login?theme=default` to sign in using the built-in pages. Then go to **Configuration → Themes** and click **Set as default** on **Default theme** to switch the whole site back.

Disabled external theme versions can be removed via **… → Uninstall** on their cards (which also deletes their saved configuration). For theme file backups, see [Data, Backups & Upgrades](../operations/data.md).
