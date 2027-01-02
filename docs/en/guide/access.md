# Users, Guests & Tokens

Create and manage accounts under **Administration → Users**. Role permissions are as follows:

| Role   | Permissions                                                                                                                                                   |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Owner  | Full administrative access, including installing/uninstalling plugin and theme packages, managing `Admin` accounts, and running built-in backup and restore   |
| Admin  | Manages storage, upload profiles, pipelines, site settings, all site images, and `Member` accounts; cannot manage plugin/theme packages or run backup/restore |
| Member | Uploads within authorized profiles and quotas; manages own images, tags, collections, and API tokens                                                          |
| Guest  | Unauthenticated visitors; can upload only to profiles with **Allow guest uploads** enabled and within guest quotas                                            |

Signed-in users can change their password on the **Account** page at the bottom of the sidebar (this signs out existing sessions while keeping API tokens active). If you forget the `Owner` password, reset it using the [recovery command](../operations/troubleshooting.md#forgot-owner-password).

## API Tokens {#api-tokens}

1. In **Library → API Tokens**, choose **Create** and name the token after the app or task. The default lifetime is 90 days. Every preset supports **Never expires** and a custom date.
2. Pick a **Permission preset**. **Upload only** is the default. **Manage my files** selects all personal permissions, including **Process images**. **Manage the site** selects every site module and sensitive permission your role can grant. **Custom permissions** starts with an empty selection. You can also adjust any preset with the checkboxes.
3. Select **Create token** and copy the token. Picloom displays it once. **Copy details without token** copies the site URL, authorization header template, OpenAPI URL, permissions URL and [MCP endpoint](./integrations.md#mcp). Supply the token separately to your tool.

For a trusted agent that will manage the whole deployment, sign in as Owner and choose **Manage the site**. A tool that only changes the public theme needs just **Themes**. For ShareX and PicGo, use **Upload only** and follow [External Integrations](./integrations.md).

### Personal files

These permissions apply to your own library, even for Owners and Admins. Existing tokens keep their scopes.

| Scope                          | What the tool can do                                                                                                          |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| Upload `files:upload`          | View upload profiles, upload images and attach existing tags and collections during upload                                    |
| Read `files:read`              | List images, view details and thumbnails, and query tags, collections and exposed access parameters                           |
| Process images `files:process` | Run shared presets on your images. Select **Read** and the permissions for the [kind of processing](#processing-permissions). |
| Organize `files:organize`      | Create, edit and delete tags and collections, and change image associations in batches                                        |
| Delete `files:delete`          | Delete whole images. To replace an image, also select **Upload**.                                                             |

Under **Upload profiles**, select **Selected profiles** to restrict uploads and replacements. By default the tool can use all profiles available to the account, including future profiles. For a transformation, the image’s original upload profile must be in the selection. Profile selection leaves reading, organizing and deleting unchanged.

### Site permissions

Owner and Admin can grant one checkbox per module. Only Owner can grant **Plugins**, **Themes** and **Backups and restore**. Members only see personal permissions.

| Checkbox               | Scope                | What it allows                                                                                                                                                                                              |
| ---------------------- | -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Files and library      | `site:files`         | Upload and manage images across the site, including moderation, deletion, organization and replica management. Includes all upload profiles. Processing existing images also requires **Image processing**. |
| Image processing       | `site:processing`    | Run plugins and presets on site images. Selecting this also selects **Files and library**.                                                                                                                  |
| Storage and processing | `site:configuration` | Configure storage, upload profiles, defaults, paths, pipelines, and processing presets using installed plugins. Save, replace or clear secrets.                                                             |
| Plugins                | `site:plugins`       | Browse the marketplace, inspect, install, reload and remove plugin packages, and review usage. Plugins run with server privileges.                                                                          |
| Themes                 | `site:themes`        | Browse the marketplace, install, configure, preview, activate, disable and remove themes.                                                                                                                   |
| Users                  | `site:users`         | Create, edit, disable and delete accounts and reset passwords. Admins can manage Members only. Owners can also manage Admins.                                                                               |
| Site settings          | `site:settings`      | Edit site information, languages, guest uploads, image delivery, hotlink protection and proxy settings.                                                                                                     |
| Operations             | `site:operations`    | Read status and statistics, clear caches and retry failed tasks. Storage imports and cleanup also require **Storage and processing**.                                                                       |
| Backups and restore    | `site:backups`       | Create, upload, download, restore and delete backups. Archives contain credentials and the decryption key.                                                                                                  |
| View saved secrets     | `site:secrets`       | Reveal stored secrets and preview plugin configuration upgrades. Selecting this also selects **Storage and processing**.                                                                                    |

To install a storage plugin, configure it and test an upload, combine **Plugins**, **Storage and processing** and personal **Upload**. To use an installed plugin, skip **Plugins**. Add **Read** if the tool should inspect the uploaded image afterwards.

Picloom stores the selected scopes when issuing the token. New operations in a selected module are included. New modules require a new grant. The server checks the current role on every authenticated request. Disabling an account revokes its credentials. Use **Revoke** to stop an individual token immediately. Changing the account password leaves tokens active.

See [Discover the API](../reference/http-api.md#discovery) to check a token's permissions. [Restoring a backup](../operations/data.md) also restores token records to their snapshot state.

### Processing permissions {#processing-permissions}

For [existing images](./files.md#process-images), grant all scopes in the row for your task. A personal token can run only presets shared with members, even when an administrator issues it. Guests cannot start runs.

| Task                                                  | Required token scopes                                         |
| ----------------------------------------------------- | ------------------------------------------------------------- |
| Discover personal options and read your runs          | `files:read`, `files:process`                                 |
| Update tags or collections with a shared preset       | `files:read`, `files:process`, `files:organize`               |
| Preview and replace your images with a shared preset  | `files:read`, `files:process`, `files:upload`, `files:delete` |
| Run a plugin directly or use a preset across the site | `site:files`, `site:processing`                               |
| Create, copy, edit, or delete a preset                | `site:configuration`                                          |

The [options endpoint](../reference/http-api.md#processing-runs) lists only operations the token can run. With just `files:read` and `files:process`, the list is empty. Even with site permissions, **My processing tasks** only lists runs started by your account.

## Enable Guest Uploads

1. In **Configuration → Upload Profiles**, edit the target profile, enable **Allow guest uploads**, and save.
2. In **Administration → Settings**, set limits under **Guest Uploads**: leave **Maximum File Size (MiB)** blank to inherit the global limit; leave **Daily Upload Limit** blank for no additional limit, or set `0` to block guest uploads.

The daily upload limit is tracked per client IP and resets at `00:00 UTC`. When deploying behind a reverse proxy, configure **Trusted proxies** in the same section (see [Forward Real Client IPs](../operations/proxy.md#forward-real-client-ips)); otherwise all guests share the proxy's IP quota.

## Public Image Access

Public links for ready images are accessible without signing in. **Hotlink protection** in **Administration → Settings** only checks the request `Referer` header and is not private access control—see [Domains & Reverse Proxy](../operations/proxy.md).

When an image is blocked, its public link shows the built-in placeholder, including when resize parameters are present. To use your own image, enter a publicly accessible image URL in **Administration → Settings → Public image access → Blocked image placeholder URL** and save. Clear the field to restore the built-in image.
