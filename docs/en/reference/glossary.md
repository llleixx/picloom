# Glossary

| Term                         | Meaning                                                                                                                |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Upload Profile / Profile     | Upload entry point selected by users, combining a path plugin, Storage Group, and pipelines                            |
| Storage Source               | A configured storage plugin instance representing a specific storage location                                          |
| Storage Group                | Organizes Storage Sources and defines read/write selection strategies and replica count                                |
| Pipeline                     | An ordered list of steps executed during a stage (Upload, Access, or Post-Save)                                        |
| Plugin Instance              | A runtime object created from a plugin using a specific configuration                                                  |
| File                         | A managed image record with a public path                                                                              |
| Replica                      | The stored content and state of a file on a specific Storage Source                                                    |
| Logical Path (`logicalKey`)  | A file's relative path under its public prefix                                                                         |
| Storage Key (`storageKey`)   | Object key passed to a storage plugin; may differ from the logical path                                                |
| Locator (`locator`)          | Additional location data returned and persisted by a storage plugin (such as a confirmed object key or remote file ID) |
| Operation ID (`operationId`) | Stable identifier for a retryable operation, used for idempotent writes and recovery                                   |
| Original Image               | The image actually saved after the Upload Pipeline runs; may differ from the raw uploaded bytes                        |
| Derived Cache                | Cached outputs from thumbnails and the Access Pipeline that can be recomputed from the original image                  |
| Temporary Cache              | Temporary space used for upload reception, chunk merging, intermediate processing, and background task source files    |

To see how these concepts fit together in the request flow, see [Understanding Picloom](../guide/concepts.md).
