# Understanding Picloom

## Plugin Types and Responsibilities

| Type             | Responsibility                                                             | Examples                                                                     | Configured At                                   |
| ---------------- | -------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | ----------------------------------------------- |
| Path plugin      | Generates an image's public path and storage path                          | Random Path, Date Path, Template Path                                        | Configuration → Upload Profiles                 |
| Storage plugin   | Writes, reads, and deletes actual files                                    | Local Storage, S3-Compatible Storage                                         | Configuration → Storage Sources                 |
| Processor plugin | Transforms or organizes images, moderates content, and sends notifications | Image Processing, Watermark, Telegram Notification, Tencent Cloud Moderation | Configuration → Pipelines or Processing presets |

Configuring a plugin creates a reusable instance. For example, filling in an endpoint, bucket, and credentials for `S3-Compatible Storage` creates a readable and writable **storage source**; the same plugin can be configured multiple times to connect different buckets or run in multiple pipeline steps.

Built-in plugins ship with Picloom. Official external plugins such as Tencent Cloud Moderation and OpenList must first be installed under **Configuration → Plugins** ([Install & Use Plugins](./plugins.md)) before configuring them.

## Pipeline Stages

**A pipeline is an ordered list of processing steps, where each step runs a processor plugin:**

- **Upload Pipeline**: Runs before writing to storage and determines the original image actually saved.
- **Access Pipeline**: Runs when a public image is requested (global default instance: `Access pipeline`), transforming the current response on demand without modifying stored files.
- **Post-Save Pipeline**: Runs in the background after an image is published to moderate, notify, or replace image content.

See [Choose a Pipeline Stage](./pipelines.md#choose-a-pipeline-stage) for where each stage is configured and what it affects.

## Processing existing images {#manual-processing}

A manual run applies one plugin to images you choose. The plugin must support independent use. A run leaves upload profiles and pipeline steps unchanged.

For example, add `?w=320` to a public URL when the access pipeline exposes `w`. The response changes for that request. To resize the stored image instead, use [Process image](./files.md#process-images). You can inspect the preview before you replace the original. The public link stays the same.

A [processing preset](./pipelines.md#processing-presets) saves the plugin settings and defaults for later runs. An administrator chooses which parameters a member can change. Each override applies to one run.

## Upload Profiles

After creating storage sources, add them to a **storage group**, which controls the number of copies and target sources. An **upload profile** then combines a public prefix, path plugin, storage group, and optional upload / post-save pipelines into a single upload entry point.

For example, a "Blog Images" setup:

| Component       | Example Configuration                                                                                        | Role                                                          |
| --------------- | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------- |
| Storage source  | `Local Storage`, root directory `./images`                                                                   | Provides an actual storage location                           |
| Storage group   | Includes the source above, `1` copy                                                                          | Saves one copy to local storage                               |
| Upload pipeline | `Watermark` step with text `example.com`                                                                     | Adds a watermark to newly uploaded images                     |
| Upload profile  | Name "Blog Images", public prefix `/blog/`, `Random Path`, using the storage group and upload pipeline above | Provides a selectable entry point on the upload page          |
| Access pipeline | `Access pipeline` with `Image Processing` step, enabling `w` and `format`                                    | Enables thumbnails and format conversion via query parameters |

Uploaders only need to pick "Blog Images" without specifying storage locations or watermark rules each time. If you need a separate rule set, create another profile such as "Screenshots" (prefix `/screenshots/`) sharing the same storage group without an upload pipeline.

## Image Upload Flow

```mermaid
flowchart TD
    accTitle: Image Upload Flow
    accDescr: After selecting an upload profile, Picloom runs the upload pipeline, generates paths, and writes replicas concurrently; once the first replica succeeds, it publishes the image and returns the public link while remaining replicas and the post-save pipeline run in the background.
    profile["Select upload profile"] --> upload["Upload Pipeline (optional)<br/>e.g. Resize → Watermark"]
    upload --> path["Path plugin<br/>Generate public path & storage path"]
    path --> storage["Storage plugin<br/>Write replicas concurrently; publish after first success"]
    storage --> link["Return public link"]
    storage --> background["Background tasks (if configured)<br/>Remaining replicas · Post-Save Pipeline"]
```

A successful upload response means **at least one replica has been written and the image is published**. Picloom may still be writing other replicas or running the post-save pipeline. In **Image details**, administrators can check replica writes under **Storage** and pipeline results under **Processing history**.

## Image Access Flow

```mermaid
flowchart TD
    accTitle: Image Access Flow
    accDescr: Opening a public image link runs the access pipeline, reads from storage or uses the derived cache as needed, and returns the original image, processed result, or storage redirect URL.
    request["Open public image link"] --> access["Access pipeline<br/>Read content or use derived cache as needed"]
    access --> response["Return original, processed result,<br/>or storage redirect URL"]
```

Here, "original" refers to the **image actually saved after upload processing** (such as an image already watermarked during upload), not necessarily the file originally selected. A single record in **Library → Images** can map to replicas across multiple storage sources under the same public path; thumbnails and other outputs generated at access time live in the derived cache and do not count as storage replicas.
