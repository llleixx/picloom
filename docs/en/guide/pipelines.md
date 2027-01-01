# Pipelines

Pipelines run processor plugins in sequence. See [Understanding Picloom](./concepts.md) for how plugins and pipelines relate.

## Choose a Pipeline Stage {#choose-a-pipeline-stage}

| Pipeline Type      | When It Runs                       | Effect on Image                                                                                | Scope                                                   |
| ------------------ | ---------------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| Upload Pipeline    | Before writing storage replicas    | Saved output becomes the stored original                                                       | Upload profiles bound to this pipeline                  |
| Access Pipeline    | When reading a public image        | Transforms the response on demand and writes to derived cache; stored original stays unchanged | All public images site-wide (including existing images) |
| Post-Save Pipeline | In the background after publishing | Can replace image content, block access, or delete the image                                   | Upload profiles bound to this pipeline                  |

Because post-save pipelines run asynchronously, an image may be publicly accessible before moderation completes.

## Create and Enable

No processing steps are configured on initial deployment.

- **Upload Pipeline / Post-Save Pipeline**: In **Configuration → Pipelines**, click **New**, select the **Pipeline type** and enter a **Pipeline name**, add steps and save, then edit the target profile in **Configuration → Upload Profiles** to bind it.
- **Access Pipeline**: In **Configuration → Pipelines**, edit the global `Access pipeline` directly, add steps, and save—no upload profile binding is needed.

## Add and Order Steps

Steps execute from top to bottom, passing each step's output image to the next. For example, an upload pipeline ordered **Image Processing → Watermark** resizes the image first and then applies the watermark at the resized dimensions; reversing the order scales the watermark down along with the image.

In a post-save pipeline, differing step decisions accumulate by strictest outcome: **Delete > Block > Pass**. If an earlier step decides to block or delete, subsequent steps (such as notifications) still run, and the final action takes effect when the pipeline finishes. If a post-save step succeeds in replacing the image, its original public URL, ownership, tags, and collections are preserved; if the final decision is **Delete**, the replacement is discarded.

## Fixed Config and Request Parameters {#fixed-config-and-request-parameters}

Upload and access steps combine saved settings with request parameters. Automatic post-save steps use saved settings only. To supply values for an existing image, [run the plugin manually](./files.md#process-images).

- When adding an upload or access step, all **Request parameters** supported by that plugin are **enabled by default**.
- If a caller supplies an enabled parameter, it overrides the corresponding fixed setting for that request only. **Uncheck any parameters you do not want clients to override before saving.**

For example, suppose an **Image Processing** step in an upload pipeline sets a fixed width of `1600`:

| `w` Checkbox in Step | `w` Passed on Upload        | Effective Width                      |
| -------------------- | --------------------------- | ------------------------------------ |
| Checked (default)    | Omitted                     | `1600` (fixed config used)           |
| Checked (default)    | `800` passed                | `800` (overridden for this upload)   |
| Unchecked            | Omitted or any value passed | `1600` (`w` from request is ignored) |

To discover which fields the current profile exposes, [query its upload parameters](../reference/http-api.md#parameters). On upload, pass parameters via `params` in the [HTTP API](../reference/http-api.md#upload-an-image) (such as `{"w":800}`). On access, append query parameters to the public URL (such as `?w=320`, or build them in the **Access link** section of **Image details**). Upload pipelines and `Access pipeline` manage parameter checkboxes independently; if multiple steps in the same pipeline enable the same parameter name, each receives that value. See [Image Processing](../reference/plugins/sharp.md) and [Watermark](../reference/plugins/watermark.md) for parameter details.

## Create a processing preset {#processing-presets}

As an Owner or Admin, save settings for a plugin that supports [manual processing](./concepts.md#manual-processing). You can create a preset without an upload profile or pipeline.

1. Open **Configuration → Processing presets**. Select **Create**, enter a name, and choose a plugin. Enter the fixed settings and any required credentials.
2. Under **Run parameters**, enter defaults. Select **Allow changes** next to each parameter users can override. For example, set **Width** to `1280` and allow changes only to **Quality**.
3. To share the preset, select **Let members use this preset on their own images**. Set **Daily calls per member**. The limit is optional for local plugins and required for external services shared with members.
4. Select **Enable this preset** and save. Open **Process image** in [image details](./files.md#process-images) to try the preset.

For an existing post-save step, choose **Copy from pipeline** instead of **Create**. Select the saved step and name the copy. The copy includes the saved credentials. It starts disabled, with member access and parameter changes turned off. Review the copy before you enable it. Future edits to the step and preset are independent.

Picloom counts plugin calls per member and preset. The limit resets at midnight UTC. Generating a preview counts as one call. Publishing the same preview reuses its output. A retry counts again if it calls the plugin. Administrators with site permissions bypass the member limit. External providers can still charge for those calls.

## Unsupported Behavior and Failures

When an image's format or attributes are unsupported by a plugin (for instance, resizing or watermarking an animated GIF or SVG), upload and access steps follow **Unsupported behavior**:

| Option              | Behavior                                               | When to Use                                                 |
| ------------------- | ------------------------------------------------------ | ----------------------------------------------------------- |
| Skip if unsupported | Keeps the current image and continues to the next step | Allow unsupported images to pass through as-is              |
| Stop if unsupported | Aborts the upload or access request with an error      | Require the step to succeed (e.g., never skip watermarking) |

Runtime errors such as network failures or out-of-range parameters are execution failures and are not governed by this setting:

- **Upload Pipeline**: The upload fails and no image is published.
- **Access Pipeline**: The access request fails; the stored original is unaffected.
- If a **Post-Save Pipeline** fails, Picloom discards intermediate replacements. An earlier decision to block or delete the image still takes effect and stops automatic retries. For other retryable errors, Picloom retries up to the task attempt limit. Administrators can open **Processing history** in **Image details** to see the completed steps and the failure.

When an upload or post-save pipeline is shared by multiple upload profiles, edits apply to future uploads across all linked profiles (queued or retrying post-save tasks read the latest steps when they run). Editing `Access pipeline` takes effect immediately for subsequent public requests (until existing client or CDN caches expire). For common setups, see [Compress Images on Upload](./recipes.md#compress-images-on-upload), [Add Watermarks to Blog Images](./recipes.md#add-watermarks), [Generate Multiple Sizes from One Original](./recipes.md#generate-multiple-sizes), and [Moderate Images After Upload](./recipes.md#moderate-images).
