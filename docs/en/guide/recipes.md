# Common Recipes

These examples build on the initial `Default` setup from [Quick Start](./quick-start.md).

## Save to Both Local Storage and S3

Keep local storage while writing a second copy to S3 on every upload:

1. Create a storage source named `S3` by following [Add S3-Compatible Storage](./storage.md#add-s3-compatible-storage).
2. Open **Configuration → Storage Groups**, edit `Default`, and save:

| Setting                    | Value                                     |
| -------------------------- | ----------------------------------------- |
| Storage members & order    | Local source `Default` first, `S3` second |
| Storage selection strategy | Priority                                  |
| Number of copies           | `2`                                       |

Subsequent uploads to `Default` write to both sources concurrently and return the public URL as soon as the first copy succeeds; inspect both replicas in the **Storage** section of **Image details**.

## Compress Images on Upload {#compress-images-on-upload}

Compress static uploads into WebP before saving to reduce storage and bandwidth usage while letting animated images and SVGs pass through unchanged:

1. In **Configuration → Pipelines**, click **New**, choose **Upload Pipeline**, and name it `WebP Compression`.
2. Add an **Image Processing** step with the settings below (leave **Width** and **Height** blank to preserve original dimensions and avoid enlarging smaller images):

| Setting              | Value                                                                      |
| -------------------- | -------------------------------------------------------------------------- |
| Output format        | `webp` (leave blank to compress in the original JPEG, PNG, or WebP format) |
| Quality              | `80`                                                                       |
| Unsupported behavior | Skip if unsupported                                                        |

3. To enforce fixed server-side compression without client overrides, uncheck the `w`, `h`, `fit`, `q`, and `format` **Request parameters** on the step, then save the pipeline.
4. In **Configuration → Upload Profiles**, edit `Default`, set **Upload Pipeline** to `WebP Compression`, and save.

Static JPEG, PNG, and WebP uploads are automatically EXIF-oriented and stored as `.webp` (with `.webp` public URLs), while GIFs, animated WebPs, and SVGs are kept as-is under **Skip if unsupported**. When combining compression and watermarks in one upload pipeline, order steps **Image Processing → Watermark**.

## Generate Multiple Sizes from One Original {#generate-multiple-sizes}

Resize, crop, or convert formats dynamically via query parameters without modifying the stored original:

1. Open **Configuration → Pipelines**, edit the global `Access pipeline`, and add an **Image Processing** step.
2. All request parameters (`w`, `h`, `fit`, `q`, `format`) are checked by default—click **Save**.

You can then add parameters directly in the **Access link** section of **Image details** to preview and copy URLs, or append query parameters to public links:

| Example URL                                                  | Result                                |
| ------------------------------------------------------------ | ------------------------------------- |
| `https://img.example.com/i/photo.jpg?w=320`                  | Proportional resize, max width 320 px |
| `https://img.example.com/i/photo.jpg?w=640&h=360&fit=cover`  | Proportional crop to 640 × 360 px     |
| `https://img.example.com/i/photo.jpg?w=640&format=webp&q=80` | Resize and output WebP at quality 80  |

Requests without parameters return the original unchanged. See [Image Processing](../reference/plugins/sharp.md) for full parameter rules.

## Add Watermarks to Blog Images {#add-watermarks}

Create a dedicated upload profile for blog images so saved originals include a text watermark:

1. In **Configuration → Pipelines**, click **New**, choose **Upload Pipeline**, and name it `Blog Watermark`.
2. Add a **Watermark** step with these fixed settings (leave remaining fields at defaults):

| Field                       | Example Value  |
| --------------------------- | -------------- |
| Watermark Type              | `text`         |
| Text                        | `example.com`  |
| Size Mode                   | `relative`     |
| Font Size (% of Short Side) | `3`            |
| Margin (% of Short Side)    | `2`            |
| Position                    | `bottom-right` |
| Opacity (%)                 | `70`           |

3. **Check Request parameters**: Newly added Watermark steps enable all `watermark*` parameters by default. To enforce this fixed watermark and prevent callers from overriding text with `watermarkText` or skipping it with `watermarkOpacity=0`, **uncheck those request parameters** before saving.
4. In **Configuration → Upload Profiles**, click **Create**: set **Profile name** to `Blog Images`, **Public prefix** to `/blog/`, **Path plugin** to **Random Path**, **Storage group** to `Default`, and **Upload Pipeline** to `Blog Watermark`.

For non-Latin text such as Chinese watermarks, install the required font on the server or set **Font File** to a font path inside the container or host. To keep unwatermarked originals in storage and apply watermarks only on access, add the **Watermark** step to `Access pipeline` instead.

## Moderate Images After Upload {#moderate-images}

Run moderation asynchronously after publishing, blocking public access or deleting images on violations:

| Plugin                                                                                                                     | How It Works                                                                                                                                    |
| -------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| [Local NSFW Moderation](https://github.com/llleixx/picloom-extensions/blob/main/plugins/nsfw-moderation/README.md)         | Fast offline binary NSFW detection with no external credentials (~24 MB ZIP; ~0.25 s/frame warm on modern x86_64, +150–180 MB RAM per instance) |
| [Local NSFW Moderation Pro](https://github.com/llleixx/picloom-extensions/blob/main/plugins/nsfw-moderation-pro/README.md) | High-accuracy offline graded moderation (`low`, `medium`, `high`; ~70 MB ZIP, ~2.8 s/frame warm, +280–370 MB RAM per instance)                  |
| [Tencent Cloud Moderation](https://github.com/llleixx/picloom-extensions/blob/main/plugins/tencent-moderation/README.md)   | Calls Tencent Cloud Image Moderation with your configured moderation strategy                                                                   |

1. Sign in as `Owner` and [install](./plugins.md) your chosen plugin package under **Configuration → Plugins**.
2. In **Configuration → Pipelines**, create a **Post-Save Pipeline** named `Image Moderation`, add the moderation plugin step, and configure it.
3. In **Configuration → Upload Profiles**, edit the target profile and set **Post-Save Pipeline** to `Image Moderation`.

Check moderation outcomes and actions in the **Processing history** section of **Image details**. See [Pipelines](./pipelines.md) for async timing and retry behavior.

## Send Telegram Notifications on Block or Delete

Append a notification step at the end of the post-save pipeline, ordered **Moderation plugin → Telegram Notification**:

1. Prepare a Telegram Bot token and numeric target chat ID (start a chat with the bot for direct messages, or add the bot with permission to post in a group or channel).
2. In **Configuration → Pipelines**, edit `Image Moderation`, add **Telegram Notification** after the moderation step, and save:

| Field                         | Example Value                                                          |
| ----------------------------- | ---------------------------------------------------------------------- |
| Bot token                     | Your actual Bot Token                                                  |
| Chat ID                       | `-1001234567890` (replace with your chat ID)                           |
| Notify on statuses            | `block`, `delete`                                                      |
| Include previous step details | Enabled, to include moderation suggestions, matched labels, and scores |

**Notify on statuses** matches the cumulative disposition at that step. To include full external image URLs in notifications, configure [Site or Public Image Origin](../operations/proxy.md) first. A failed notification leaves any block or delete decision in effect. If a message is truncated, administrators can read the full output under **Processing history** in **Image details**.
