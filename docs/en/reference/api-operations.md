# API operation index

See [authentication and examples](./http-api.md) and [token grants](../guide/access.md#api-tokens). Read the instance’s `GET /api/openapi.json` for request and response schemas. Query `GET /api/auth/permissions` to discover operations available to your credential.

The grants column lists Bearer requirements. A plus sign means all listed scopes are required. Site file management includes all personal file scopes except processing, which also requires site:processing. Sessions follow account roles and require CSRF on writes. Resource ownership, profile restrictions and confirmation fields still apply.

## `/api/openapi.json`

| Request                 | Operation                     | Grants | Success |
| ----------------------- | ----------------------------- | ------ | ------- |
| `GET /api/openapi.json` | OpenAPI document `getOpenApi` | Public | 200     |

## `/api/auth`

| Request                        | Operation                                       | Grants               | Success |
| ------------------------------ | ----------------------------------------------- | -------------------- | ------- |
| `GET /api/auth/permissions`    | Discover effective permissions `getPermissions` | Any token or session | 200     |
| `POST /api/auth/login`         | Sign in with password `login`                   | Public               | 200     |
| `POST /api/auth/logout`        | Sign out `logout`                               | Session only         | 200     |
| `GET /api/auth/session`        | Read session and CSRF token `getSession`        | Session only         | 200     |
| `POST /api/auth/password`      | Change own password `changePassword`            | Session only         | 200     |
| `PUT /api/auth/upload-default` | Set own upload default `setUploadDefault`       | `site:configuration` | 200     |

## `/api/tokens`

| Request                   | Operation                        | Grants       | Success |
| ------------------------- | -------------------------------- | ------------ | ------- |
| `POST /api/tokens`        | Issue an API token `createToken` | Session only | 201     |
| `GET /api/tokens`         | List own tokens `listTokens`     | Session only | 200     |
| `DELETE /api/tokens/{id}` | Revoke a token `revokeToken`     | Session only | 200     |

## `/api/users`

| Request                         | Operation                               | Grants       | Success |
| ------------------------------- | --------------------------------------- | ------------ | ------- |
| `GET /api/users`                | List users `listUsers`                  | `site:users` | 200     |
| `POST /api/users`               | Create a user `createUser`              | `site:users` | 201     |
| `PUT /api/users/{id}`           | Update a user `updateUser`              | `site:users` | 200     |
| `DELETE /api/users/{id}`        | Delete a user `deleteUser`              | `site:users` | 200     |
| `POST /api/users/{id}/password` | Reset a user's password `resetPassword` | `site:users` | 200     |

## `/api/client-settings`

| Request                    | Operation                                       | Grants | Success |
| -------------------------- | ----------------------------------------------- | ------ | ------- |
| `GET /api/client-settings` | Read public client settings `getClientSettings` | Public | 200     |

## `/api/settings`

| Request             | Operation                                      | Grants          | Success |
| ------------------- | ---------------------------------------------- | --------------- | ------- |
| `GET /api/settings` | Read delivery and site settings `getSettings`  | `site:settings` | 200     |
| `PUT /api/settings` | Save delivery and site settings `saveSettings` | `site:settings` | 200     |

## `/api/system`

| Request                                 | Operation                                            | Grants            | Success |
| --------------------------------------- | ---------------------------------------------------- | ----------------- | ------- |
| `GET /api/system/status`                | Read system status `getStatus`                       | `site:operations` | 200     |
| `GET /api/system/statistics`            | Read site statistics `getStatistics`                 | `site:operations` | 200     |
| `POST /api/system/cache/clear`          | Clear the image cache `clearCache`                   | `site:operations` | 200     |
| `GET /api/system/backups`               | List backups `listBackups`                           | `site:backups`    | 200     |
| `POST /api/system/backups`              | Create a backup in maintenance mode `createBackup`   | `site:backups`    | 201     |
| `POST /api/system/backups/upload`       | Upload a backup archive `uploadBackup`               | `site:backups`    | 201     |
| `GET /api/system/backups/{id}`          | Download a backup archive `downloadBackup`           | `site:backups`    | 200     |
| `DELETE /api/system/backups/{id}`       | Delete a backup `deleteBackup`                       | `site:backups`    | 200     |
| `POST /api/system/backups/{id}/restore` | Restore a backup in maintenance mode `restoreBackup` | `site:backups`    | 200     |

## `/api/files`

| Request                                               | Operation                                                   | Grants                            | Success |
| ----------------------------------------------------- | ----------------------------------------------------------- | --------------------------------- | ------- |
| `POST /api/files`                                     | Upload an image `uploadFile`                                | `files:upload` or Guest           | 201     |
| `POST /api/files/from-url`                            | Import an image from a URL `uploadFromUrl`                  | `files:upload` or Guest           | 201     |
| `GET /api/files/owners`                               | List file owners `listFileOwners`                           | `site:files`                      | 200     |
| `GET /api/files`                                      | Search files `listFiles`                                    | `files:read`                      | 200     |
| `GET /api/files/by-path`                              | Find a file by public path `getFileByPath`                  | `files:read`                      | 200     |
| `GET /api/files/{id}`                                 | Read file details `getFile`                                 | `files:read`                      | 200     |
| `DELETE /api/files/{id}`                              | Schedule file deletion `deleteFile`                         | `files:delete`                    | 202     |
| `POST /api/files/{id}/replace`                        | Replace an image at its original path `replaceFile`         | `files:upload` + `files:delete`   | 200     |
| `GET /api/files/{id}/thumbnail`                       | Get a thumbnail `getThumbnail`                              | `files:read`                      | 200     |
| `HEAD /api/files/{id}/thumbnail`                      | Read thumbnail headers `headThumbnail`                      | `files:read`                      | 200     |
| `GET /api/files/{id}/preview`                         | Preview original image `previewFile`                        | `site:files`                      | 200     |
| `HEAD /api/files/{id}/preview`                        | Read original image headers `headPreview`                   | `site:files`                      | 200     |
| `POST /api/files/{id}/unblock`                        | Restore access to a blocked file `unblockFile`              | `site:files`                      | 200     |
| `POST /api/files/batch-delete`                        | Delete files or replicas `batchDeleteFiles`                 | `files:delete`                    | 200     |
| `POST /api/files/batch-detach`                        | Detach files or replicas `batchDetachFiles`                 | `site:files`                      | 200     |
| `POST /api/files/{id}/detach`                         | Detach a file `detachFile`                                  | `site:files`                      | 200     |
| `POST /api/files/{id}/replicas/{replicaId}/detach`    | Detach a replica `detachReplica`                            | `site:files`                      | 200     |
| `POST /api/files/{id}/replicas/{replicaId}/terminate` | Mark a replica deleted `terminateReplica`                   | `site:files`                      | 200     |
| `DELETE /api/files/{id}/replicas/{replicaId}`         | Delete a replica `deleteReplica`                            | `site:files`                      | 200     |
| `POST /api/files/batch-tags`                          | Update tags on files `batchTags`                            | `files:organize`                  | 200     |
| `POST /api/files/batch-collections`                   | Update file collections `batchCollections`                  | `files:organize`                  | 200     |
| `GET /api/files/{id}/operations`                      | List file replicas and background tasks `getFileOperations` | `site:files` or `site:operations` | 200     |

## `/api/uploads`

| Request                               | Operation                             | Grants                  | Success |
| ------------------------------------- | ------------------------------------- | ----------------------- | ------- |
| `POST /api/uploads`                   | Start a chunked upload `createUpload` | `files:upload` or Guest | 201     |
| `GET /api/uploads/{id}`               | Read upload progress `getUpload`      | `X-Upload-Key`          | 200     |
| `PUT /api/uploads/{id}/parts/{index}` | Upload a part `putUploadPart`         | `X-Upload-Key`          | 200     |
| `POST /api/uploads/{id}/complete`     | Complete an upload `completeUpload`   | `X-Upload-Key`          | 200     |
| `DELETE /api/uploads/{id}`            | Cancel an upload `cancelUpload`       | `X-Upload-Key`          | 200     |

## `/api/upload-profiles`

| Request                                    | Operation                                                           | Grants                                                          | Success |
| ------------------------------------------ | ------------------------------------------------------------------- | --------------------------------------------------------------- | ------- |
| `GET /api/upload-profiles`                 | List available upload profiles `listUploadProfiles`                 | `files:upload` or `site:configuration` or `site:users` or Guest | 200     |
| `GET /api/upload-profiles/{id}/parameters` | Discover upload parameters by step `getUploadParameters`            | `files:upload` or `site:configuration`                          | 200     |
| `POST /api/upload-profiles`                | Create an upload profile `createUploadProfile`                      | `site:configuration`                                            | 201     |
| `GET /api/upload-profiles/{id}`            | Get an upload profile and its path configuration `getUploadProfile` | `site:configuration`                                            | 200     |
| `PUT /api/upload-profiles/{id}`            | Update an upload profile `updateUploadProfile`                      | `site:configuration`                                            | 200     |
| `DELETE /api/upload-profiles/{id}`         | Delete an upload profile `deleteUploadProfile`                      | `site:configuration`                                            | 200     |

## `/api/upload-defaults`

| Request                    | Operation                                        | Grants                                          | Success |
| -------------------------- | ------------------------------------------------ | ----------------------------------------------- | ------- |
| `GET /api/upload-defaults` | Read default upload profiles `getUploadDefaults` | `files:upload` or `site:configuration` or Guest | 200     |

## `/api/site-upload-default`

| Request                        | Operation                                      | Grants               | Success |
| ------------------------------ | ---------------------------------------------- | -------------------- | ------- |
| `PUT /api/site-upload-default` | Set site upload default `setSiteUploadDefault` | `site:configuration` | 200     |

## `/api/access-parameters`

| Request                      | Operation                                              | Grants       | Success |
| ---------------------------- | ------------------------------------------------------ | ------------ | ------- |
| `GET /api/access-parameters` | Discover image access parameters `getAccessParameters` | `files:read` | 200     |

## `/api/tags`

| Request                 | Operation                | Grants           | Success |
| ----------------------- | ------------------------ | ---------------- | ------- |
| `GET /api/tags`         | List tags `listTags`     | `files:read`     | 200     |
| `POST /api/tags`        | Create a tag `createTag` | `files:organize` | 201     |
| `PATCH /api/tags/{id}`  | Rename a tag `updateTag` | `files:organize` | 200     |
| `DELETE /api/tags/{id}` | Delete a tag `deleteTag` | `files:organize` | 200     |

## `/api/collections`

| Request                        | Operation                              | Grants           | Success |
| ------------------------------ | -------------------------------------- | ---------------- | ------- |
| `GET /api/collections`         | List collections `listCollections`     | `files:read`     | 200     |
| `GET /api/collections/{id}`    | Read collection `getCollection`        | `files:read`     | 200     |
| `POST /api/collections`        | Create a collection `createCollection` | `files:organize` | 201     |
| `PATCH /api/collections/{id}`  | Update a collection `updateCollection` | `files:organize` | 200     |
| `DELETE /api/collections/{id}` | Delete a collection `deleteCollection` | `files:organize` | 200     |

## `/api/marketplace`

| Request                | Operation                                  | Grants                          | Success |
| ---------------------- | ------------------------------------------ | ------------------------------- | ------- |
| `GET /api/marketplace` | Get the extension catalog `getMarketplace` | `site:plugins` or `site:themes` | 200     |

## `/api/plugins`

| Request                                            | Operation                                                     | Grants                                 | Success |
| -------------------------------------------------- | ------------------------------------------------------------- | -------------------------------------- | ------- |
| `GET /api/plugins`                                 | List installed plugins and their declarations `listPlugins`   | `site:plugins` or `site:configuration` | 200     |
| `POST /api/plugins/inspect`                        | Inspect and stage a plugin ZIP `inspectPlugin`                | `site:plugins`                         | 200     |
| `POST /api/plugins/inspect-market`                 | Verify and stage a marketplace plugin `inspectMarketPlugin`   | `site:plugins`                         | 200     |
| `POST /api/plugins/install`                        | Install a trusted staged plugin `installPlugin`               | `site:plugins`                         | 201     |
| `DELETE /api/plugins/staged/{ticket}`              | Discard a staged plugin `cancelPluginInspection`              | `site:plugins`                         | 200     |
| `POST /api/plugins/{id}/versions/{version}/reload` | Reload a plugin version `reloadPlugin`                        | `site:plugins`                         | 200     |
| `DELETE /api/plugins/{id}/versions/{version}`      | Uninstall an unreferenced plugin version `uninstallPlugin`    | `site:plugins`                         | 200     |
| `GET /api/plugins/{id}/configurations`             | Find configurations using a plugin `listPluginConfigurations` | `site:plugins` or `site:configuration` | 200     |

## `/api/plugin-configurations`

| Request                                                | Operation                                              | Grants                                | Success |
| ------------------------------------------------------ | ------------------------------------------------------ | ------------------------------------- | ------- |
| `POST /api/plugin-configurations/{id}/upgrade-preview` | Preview a configuration upgrade `previewPluginUpgrade` | `site:configuration` + `site:secrets` | 200     |
| `POST /api/plugin-configurations/{id}/reveal-secret`   | Read a saved sensitive field `revealPluginSecret`      | `site:configuration` + `site:secrets` | 200     |

## `/api/theme`

| Request          | Operation                                             | Grants        | Success |
| ---------------- | ----------------------------------------------------- | ------------- | ------- |
| `GET /api/theme` | Get the active theme or an enabled version `getTheme` | Public        | 200     |
| `PUT /api/theme` | Enable and activate a theme `activateTheme`           | `site:themes` | 200     |

## `/api/themes`

| Request                                           | Operation                                                   | Grants        | Success |
| ------------------------------------------------- | ----------------------------------------------------------- | ------------- | ------- |
| `GET /api/themes`                                 | List installed themes and saved configurations `listThemes` | `site:themes` | 200     |
| `POST /api/themes/inspect`                        | Inspect and stage a theme ZIP `inspectTheme`                | `site:themes` | 200     |
| `POST /api/themes/inspect-market`                 | Verify and stage a marketplace theme `inspectMarketTheme`   | `site:themes` | 200     |
| `POST /api/themes/install`                        | Install a trusted staged theme `installTheme`               | `site:themes` | 201     |
| `DELETE /api/themes/staged/{ticket}`              | Discard a staged theme `cancelThemeInspection`              | `site:themes` | 200     |
| `PUT /api/themes/{id}/versions/{version}/config`  | Save configuration for a theme version `configureTheme`     | `site:themes` | 200     |
| `PUT /api/themes/{id}/versions/{version}/enabled` | Enable or disable a theme version `setThemeEnabled`         | `site:themes` | 200     |
| `GET /api/themes/{id}/versions/{version}/preview` | Get theme preview metadata and configuration `previewTheme` | `site:themes` | 200     |
| `DELETE /api/themes/{id}/versions/{version}`      | Uninstall a disabled theme version `uninstallTheme`         | `site:themes` | 200     |

## `/api/storage-sources`

| Request                                                 | Operation                                                           | Grants                                   | Success |
| ------------------------------------------------------- | ------------------------------------------------------------------- | ---------------------------------------- | ------- |
| `GET /api/storage-sources`                              | List storage sources `listStorageSources`                           | `site:configuration`                     | 200     |
| `POST /api/storage-sources`                             | Create a storage source `createStorageSource`                       | `site:configuration`                     | 201     |
| `GET /api/storage-sources/{id}`                         | Get a storage source `getStorageSource`                             | `site:configuration`                     | 200     |
| `PUT /api/storage-sources/{id}`                         | Update a storage source `updateStorageSource`                       | `site:configuration`                     | 200     |
| `POST /api/storage-sources/{id}/reinitialize`           | Reinitialize a storage source `reinitializeStorageSource`           | `site:configuration`                     | 200     |
| `DELETE /api/storage-sources/{id}`                      | Delete an unreferenced storage source `deleteStorageSource`         | `site:configuration`                     | 200     |
| `POST /api/storage-sources/{id}/import`                 | Import one page of existing files `importStorageSource`             | `site:configuration` + `site:operations` | 200     |
| `GET /api/storage-sources/{id}/cleanup-preview`         | Preview replica cleanup for a storage source `previewSourceCleanup` | `site:configuration` + `site:operations` | 200     |
| `POST /api/storage-sources/{id}/cleanups`               | Start a cleanup or return the active job `startSourceCleanup`       | `site:configuration` + `site:operations` | 202     |
| `GET /api/storage-sources/{id}/cleanups/latest`         | Find the latest cleanup job `getLatestSourceCleanup`                | `site:configuration` + `site:operations` | 200     |
| `GET /api/storage-sources/{id}/cleanups/{jobId}`        | Get cleanup progress and paginated results `getSourceCleanup`       | `site:configuration` + `site:operations` | 200     |
| `POST /api/storage-sources/{id}/cleanups/{jobId}/retry` | Retry failed cleanup items `retrySourceCleanup`                     | `site:configuration` + `site:operations` | 202     |

## `/api/storage-groups`

| Request                           | Operation                                                 | Grants               | Success |
| --------------------------------- | --------------------------------------------------------- | -------------------- | ------- |
| `GET /api/storage-groups`         | List storage groups `listStorageGroups`                   | `site:configuration` | 200     |
| `POST /api/storage-groups`        | Create a storage group `createStorageGroup`               | `site:configuration` | 201     |
| `GET /api/storage-groups/{id}`    | Get a storage group `getStorageGroup`                     | `site:configuration` | 200     |
| `PUT /api/storage-groups/{id}`    | Update a storage group `updateStorageGroup`               | `site:configuration` | 200     |
| `DELETE /api/storage-groups/{id}` | Delete an unreferenced storage group `deleteStorageGroup` | `site:configuration` | 200     |

## `/api/pipelines`

| Request                              | Operation                                                            | Grants               | Success |
| ------------------------------------ | -------------------------------------------------------------------- | -------------------- | ------- |
| `GET /api/pipelines`                 | List processing pipelines `listPipelines`                            | `site:configuration` | 200     |
| `POST /api/pipelines`                | Create an upload or post-save pipeline `createPipeline`              | `site:configuration` | 201     |
| `GET /api/pipelines/{id}`            | Get a pipeline `getPipeline`                                         | `site:configuration` | 200     |
| `PUT /api/pipelines/{id}`            | Update a pipeline `updatePipeline`                                   | `site:configuration` | 200     |
| `POST /api/pipelines/{id}/duplicate` | Duplicate a pipeline and its step configurations `duplicatePipeline` | `site:configuration` | 201     |
| `DELETE /api/pipelines/{id}`         | Delete an unreferenced pipeline `deletePipeline`                     | `site:configuration` | 200     |

## `/api/tasks`

| Request                      | Operation                                  | Grants            | Success |
| ---------------------------- | ------------------------------------------ | ----------------- | ------- |
| `POST /api/tasks/{id}/retry` | Retry a failed background task `retryTask` | `site:operations` | 200     |

## `/api/processing-options`

| Request                       | Operation                                                 | Grants                                                             | Success |
| ----------------------------- | --------------------------------------------------------- | ------------------------------------------------------------------ | ------- |
| `GET /api/processing-options` | List available processing options `listProcessingOptions` | `files:read` + `files:process` or `site:files` + `site:processing` | 200     |

## `/api/processing-presets`

| Request                                  | Operation                                                        | Grants               | Success |
| ---------------------------------------- | ---------------------------------------------------------------- | -------------------- | ------- |
| `GET /api/processing-presets`            | List processing presets `listProcessingPresets`                  | `site:configuration` | 200     |
| `GET /api/processing-presets/{id}`       | Get processing preset `getProcessingPreset`                      | `site:configuration` | 200     |
| `POST /api/processing-presets`           | Create processing preset `createProcessingPreset`                | `site:configuration` | 201     |
| `PUT /api/processing-presets/{id}`       | Update processing preset `updateProcessingPreset`                | `site:configuration` | 200     |
| `DELETE /api/processing-presets/{id}`    | Remove processing preset `deleteProcessingPreset`                | `site:configuration` | 200     |
| `POST /api/processing-presets/from-step` | Copy a post-save step to a disabled preset `cloneProcessingStep` | `site:configuration` | 201     |

## `/api/processing-runs`

| Request                                  | Operation                                               | Grants                                                             | Success |
| ---------------------------------------- | ------------------------------------------------------- | ------------------------------------------------------------------ | ------- |
| `POST /api/processing-runs`              | Process existing images `createProcessingRun`           | `files:read` + `files:process` or `site:files` + `site:processing` | 202     |
| `GET /api/processing-runs`               | List manual processing runs `listProcessingRuns`        | `files:read` + `files:process` or `site:files` + `site:processing` | 200     |
| `GET /api/processing-runs/{id}`          | Get processing results `getProcessingRun`               | `files:read` + `files:process` or `site:files` + `site:processing` | 200     |
| `GET /api/processing-runs/{id}/preview`  | Read private processing preview `previewProcessingRun`  | `files:read` + `files:process` or `site:files` + `site:processing` | 200     |
| `POST /api/processing-runs/{id}/confirm` | Apply a previewed transformation `confirmProcessingRun` | `files:read` + `files:process` or `site:files` + `site:processing` | 202     |
| `POST /api/processing-runs/{id}/cancel`  | Cancel pending processing `cancelProcessingRun`         | `files:read` + `files:process` or `site:files` + `site:processing` | 202     |
| `POST /api/processing-runs/{id}/retry`   | Retry selected failed items `retryProcessingRun`        | `files:read` + `files:process` or `site:files` + `site:processing` | 202     |
