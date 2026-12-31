# Install & Use Plugins

Built-in plugins require no installation. External plugins must be installed from the Marketplace or uploaded as ZIP packages by an `Owner` before they can be selected under **Configuration → Storage Sources**, **Upload Profiles**, or **Pipelines**. See [Official Plugins](../reference/plugins.md) for available plugins and configuration fields.

Owner can delegate this workflow to a tool with the **Plugins** permission. See [installing packages with an API token](../reference/http-api.md#packages).

## Install a Plugin

1. Sign in as `Owner` and go to **Configuration → Plugins**:
   - **From Marketplace**: Switch to the **Marketplace** tab, browse or search official and community plugins (community entries link to their source GitHub repositories), and click **Install** to download and verify the package.
   - **Manual ZIP upload**: Prepare a release ZIP package (up to 200 MB, bundling all runtime dependencies) and click **Upload package** in the top-right corner.
2. Review the package details (verify the source repository for community plugins), check the trust confirmation, and click **Install**. Once loaded, create instances or add pipeline steps on the corresponding configuration page.

Multiple versions of the same plugin can coexist; installing a duplicate with the same plugin ID and version is disallowed.

## Upgrade and Uninstall

Installing a new version does not automatically switch existing configurations. Upgrade using either method:

- **Bulk upgrade**: In **Configuration → Plugins**, click **Upgrade** in the top-right corner, select the storage sources, upload profile paths, or pipeline steps to upgrade, choose the **Target version**, review migrated fields (if a pipeline step reports removed request parameters in the new version, uncheck them), and click **Save upgrade**.
- **Per-configuration upgrade**: Edit an individual storage source, upload profile, or pipeline step, switch its plugin version, click **Preview upgrade** to verify fields, and save.

When a storage source is upgraded to a new version, existing replicas are taken over directly without deleting historical files. Once an older version has zero configuration references, open **… → Uninstall** on its card in **Configuration → Plugins** to remove it (built-in plugins update with the app and cannot be uninstalled).
