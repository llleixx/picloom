# Capacity & Concurrency

## Runtime Statistics

View image growth, formats, and storage distribution in **System → Statistics overview**, and click any entry to filter the image list. Original size counts ready images; storage source capacity and distribution include all unterminated replicas (including failed writes and failed deletions). Booked capacity is released once a replica terminates, so reported totals may differ from actual remote usage. Local disk space, directory sizes, and recent failed tasks are shown in **System → Maintenance**.

## File Size and Pixel Limits

Adjust the maximum file size, chunk threshold, and chunk size under **Settings → Upload**. Adjust the maximum output dimension and maximum image size (megapixels) under **Settings → Processing & tasks**. Estimate memory usage based on decoded pixel dimensions multiplied by the number of images processed concurrently.

## Concurrency and Queues

| Setting                     | Purpose                                                                                                | Default | Where to configure                                |
| --------------------------- | ------------------------------------------------------------------------------------------------------ | ------- | ------------------------------------------------- |
| Concurrent files            | Limits simultaneous upload reception/completion tasks; also guides the web uploader's file concurrency | 4       | **Settings → Upload**                             |
| Concurrent chunks per file  | Limits simultaneous chunks accepted for a single chunked upload session                                | 2       | **Settings → Upload**                             |
| Concurrent image processing | Shared concurrency limit for upload pipelines, access pipelines, and thumbnails                        | 2       | **Settings → Processing & tasks → Show advanced** |
| Image processing queue      | Maximum queued requests when image processing concurrency is full                                      | 16      | **Settings → Processing & tasks → Show advanced** |
| Concurrent storage writes   | Concurrency limit for upload writes, remaining replica writes, and write retries                       | 4       | **Settings → Processing & tasks → Show advanced** |
| Concurrent post-save tasks  | Maximum complete Post-Save Pipelines running simultaneously                                            | 2       | **Settings → Processing & tasks → Show advanced** |
| Concurrent deletions        | Maximum remote replica deletions running simultaneously                                                | 2       | **Settings → Processing & tasks → Show advanced** |

When the image processing queue is full, new requests immediately return `BUSY`. Storage writes, Post-Save Pipelines, and deletions each use independent concurrency pools and do not borrow slots from one another. Increasing concurrency dispatches pending tasks immediately; lowering it does not interrupt tasks already running. Writes prioritize uploads that do not yet have any available replica—under sustained heavy upload load, remaining replicas are deferred and continue holding temporary cache space.

For corresponding environment variables, API field names, and allowed ranges, see [Settings & Environment Variables](../reference/settings.md#concurrency-and-image-processing).

## Server Cache and Client Cache {#server-and-client-cache}

Configure the three cache layers under **Settings → Cache**:

| Type                | Purpose                                                                                                 | Runtime behavior                                                                                                                                        |
| ------------------- | ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Temporary cache     | Upload chunks, merged files, intermediate processing files, and source files needed by background tasks | Rejects new uploads or writes when quota is exhausted; never deletes temporary files in use by running tasks                                            |
| Derived cache       | Thumbnails and Access Pipeline outputs                                                                  | Evicts old entries automatically when exceeding capacity or retention, regenerating on next access; can be cleared manually in **System → Maintenance** |
| Browser & CDN cache | Image responses cached by browsers or CDNs                                                              | May continue serving old images before expiration even after deletion, replacement, or blocking; clearing the server derived cache has no effect on it  |

For cache parameters and defaults, see [Settings & Environment Variables](../reference/settings.md#cache). For common issues, see [Troubleshooting](./troubleshooting.md).
