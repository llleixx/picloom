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

1. Open **Library → API Tokens**, click **Create**, enter a **Token name**, and choose **Valid for**.
2. Under **Scopes**, select the actions your tool needs. Only **Upload** is selected by default. To limit uploads, choose **Selected profiles** under **Upload profiles** and check the profiles to allow. The default includes all profiles available to your account, including future ones.
3. Click **Create token** and copy the full token. It appears only once.

| Scope                     | What the tool can do                                                                                |
| ------------------------- | --------------------------------------------------------------------------------------------------- |
| Upload `files:upload`     | View upload profiles, upload images and attach existing tags and collections during upload          |
| Read `files:read`         | List images, view details and thumbnails, and query tags, collections and exposed access parameters |
| Organize `files:organize` | Create, edit and delete tags and collections, and change image associations in batches              |
| Delete `files:delete`     | Delete whole images. To replace an image, also select **Upload**.                                   |

Even Owner and Admin tokens can access only the creator’s own resources. Profile restrictions apply to uploads and replacement images. They do not limit reading, organizing or deleting images.

Send tokens via `Authorization: Bearer <token>`—see [HTTP API](../reference/http-api.md#upload-an-image) for API details and [External Integrations](./integrations.md) for ShareX and PicGo setup. If a tool is retired or a token may be leaked, click **Revoke** in the list to invalidate it immediately without affecting uploaded images.

## Enable Guest Uploads

1. In **Configuration → Upload Profiles**, edit the target profile, enable **Allow guest uploads**, and save.
2. In **Administration → Settings**, set limits under **Guest Uploads**: leave **Maximum File Size (MiB)** blank to inherit the global limit; leave **Daily Upload Limit** blank for no additional limit, or set `0` to block guest uploads.

The daily upload limit is tracked per client IP and resets at `00:00 UTC`. When deploying behind a reverse proxy, configure **Trusted proxies** in the same section (see [Forward Real Client IPs](../operations/proxy.md#forward-real-client-ips)); otherwise all guests share the proxy's IP quota.

## Public Image Access

Public links for ready images are accessible without signing in. **Hotlink protection** in **Administration → Settings** only checks the request `Referer` header and is not private access control—see [Domains & Reverse Proxy](../operations/proxy.md).

When an image is blocked, its public link shows the built-in placeholder, including when resize parameters are present. To use your own image, enter a publicly accessible image URL in **Administration → Settings → Public image access → Blocked image placeholder URL** and save. Clear the field to restore the built-in image.
