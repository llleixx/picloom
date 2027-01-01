# Image Management

## Browse and Filter Images

In **Library → Images**, you can browse, preview, copy links, and delete images. Members manage their own images; administrators can switch **Image scope** to view all images across the site (showing the username for member uploads or client IP for guest uploads; signed-in uploads do not record IP addresses).

The search bar matches public paths or file IDs. Click **Filters** next to the search bar to filter by file status, image type, upload time, tags, collections, and sort order (administrators can also filter by uploader and storage source). By default, the list shows ready images; change **File status** in **Filters** to view deleting or failed images.

Click any image to open **Image details**:

- **Access link**: Copy the original URL or Markdown, or append request parameters enabled in `Access pipeline` to preview and copy processed URLs.
- **Tags & collections**: View or update the image's tags and collections.
- **Storage** (administrators): View replica status across storage sources, or act on individual replicas.
- **Processing** (administrators): View replica write/delete tasks and post-save pipeline step results, retry failed tasks, or click **Restore access** on blocked images.

## Process existing images {#process-images}

Wait for the image to reach **Ready** and for background tasks to finish. Administrators can run supported plugins directly. Members can use [shared presets](./pipelines.md#processing-presets) on their own images.

### Preview a change before replacing the original

1. Open **Library → Images**. Select an image and choose **Process image**.
2. Choose a plugin or preset. For example, select **Image Processing** and set **Width** to `1280` and **Output format** to `webp`.
3. Select **Generate preview**. Compare the original and processed images, dimensions, file sizes, and formats. To try another value, select **Adjust settings**.
4. Replacement is permanent. To publish the preview, select **Confirm replacement** within 15 minutes. The new image keeps the public link, owner, tags, and collections. Image details open under the new file ID.

To keep the original, close the panel and let the preview expire. You can also discard it in **Processing history**. To reuse your settings as an administrator, select **Save as preset** before you generate the preview.

### Organize images with a plugin

Select an organization preset to update tags or collections. Check which images you selected before you choose **Start processing**. Organization starts immediately and leaves the image content unchanged. Guest uploads do not support organization.

An external service can receive image data and charge for each call. Review the number of selected images before you agree to send data. A new preview or a retry can incur another charge.

### Process a batch and check results

1. Select images in **Library → Images** and choose **Process images**. On narrow screens, open the selection menu. The panel shows how many images are unavailable.
2. For a transformation, choose a **Preview image** that represents the batch. Before you confirm, check the sample, the eligible image count and the reasons for any exclusions. The panel lists unsent images separately. Picloom reuses the sample output and applies the same settings to the rest.
3. For more than 100 images, keep the panel open until Picloom submits all batches. If submission stops, select **Resume submission**.
4. Open **Library → Processing history** to see your runs. The **Processing history** link in image details filters the list to that image. You can review a pending preview or check the result for each image.

**Cancel pending** stops work that has yet to start. Work in progress can finish. To retry a subset, select **Show only failures** and check the items to retry. If an external call was interrupted, check with the provider before you retry to avoid duplicate charges.

For scripts, see the [processing API](../reference/http-api.md#processing-runs).

## Tags & Collections

Create and manage tags and collections under **Library → Tags** or **Library → Collections**; click a collection card to browse its images directly.

| Action             | Steps                                                                                                                                      |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Organize one image | Open **Image details**, add or remove items under **Tags & collections**, and save                                                         |
| Batch organize     | Select multiple images owned by the same registered user in the image list, click **Edit organization**, and choose items to add or remove |
| Organize on upload | Select tags and collections before uploading, or click **Upload to this collection** on a collection page                                  |

Organization applies only to registered users' images and does not change public paths. Deleting a tag or collection removes the association only—images and public links stay intact.

## Replace an Image Without Changing Its Link

1. In **Library → Images**, open **Image details** for a ready image (ensure all background tasks have finished) and click **Replace image**.
2. Choose an available upload profile (defaults to the original profile) and select the new image; cross-format replacement is supported.
3. Confirm to upload and wait for replica writes and any post-save pipeline to finish—the link switches automatically and old content is cleaned up in the background.

Replacement keeps the original public URL (including the original file extension), ownership, tags, and collections; browsers or CDNs may continue serving cached content until expiration. If the replacement is blocked or a background task fails, the original image stays untouched while the newly uploaded file may remain as a separate entry—check **Images** before retrying. For API usage, see [Replace an Image](../reference/http-api.md#replace-an-image).

## Delete Images and Replicas {#delete-images}

A single image can store replicas across multiple storage sources (determined by the [storage group](./storage.md#create-a-storage-group)) while sharing one public URL. Batch deletion in the list or **Delete image** at the top of **Image details** applies to the entire image; administrators can also target replicas on a specific storage source from **Storage** in **Image details** or via list batch actions.

| Operation                                     | Effect                                                                                      |
| --------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Delete files and release references (default) | Deletes registered storage files in the background and removes the record                   |
| Detach only, keep files (administrators)      | Stops managing the image and frees accounted source capacity while leaving files in storage |

When acting on a specific replica, only that replica is removed if other ready replicas remain, keeping the public URL available. If no other available replica exists, the entire image is removed by default (when acting in bulk by storage source or cleaning up a source, check **Keep images with no other available replica** to skip those images). Once an entire image is cleaned up, its record is deleted and its public path is released.

If a replica shows **Delete failed**, administrators can inspect the error in **Image details** and retry, or switch to **Detach only, keep files**. [NodeImage](https://github.com/llleixx/picloom-extensions/blob/main/plugins/nodeimage/README.md) does not support remote deletion, and [Telegram Storage](https://github.com/llleixx/picloom-extensions/blob/main/plugins/telegram-storage/README.md) is subject to message age and permission limits—use **Detach only, keep files** when you need to remove those records.

## Import Existing Images {#import-existing-images}

**Local Storage**, **S3-Compatible Storage**, [WebDAV](../reference/plugins/webdav.md), [FTP](../reference/plugins/ftp.md), and [OpenList](https://github.com/llleixx/picloom-extensions/blob/main/plugins/openlist/README.md) support registering existing files in place without moving or copying them.

In **Configuration → Storage Sources**, open **… → Import** on the target source, fill in the fields below, click **Start import**, and keep the page open until the scan completes:

| Field                   | Description                                                                                                                                                                                                     |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Scan scope (optional)   | Optional relative subdirectory prefix (such as `2026/10`); leave blank to scan the entire storage source                                                                                                        |
| Public prefix           | Public path prefix for imported images (such as `/i/`)                                                                                                                                                          |
| Public path strip depth | Number of leading directories to strip from the full path inside the storage source (**Scan scope** does not change the starting point). For example, `ab/cd/abcdef.jpg` with depth `2` becomes `/i/abcdef.jpg` |
| Allowed formats         | Image formats to import                                                                                                                                                                                         |
| Tags & collections      | Optional; attach the current administrator's tags or collections to newly imported images                                                                                                                       |

Import automatically skips already registered objects; files not imported due to unselected or unsupported formats, colliding public paths, or invalid paths are listed in the results table and can be exported as CSV. Deleting an imported image later also deletes its source file in storage by default; if another service still relies on those files, choose **Detach only, keep files** when removing them.

**Example (preserving legacy EasyImage paths):** Mount EasyImage's `i/` directory as a **Local Storage** source, then import with **Scan scope (optional)** blank, **Public prefix** set to `/i/`, and **Public path strip depth** set to `0`. A file at `i/2026/10/18/photo.jpg` is registered as `/i/2026/10/18/photo.jpg`; point your [domain to Picloom](../operations/proxy.md) to keep existing links working.
