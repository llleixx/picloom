# Install & Use Plugins

Built-in plugins require no installation. External plugins must be installed as ZIP packages by an `Owner` before they can be selected under **Configuration → Storage Sources**, **Upload Profiles**, or **Pipelines**. See [Official Plugins](../reference/plugins.md) for available plugins and configuration fields.

## Install a Plugin

1. Prepare the plugin's release ZIP package (up to 200 MB, bundling all runtime dependencies).
2. Sign in as `Owner`, go to **Configuration → Plugins**, and click **Upload package** in the top-right corner to choose the ZIP file.
3. Review the package details, check the trust confirmation, and click **Install**. Once loaded, create instances or add pipeline steps on the corresponding configuration page.

Multiple versions of the same plugin can coexist; installing a duplicate with the same plugin ID and version is disallowed.

## Upgrade and Uninstall

Installing a new version does not automatically switch existing configurations. Upgrade using either method:

- **Bulk upgrade**: In **Configuration → Plugins**, click **Upgrade** in the top-right corner, select the storage sources, upload profile paths, or pipeline steps to upgrade, choose the **Target version**, review migrated fields (if a pipeline step reports removed request parameters in the new version, uncheck them), and click **Save upgrade**.
- **Per-configuration upgrade**: Edit an individual storage source, upload profile, or pipeline step, switch its plugin version, click **Preview upgrade** to verify fields, and save.

When a storage source is upgraded to a new version, existing replicas are taken over directly without deleting historical files. Once an older version has zero configuration references, open **… → Uninstall** on its card in **Configuration → Plugins** to remove it (built-in plugins update with the app and cannot be uninstalled).
