# API 操作索引

查看[调用示例与认证说明](./http-api.md)和[令牌授权范围](../guide/access.md#api-令牌)。完整请求与响应结构见站点的 `GET /api/openapi.json`。通过 `GET /api/auth/permissions` 查询当前凭证可用的操作。

权限列表示 Bearer 令牌所需的权限。加号表示需要同时具备。站点文件管理包含除手动处理外的个人文件权限，手动处理还需要 site:processing。会话沿用账号角色限制，写操作需携带 CSRF 令牌。资源归属、上传配置和确认字段仍然生效。

## `/api/openapi.json`

| 请求                    | 操作                           | 权限 | 成功 |
| ----------------------- | ------------------------------ | ---- | ---- |
| `GET /api/openapi.json` | 获取 OpenAPI 文档 `getOpenApi` | 公开 | 200  |

## `/api/auth`

| 请求                           | 操作                                    | 权限                 | 成功 |
| ------------------------------ | --------------------------------------- | -------------------- | ---- |
| `GET /api/auth/permissions`    | 查询当前身份及有效权限 `getPermissions` | 任意有效令牌或会话   | 200  |
| `POST /api/auth/login`         | 使用密码登录 `login`                    | 公开                 | 200  |
| `POST /api/auth/logout`        | 退出登录 `logout`                       | 仅会话               | 200  |
| `GET /api/auth/session`        | 获取会话和 CSRF 令牌 `getSession`       | 仅会话               | 200  |
| `POST /api/auth/password`      | 修改本人密码 `changePassword`           | 仅会话               | 200  |
| `PUT /api/auth/upload-default` | 设置个人默认上传配置 `setUploadDefault` | `site:configuration` | 200  |

## `/api/tokens`

| 请求                      | 操作                        | 权限   | 成功 |
| ------------------------- | --------------------------- | ------ | ---- |
| `POST /api/tokens`        | 签发 API 令牌 `createToken` | 仅会话 | 201  |
| `GET /api/tokens`         | 列出本人令牌 `listTokens`   | 仅会话 | 200  |
| `DELETE /api/tokens/{id}` | 撤销令牌 `revokeToken`      | 仅会话 | 200  |

## `/api/users`

| 请求                            | 操作                         | 权限         | 成功 |
| ------------------------------- | ---------------------------- | ------------ | ---- |
| `GET /api/users`                | 查询用户 `listUsers`         | `site:users` | 200  |
| `POST /api/users`               | 创建用户 `createUser`        | `site:users` | 201  |
| `PUT /api/users/{id}`           | 修改用户 `updateUser`        | `site:users` | 200  |
| `DELETE /api/users/{id}`        | 删除用户 `deleteUser`        | `site:users` | 200  |
| `POST /api/users/{id}/password` | 重置用户密码 `resetPassword` | `site:users` | 200  |

## `/api/client-settings`

| 请求                       | 操作                                   | 权限 | 成功 |
| -------------------------- | -------------------------------------- | ---- | ---- |
| `GET /api/client-settings` | 获取公开客户端设置 `getClientSettings` | 公开 | 200  |

## `/api/settings`

| 请求                | 操作                              | 权限            | 成功 |
| ------------------- | --------------------------------- | --------------- | ---- |
| `GET /api/settings` | 查看站点和分发设置 `getSettings`  | `site:settings` | 200  |
| `PUT /api/settings` | 保存站点和分发设置 `saveSettings` | `site:settings` | 200  |

## `/api/system`

| 请求                                    | 操作                                   | 权限              | 成功 |
| --------------------------------------- | -------------------------------------- | ----------------- | ---- |
| `GET /api/system/status`                | 查看系统状态 `getStatus`               | `site:operations` | 200  |
| `GET /api/system/statistics`            | 查看站点统计 `getStatistics`           | `site:operations` | 200  |
| `POST /api/system/cache/clear`          | 清理图片缓存 `clearCache`              | `site:operations` | 200  |
| `GET /api/system/backups`               | 列出备份 `listBackups`                 | `site:backups`    | 200  |
| `POST /api/system/backups`              | 进入维护模式并创建备份 `createBackup`  | `site:backups`    | 201  |
| `POST /api/system/backups/upload`       | 上传备份归档 `uploadBackup`            | `site:backups`    | 201  |
| `GET /api/system/backups/{id}`          | 下载备份归档 `downloadBackup`          | `site:backups`    | 200  |
| `DELETE /api/system/backups/{id}`       | 删除备份 `deleteBackup`                | `site:backups`    | 200  |
| `POST /api/system/backups/{id}/restore` | 进入维护模式并恢复备份 `restoreBackup` | `site:backups`    | 200  |

## `/api/files`

| 请求                                                  | 操作                                       | 权限                              | 成功 |
| ----------------------------------------------------- | ------------------------------------------ | --------------------------------- | ---- |
| `POST /api/files`                                     | 上传图片 `uploadFile`                      | `files:upload` 或 访客            | 201  |
| `POST /api/files/from-url`                            | 从 URL 上传 `uploadFromUrl`                | `files:upload` 或 访客            | 201  |
| `GET /api/files/owners`                               | 列出文件所有者 `listFileOwners`            | `site:files`                      | 200  |
| `GET /api/files`                                      | 查询图片 `listFiles`                       | `files:read`                      | 200  |
| `GET /api/files/by-path`                              | 按公开路径查询图片 `getFileByPath`         | `files:read`                      | 200  |
| `GET /api/files/{id}`                                 | 查看图片详情 `getFile`                     | `files:read`                      | 200  |
| `DELETE /api/files/{id}`                              | 删除图片 `deleteFile`                      | `files:delete`                    | 202  |
| `POST /api/files/{id}/replace`                        | 替换图片并保留原路径 `replaceFile`         | `files:upload` + `files:delete`   | 200  |
| `GET /api/files/{id}/thumbnail`                       | 获取缩略图 `getThumbnail`                  | `files:read`                      | 200  |
| `HEAD /api/files/{id}/thumbnail`                      | 查询缩略图响应头 `headThumbnail`           | `files:read`                      | 200  |
| `GET /api/files/{id}/preview`                         | 预览原图 `previewFile`                     | `site:files`                      | 200  |
| `HEAD /api/files/{id}/preview`                        | 查询原图响应头 `headPreview`               | `site:files`                      | 200  |
| `POST /api/files/{id}/unblock`                        | 恢复图片访问 `unblockFile`                 | `site:files`                      | 200  |
| `POST /api/files/batch-delete`                        | 批量删除图片或副本 `batchDeleteFiles`      | `files:delete`                    | 200  |
| `POST /api/files/batch-detach`                        | 批量解除关联 `batchDetachFiles`            | `site:files`                      | 200  |
| `POST /api/files/{id}/detach`                         | 解除图片关联 `detachFile`                  | `site:files`                      | 200  |
| `POST /api/files/{id}/replicas/{replicaId}/detach`    | 解除副本关联 `detachReplica`               | `site:files`                      | 200  |
| `POST /api/files/{id}/replicas/{replicaId}/terminate` | 标记副本已删除 `terminateReplica`          | `site:files`                      | 200  |
| `DELETE /api/files/{id}/replicas/{replicaId}`         | 删除副本 `deleteReplica`                   | `site:files`                      | 200  |
| `POST /api/files/batch-tags`                          | 批量调整标签 `batchTags`                   | `files:organize`                  | 200  |
| `POST /api/files/batch-collections`                   | 批量调整集合 `batchCollections`            | `files:organize`                  | 200  |
| `GET /api/files/{id}/operations`                      | 列出文件副本和后台任务 `getFileOperations` | `site:files` 或 `site:operations` | 200  |

## `/api/uploads`

| 请求                                  | 操作                            | 权限                   | 成功 |
| ------------------------------------- | ------------------------------- | ---------------------- | ---- |
| `POST /api/uploads`                   | 创建分片上传会话 `createUpload` | `files:upload` 或 访客 | 201  |
| `GET /api/uploads/{id}`               | 查询上传进度 `getUpload`        | `X-Upload-Key`         | 200  |
| `PUT /api/uploads/{id}/parts/{index}` | 上传分片 `putUploadPart`        | `X-Upload-Key`         | 200  |
| `POST /api/uploads/{id}/complete`     | 完成分片上传 `completeUpload`   | `X-Upload-Key`         | 200  |
| `DELETE /api/uploads/{id}`            | 取消分片上传 `cancelUpload`     | `X-Upload-Key`         | 200  |

## `/api/upload-profiles`

| 请求                                       | 操作                                            | 权限                                                           | 成功 |
| ------------------------------------------ | ----------------------------------------------- | -------------------------------------------------------------- | ---- |
| `GET /api/upload-profiles`                 | 列出上传配置 `listUploadProfiles`               | `files:upload` 或 `site:configuration` 或 `site:users` 或 访客 | 200  |
| `GET /api/upload-profiles/{id}/parameters` | 按步骤查看上传参数 `getUploadParameters`        | `files:upload` 或 `site:configuration`                         | 200  |
| `POST /api/upload-profiles`                | 创建上传配置 `createUploadProfile`              | `site:configuration`                                           | 201  |
| `GET /api/upload-profiles/{id}`            | 读取上传配置及路径生成器配置 `getUploadProfile` | `site:configuration`                                           | 200  |
| `PUT /api/upload-profiles/{id}`            | 更新上传配置 `updateUploadProfile`              | `site:configuration`                                           | 200  |
| `DELETE /api/upload-profiles/{id}`         | 删除上传配置 `deleteUploadProfile`              | `site:configuration`                                           | 200  |

## `/api/upload-defaults`

| 请求                       | 操作                                 | 权限                                           | 成功 |
| -------------------------- | ------------------------------------ | ---------------------------------------------- | ---- |
| `GET /api/upload-defaults` | 查看默认上传配置 `getUploadDefaults` | `files:upload` 或 `site:configuration` 或 访客 | 200  |

## `/api/site-upload-default`

| 请求                           | 操作                                        | 权限                 | 成功 |
| ------------------------------ | ------------------------------------------- | -------------------- | ---- |
| `PUT /api/site-upload-default` | 设置站点默认上传配置 `setSiteUploadDefault` | `site:configuration` | 200  |

## `/api/access-parameters`

| 请求                         | 操作                               | 权限         | 成功 |
| ---------------------------- | ---------------------------------- | ------------ | ---- |
| `GET /api/access-parameters` | 查看访问参数 `getAccessParameters` | `files:read` | 200  |

## `/api/tags`

| 请求                    | 操作                   | 权限             | 成功 |
| ----------------------- | ---------------------- | ---------------- | ---- |
| `GET /api/tags`         | 列出标签 `listTags`    | `files:read`     | 200  |
| `POST /api/tags`        | 创建标签 `createTag`   | `files:organize` | 201  |
| `PATCH /api/tags/{id}`  | 重命名标签 `updateTag` | `files:organize` | 200  |
| `DELETE /api/tags/{id}` | 删除标签 `deleteTag`   | `files:organize` | 200  |

## `/api/collections`

| 请求                           | 操作                        | 权限             | 成功 |
| ------------------------------ | --------------------------- | ---------------- | ---- |
| `GET /api/collections`         | 列出集合 `listCollections`  | `files:read`     | 200  |
| `GET /api/collections/{id}`    | 查看集合 `getCollection`    | `files:read`     | 200  |
| `POST /api/collections`        | 创建集合 `createCollection` | `files:organize` | 201  |
| `PATCH /api/collections/{id}`  | 修改集合 `updateCollection` | `files:organize` | 200  |
| `DELETE /api/collections/{id}` | 删除集合 `deleteCollection` | `files:organize` | 200  |

## `/api/marketplace`

| 请求                   | 操作                                    | 权限                            | 成功 |
| ---------------------- | --------------------------------------- | ------------------------------- | ---- |
| `GET /api/marketplace` | 获取插件和主题市场目录 `getMarketplace` | `site:plugins` 或 `site:themes` | 200  |

## `/api/plugins`

| 请求                                               | 操作                                            | 权限                                   | 成功 |
| -------------------------------------------------- | ----------------------------------------------- | -------------------------------------- | ---- |
| `GET /api/plugins`                                 | 列出已安装的插件及其声明 `listPlugins`          | `site:plugins` 或 `site:configuration` | 200  |
| `POST /api/plugins/inspect`                        | 检查并暂存插件 ZIP 包 `inspectPlugin`           | `site:plugins`                         | 200  |
| `POST /api/plugins/inspect-market`                 | 校验并暂存市场插件 `inspectMarketPlugin`        | `site:plugins`                         | 200  |
| `POST /api/plugins/install`                        | 安装已暂存且受信任的插件 `installPlugin`        | `site:plugins`                         | 201  |
| `DELETE /api/plugins/staged/{ticket}`              | 丢弃暂存的插件包 `cancelPluginInspection`       | `site:plugins`                         | 200  |
| `POST /api/plugins/{id}/versions/{version}/reload` | 重载指定版本的插件 `reloadPlugin`               | `site:plugins`                         | 200  |
| `DELETE /api/plugins/{id}/versions/{version}`      | 卸载未被引用的插件版本 `uninstallPlugin`        | `site:plugins`                         | 200  |
| `GET /api/plugins/{id}/configurations`             | 查询使用该插件的配置 `listPluginConfigurations` | `site:plugins` 或 `site:configuration` | 200  |

## `/api/plugin-configurations`

| 请求                                                   | 操作                                      | 权限                                  | 成功 |
| ------------------------------------------------------ | ----------------------------------------- | ------------------------------------- | ---- |
| `POST /api/plugin-configurations/{id}/upgrade-preview` | 预览插件配置升级 `previewPluginUpgrade`   | `site:configuration` + `site:secrets` | 200  |
| `POST /api/plugin-configurations/{id}/reveal-secret`   | 读取已保存的敏感字段 `revealPluginSecret` | `site:configuration` + `site:secrets` | 200  |

## `/api/theme`

| 请求             | 操作                                      | 权限          | 成功 |
| ---------------- | ----------------------------------------- | ------------- | ---- |
| `GET /api/theme` | 读取默认主题或指定的已启用版本 `getTheme` | 公开          | 200  |
| `PUT /api/theme` | 启用主题并将其设为默认 `activateTheme`    | `site:themes` | 200  |

## `/api/themes`

| 请求                                              | 操作                                       | 权限          | 成功 |
| ------------------------------------------------- | ------------------------------------------ | ------------- | ---- |
| `GET /api/themes`                                 | 列出已安装主题及其配置 `listThemes`        | `site:themes` | 200  |
| `POST /api/themes/inspect`                        | 检查并暂存主题 ZIP 包 `inspectTheme`       | `site:themes` | 200  |
| `POST /api/themes/inspect-market`                 | 校验并暂存市场主题 `inspectMarketTheme`    | `site:themes` | 200  |
| `POST /api/themes/install`                        | 安装已暂存且受信任的主题 `installTheme`    | `site:themes` | 201  |
| `DELETE /api/themes/staged/{ticket}`              | 丢弃暂存的主题包 `cancelThemeInspection`   | `site:themes` | 200  |
| `PUT /api/themes/{id}/versions/{version}/config`  | 保存指定版本的主题配置 `configureTheme`    | `site:themes` | 200  |
| `PUT /api/themes/{id}/versions/{version}/enabled` | 启用或停用指定版本的主题 `setThemeEnabled` | `site:themes` | 200  |
| `GET /api/themes/{id}/versions/{version}/preview` | 读取主题预览入口和配置 `previewTheme`      | `site:themes` | 200  |
| `DELETE /api/themes/{id}/versions/{version}`      | 卸载已停用的主题版本 `uninstallTheme`      | `site:themes` | 200  |

## `/api/storage-sources`

| 请求                                                    | 操作                                              | 权限                                     | 成功 |
| ------------------------------------------------------- | ------------------------------------------------- | ---------------------------------------- | ---- |
| `GET /api/storage-sources`                              | 列出存储源 `listStorageSources`                   | `site:configuration`                     | 200  |
| `POST /api/storage-sources`                             | 创建存储源 `createStorageSource`                  | `site:configuration`                     | 201  |
| `GET /api/storage-sources/{id}`                         | 读取存储源 `getStorageSource`                     | `site:configuration`                     | 200  |
| `PUT /api/storage-sources/{id}`                         | 更新存储源 `updateStorageSource`                  | `site:configuration`                     | 200  |
| `POST /api/storage-sources/{id}/reinitialize`           | 重新初始化存储源 `reinitializeStorageSource`      | `site:configuration`                     | 200  |
| `DELETE /api/storage-sources/{id}`                      | 删除未被引用的存储源 `deleteStorageSource`        | `site:configuration`                     | 200  |
| `POST /api/storage-sources/{id}/import`                 | 按页导入存储源中的已有文件 `importStorageSource`  | `site:configuration` + `site:operations` | 200  |
| `GET /api/storage-sources/{id}/cleanup-preview`         | 预览存储源副本清理范围 `previewSourceCleanup`     | `site:configuration` + `site:operations` | 200  |
| `POST /api/storage-sources/{id}/cleanups`               | 启动清理或返回正在执行的任务 `startSourceCleanup` | `site:configuration` + `site:operations` | 202  |
| `GET /api/storage-sources/{id}/cleanups/latest`         | 查询最近一次清理任务 `getLatestSourceCleanup`     | `site:configuration` + `site:operations` | 200  |
| `GET /api/storage-sources/{id}/cleanups/{jobId}`        | 查询清理进度和分页结果 `getSourceCleanup`         | `site:configuration` + `site:operations` | 200  |
| `POST /api/storage-sources/{id}/cleanups/{jobId}/retry` | 重试清理失败的项目 `retrySourceCleanup`           | `site:configuration` + `site:operations` | 202  |

## `/api/storage-groups`

| 请求                              | 操作                                      | 权限                 | 成功 |
| --------------------------------- | ----------------------------------------- | -------------------- | ---- |
| `GET /api/storage-groups`         | 列出存储组 `listStorageGroups`            | `site:configuration` | 200  |
| `POST /api/storage-groups`        | 创建存储组 `createStorageGroup`           | `site:configuration` | 201  |
| `GET /api/storage-groups/{id}`    | 读取存储组 `getStorageGroup`              | `site:configuration` | 200  |
| `PUT /api/storage-groups/{id}`    | 更新存储组 `updateStorageGroup`           | `site:configuration` | 200  |
| `DELETE /api/storage-groups/{id}` | 删除未被引用的存储组 `deleteStorageGroup` | `site:configuration` | 200  |

## `/api/pipelines`

| 请求                                 | 操作                                       | 权限                 | 成功 |
| ------------------------------------ | ------------------------------------------ | -------------------- | ---- |
| `GET /api/pipelines`                 | 列出处理链 `listPipelines`                 | `site:configuration` | 200  |
| `POST /api/pipelines`                | 创建上传或保存后处理链 `createPipeline`    | `site:configuration` | 201  |
| `GET /api/pipelines/{id}`            | 读取处理链 `getPipeline`                   | `site:configuration` | 200  |
| `PUT /api/pipelines/{id}`            | 更新处理链 `updatePipeline`                | `site:configuration` | 200  |
| `POST /api/pipelines/{id}/duplicate` | 复制处理链及其步骤配置 `duplicatePipeline` | `site:configuration` | 201  |
| `DELETE /api/pipelines/{id}`         | 删除未被引用的处理链 `deletePipeline`      | `site:configuration` | 200  |

## `/api/tasks`

| 请求                         | 操作                           | 权限              | 成功 |
| ---------------------------- | ------------------------------ | ----------------- | ---- |
| `POST /api/tasks/{id}/retry` | 重试失败的后台任务 `retryTask` | `site:operations` | 200  |

## `/api/processing-options`

| 请求                          | 操作                                     | 权限                                                               | 成功 |
| ----------------------------- | ---------------------------------------- | ------------------------------------------------------------------ | ---- |
| `GET /api/processing-options` | 列出可用处理操作 `listProcessingOptions` | `files:read` + `files:process` 或 `site:files` + `site:processing` | 200  |

## `/api/processing-presets`

| 请求                                     | 操作                                               | 权限                 | 成功 |
| ---------------------------------------- | -------------------------------------------------- | -------------------- | ---- |
| `GET /api/processing-presets`            | 查询处理预设 `listProcessingPresets`               | `site:configuration` | 200  |
| `GET /api/processing-presets/{id}`       | 读取处理预设 `getProcessingPreset`                 | `site:configuration` | 200  |
| `POST /api/processing-presets`           | 创建处理预设 `createProcessingPreset`              | `site:configuration` | 201  |
| `PUT /api/processing-presets/{id}`       | 更新处理预设 `updateProcessingPreset`              | `site:configuration` | 200  |
| `DELETE /api/processing-presets/{id}`    | 删除处理预设 `deleteProcessingPreset`              | `site:configuration` | 200  |
| `POST /api/processing-presets/from-step` | 将保存后步骤复制为停用的预设 `cloneProcessingStep` | `site:configuration` | 201  |

## `/api/processing-runs`

| 请求                                     | 操作                                    | 权限                                                               | 成功 |
| ---------------------------------------- | --------------------------------------- | ------------------------------------------------------------------ | ---- |
| `POST /api/processing-runs`              | 处理已有图片 `createProcessingRun`      | `files:read` + `files:process` 或 `site:files` + `site:processing` | 202  |
| `GET /api/processing-runs`               | 查询手动处理记录 `listProcessingRuns`   | `files:read` + `files:process` 或 `site:files` + `site:processing` | 200  |
| `GET /api/processing-runs/{id}`          | 读取处理进度与结果 `getProcessingRun`   | `files:read` + `files:process` 或 `site:files` + `site:processing` | 200  |
| `GET /api/processing-runs/{id}/preview`  | 查看私有处理预览 `previewProcessingRun` | `files:read` + `files:process` 或 `site:files` + `site:processing` | 200  |
| `POST /api/processing-runs/{id}/confirm` | 确认应用预览结果 `confirmProcessingRun` | `files:read` + `files:process` 或 `site:files` + `site:processing` | 202  |
| `POST /api/processing-runs/{id}/cancel`  | 取消待处理项目 `cancelProcessingRun`    | `files:read` + `files:process` 或 `site:files` + `site:processing` | 202  |
| `POST /api/processing-runs/{id}/retry`   | 重试选定的失败项目 `retryProcessingRun` | `files:read` + `files:process` 或 `site:files` + `site:processing` | 202  |
