# Install & Use Themes

Themes can replace the public homepage, the login page, or both. The admin workspace is unaffected. Configure the site name, short description, logo URL, favicon URL, and enabled homepage languages in **Administration → Settings** under **Website**.

Owner can delegate this workflow to a tool with the **Themes** permission. See [installing packages with an API token](../reference/http-api.md#packages).

## Install and Configure

Sign in as Owner and open **Configuration → Themes**. The marketplace lists community themes and official themes such as [Horizon](https://github.com/llleixx/picloom-extensions/blob/main/themes/horizon/README.md), [Studio](https://github.com/llleixx/picloom-extensions/blob/main/themes/studio/README.md), and [Terminal](https://github.com/llleixx/picloom-extensions/blob/main/themes/terminal/README.md).

1. Choose a theme in **Marketplace** or click **Upload package** to select a local ZIP. Check the source and click **Install** only if you trust it.
2. If the theme has settings, open **Configure** and click **Save configuration** before previewing your changes. For themes without settings, preview from the card’s **…** menu.
3. Click **Enable** to activate public links, or choose **… → Set as default** to enable the theme and apply it site-wide.

The card shows links for supported pages only. Use `/?theme=<id>@<version>` for home and `/login?theme=<id>@<version>` for login. Missing pages use the built-in theme.

Each version stores its own settings. New versions start with their defaults.

## Languages and Field Editing

Use **Language** to switch languages or **Edit translations** to edit several translations at once. Click **Save configuration** or **Save and set as default**. Adding, removing, or reordering list items affects all languages.

Public pages try the current language, then its base language, then the theme’s default language. If none has a translation, they show the first non-empty translation.

## Restore Default Pages {#restore-default-pages}

If a theme stops working, visit `/login?theme=default` to sign in or `/?theme=default` to open the built-in homepage. Under **Configuration → Themes**, choose **… → Set as default** on the **Default theme** card to restore both pages.

To remove a theme version and its settings, disable it and choose **… → Uninstall**. For backups, see [Data, Backups & Upgrades](../operations/data.md).
