import { Type as T } from "@sinclair/typebox";
import type { Contract } from "./contract";
import { str, opt, bool, ok, nullable } from "./common";
import * as schema from "./administration-schemas";

const plugins = [["site:plugins"]] as const;
const themes = [["site:themes"]] as const;
const configuration = [["site:configuration"]] as const;
const pluginInformation = [...plugins, ...configuration] as const;
const secrets = [["site:configuration", "site:secrets"]] as const;
const maintenance = [["site:configuration", "site:operations"]] as const;
const backups = [["site:backups"]] as const;

export const administration = {
  getMarketplace: {
    method: "GET",
    path: "/api/marketplace",
    access: [...plugins, ...themes],
    summary: ["Get the extension catalog", "获取插件和主题市场目录"],
    query: T.Object({
      refresh: opt(
        T.String({ description: "Set to 1 to refresh the cached catalog." }),
      ),
    }),
    response: schema.catalog,
  },
  listPlugins: {
    method: "GET",
    path: "/api/plugins",
    access: pluginInformation,
    summary: [
      "List installed plugins and their declarations",
      "列出已安装的插件及其声明",
    ],
    query: T.Object({
      status: opt(
        T.String({ description: "Set to loaded to exclude failed packages." }),
      ),
    }),
    response: T.Array(schema.plugin),
  },
  inspectPlugin: {
    method: "POST",
    path: "/api/plugins/inspect",
    access: plugins,
    summary: ["Inspect and stage a plugin ZIP", "检查并暂存插件 ZIP 包"],
    consumes: "multipart/form-data",
    body: schema.archive,
    response: schema.pluginInspection,
  },
  inspectMarketPlugin: {
    method: "POST",
    path: "/api/plugins/inspect-market",
    access: plugins,
    summary: ["Verify and stage a marketplace plugin", "校验并暂存市场插件"],
    body: schema.packageVersion,
    response: schema.pluginInspection,
  },
  installPlugin: {
    method: "POST",
    path: "/api/plugins/install",
    access: plugins,
    summary: ["Install a trusted staged plugin", "安装已暂存且受信任的插件"],
    description:
      "Installation runs plugin code on the server. Check the returned status for load failures. Existing configurations keep their current version until upgraded.",
    validation: "service",
    body: schema.install,
    status: 201,
    response: schema.plugin,
  },
  cancelPluginInspection: {
    method: "DELETE",
    path: "/api/plugins/staged/{ticket}",
    access: plugins,
    summary: ["Discard a staged plugin", "丢弃暂存的插件包"],
    response: ok,
  },
  reloadPlugin: {
    method: "POST",
    path: "/api/plugins/{id}/versions/{version}/reload",
    access: plugins,
    summary: ["Reload a plugin version", "重载指定版本的插件"],
    response: schema.plugin,
  },
  uninstallPlugin: {
    method: "DELETE",
    path: "/api/plugins/{id}/versions/{version}",
    access: plugins,
    summary: [
      "Uninstall an unreferenced plugin version",
      "卸载未被引用的插件版本",
    ],
    response: ok,
  },
  listPluginConfigurations: {
    method: "GET",
    path: "/api/plugins/{id}/configurations",
    access: pluginInformation,
    summary: ["Find configurations using a plugin", "查询使用该插件的配置"],
    description:
      "Use the configuration key as the path id for upgrade previews and secret reads.",
    response: schema.pluginUsages,
  },
  previewPluginUpgrade: {
    method: "POST",
    path: "/api/plugin-configurations/{id}/upgrade-preview",
    access: secrets,
    summary: ["Preview a configuration upgrade", "预览插件配置升级"],
    description:
      "The preview may include sensitive values. Resolve field errors before saving the returned configuration on the storage source, profile or pipeline.",
    body: T.Object({ version: str }),
    response: schema.upgradePreview,
  },
  revealPluginSecret: {
    method: "POST",
    path: "/api/plugin-configurations/{id}/reveal-secret",
    access: secrets,
    summary: ["Read a saved sensitive field", "读取已保存的敏感字段"],
    description:
      "Use the pointer from secretPresence. An unset field yields an empty object.",
    body: T.Object({
      path: T.String({ description: "JSON Pointer to the sensitive field." }),
    }),
    response: schema.revealedSecret,
  },

  getTheme: {
    method: "GET",
    path: "/api/theme",
    access: "public",
    summary: [
      "Get the active theme or an enabled version",
      "读取默认主题或指定的已启用版本",
    ],
    query: T.Object({
      theme: opt(
        T.String({ description: "Enabled theme in id@version form." }),
      ),
    }),
    response: schema.theme,
  },
  activateTheme: {
    method: "PUT",
    path: "/api/theme",
    access: themes,
    summary: ["Enable and activate a theme", "启用主题并将其设为默认"],
    description: "Send a null id to restore the built-in default theme.",
    body: T.Union([schema.packageVersion, T.Object({ id: T.Null() })]),
    response: schema.theme,
  },
  listThemes: {
    method: "GET",
    path: "/api/themes",
    access: themes,
    summary: [
      "List installed themes and saved configurations",
      "列出已安装主题及其配置",
    ],
    response: T.Array(schema.installedTheme),
  },
  inspectTheme: {
    method: "POST",
    path: "/api/themes/inspect",
    access: themes,
    summary: ["Inspect and stage a theme ZIP", "检查并暂存主题 ZIP 包"],
    consumes: "multipart/form-data",
    body: schema.archive,
    response: schema.themeInspection,
  },
  inspectMarketTheme: {
    method: "POST",
    path: "/api/themes/inspect-market",
    access: themes,
    summary: ["Verify and stage a marketplace theme", "校验并暂存市场主题"],
    body: schema.packageVersion,
    response: schema.themeInspection,
  },
  installTheme: {
    method: "POST",
    path: "/api/themes/install",
    access: themes,
    summary: ["Install a trusted staged theme", "安装已暂存且受信任的主题"],
    validation: "service",
    body: schema.install,
    status: 201,
    response: schema.installedTheme,
  },
  cancelThemeInspection: {
    method: "DELETE",
    path: "/api/themes/staged/{ticket}",
    access: themes,
    summary: ["Discard a staged theme", "丢弃暂存的主题包"],
    response: ok,
  },
  configureTheme: {
    method: "PUT",
    path: "/api/themes/{id}/versions/{version}/config",
    access: themes,
    summary: [
      "Save configuration for a theme version",
      "保存指定版本的主题配置",
    ],
    body: T.Object({ config: schema.config }),
    response: schema.installedTheme,
  },
  setThemeEnabled: {
    method: "PUT",
    path: "/api/themes/{id}/versions/{version}/enabled",
    access: themes,
    summary: ["Enable or disable a theme version", "启用或停用指定版本的主题"],
    body: T.Object({ enabled: bool }),
    response: schema.installedTheme,
  },
  previewTheme: {
    method: "GET",
    path: "/api/themes/{id}/versions/{version}/preview",
    access: themes,
    summary: [
      "Get theme preview metadata and configuration",
      "读取主题预览入口和配置",
    ],
    response: schema.theme,
  },
  uninstallTheme: {
    method: "DELETE",
    path: "/api/themes/{id}/versions/{version}",
    access: themes,
    summary: ["Uninstall a disabled theme version", "卸载已停用的主题版本"],
    response: ok,
  },

  listStorageSources: {
    method: "GET",
    path: "/api/storage-sources",
    access: configuration,
    summary: ["List storage sources", "列出存储源"],
    response: T.Array(schema.storageSource),
  },
  createStorageSource: {
    method: "POST",
    path: "/api/storage-sources",
    access: configuration,
    summary: ["Create a storage source", "创建存储源"],
    body: T.Object(schema.sourceInput),
    status: 201,
    response: schema.storageSource,
  },
  getStorageSource: {
    method: "GET",
    path: "/api/storage-sources/{id}",
    access: configuration,
    summary: ["Get a storage source", "读取存储源"],
    response: schema.storageSource,
  },
  updateStorageSource: {
    validation: "versioned",
    method: "PUT",
    path: "/api/storage-sources/{id}",
    access: configuration,
    summary: ["Update a storage source", "更新存储源"],
    body: T.Object({
      ...schema.sourceInput,
      expectedVersion: schema.expectedVersion,
    }),
    response: schema.storageSource,
  },
  reinitializeStorageSource: {
    method: "POST",
    path: "/api/storage-sources/{id}/reinitialize",
    access: configuration,
    summary: ["Reinitialize a storage source", "重新初始化存储源"],
    response: schema.storageSource,
  },
  deleteStorageSource: {
    method: "DELETE",
    path: "/api/storage-sources/{id}",
    access: configuration,
    summary: ["Delete an unreferenced storage source", "删除未被引用的存储源"],
    response: ok,
  },
  listStorageGroups: {
    method: "GET",
    path: "/api/storage-groups",
    access: configuration,
    summary: ["List storage groups", "列出存储组"],
    response: T.Array(schema.storageGroup),
  },
  createStorageGroup: {
    conflict: "InstanceUnavailable",
    method: "POST",
    path: "/api/storage-groups",
    access: configuration,
    summary: ["Create a storage group", "创建存储组"],
    body: T.Object(schema.groupInput),
    status: 201,
    response: schema.storageGroup,
  },
  getStorageGroup: {
    method: "GET",
    path: "/api/storage-groups/{id}",
    access: configuration,
    summary: ["Get a storage group", "读取存储组"],
    response: schema.storageGroup,
  },
  updateStorageGroup: {
    conflict: "ConfigurationConflict",
    validation: "versioned",
    method: "PUT",
    path: "/api/storage-groups/{id}",
    access: configuration,
    summary: ["Update a storage group", "更新存储组"],
    body: T.Object({
      ...schema.groupInput,
      expectedVersion: schema.expectedVersion,
    }),
    response: schema.storageGroup,
  },
  deleteStorageGroup: {
    method: "DELETE",
    path: "/api/storage-groups/{id}",
    access: configuration,
    summary: ["Delete an unreferenced storage group", "删除未被引用的存储组"],
    response: ok,
  },
  createUploadProfile: {
    conflict: "InstanceUnavailable",
    method: "POST",
    path: "/api/upload-profiles",
    access: configuration,
    summary: ["Create an upload profile", "创建上传配置"],
    body: T.Object(schema.profileInput),
    status: 201,
    response: schema.uploadProfile,
  },
  getUploadProfile: {
    method: "GET",
    path: "/api/upload-profiles/{id}",
    access: configuration,
    summary: [
      "Get an upload profile and its path configuration",
      "读取上传配置及路径生成器配置",
    ],
    response: schema.uploadProfile,
  },
  updateUploadProfile: {
    conflict: "ConfigurationConflict",
    validation: "versioned",
    method: "PUT",
    path: "/api/upload-profiles/{id}",
    access: configuration,
    summary: ["Update an upload profile", "更新上传配置"],
    body: T.Object({
      ...schema.profileInput,
      expectedVersion: schema.expectedVersion,
    }),
    response: schema.uploadProfile,
  },
  deleteUploadProfile: {
    method: "DELETE",
    path: "/api/upload-profiles/{id}",
    access: configuration,
    summary: ["Delete an upload profile", "删除上传配置"],
    response: ok,
  },
  listPipelines: {
    method: "GET",
    path: "/api/pipelines",
    access: configuration,
    summary: ["List processing pipelines", "列出处理链"],
    response: T.Array(schema.pipeline),
  },
  createPipeline: {
    method: "POST",
    path: "/api/pipelines",
    access: configuration,
    summary: [
      "Create an upload or post-save pipeline",
      "创建上传或保存后处理链",
    ],
    body: schema.createPipeline,
    status: 201,
    response: schema.pipeline,
  },
  getPipeline: {
    method: "GET",
    path: "/api/pipelines/{id}",
    access: configuration,
    summary: ["Get a pipeline", "读取处理链"],
    response: schema.pipeline,
  },
  updatePipeline: {
    validation: "versioned",
    method: "PUT",
    path: "/api/pipelines/{id}",
    access: configuration,
    summary: ["Update a pipeline", "更新处理链"],
    description:
      "Pipeline kind cannot change. The global access pipeline can only be updated in place.",
    body: schema.updatePipeline,
    response: schema.pipeline,
  },
  duplicatePipeline: {
    method: "POST",
    path: "/api/pipelines/{id}/duplicate",
    access: configuration,
    summary: [
      "Duplicate a pipeline and its step configurations",
      "复制处理链及其步骤配置",
    ],
    description:
      "The server copies existing step secrets internally without disclosing their values.",
    status: 201,
    response: schema.pipeline,
  },
  deletePipeline: {
    method: "DELETE",
    path: "/api/pipelines/{id}",
    access: configuration,
    summary: ["Delete an unreferenced pipeline", "删除未被引用的处理链"],
    response: ok,
  },

  importStorageSource: {
    method: "POST",
    path: "/api/storage-sources/{id}/import",
    access: maintenance,
    summary: [
      "Import one page of existing files",
      "按页导入存储源中的已有文件",
    ],
    description:
      "Pass nextCursor as cursor to continue. A null nextCursor marks the last page.",
    body: schema.importInput,
    response: schema.importResult,
  },
  previewSourceCleanup: {
    method: "GET",
    path: "/api/storage-sources/{id}/cleanup-preview",
    access: maintenance,
    summary: [
      "Preview replica cleanup for a storage source",
      "预览存储源副本清理范围",
    ],
    response: schema.cleanupPreview,
  },
  startSourceCleanup: {
    method: "POST",
    path: "/api/storage-sources/{id}/cleanups",
    access: maintenance,
    summary: [
      "Start a cleanup or return the active job",
      "启动清理或返回正在执行的任务",
    ],
    description:
      "Remove the source from storage groups first (409 SOURCE_IN_USE). The default mode deletes stored objects. Use detach to keep them. Set includeLast to false to keep the last ready replica. A 202 returns the new or already active job. Poll getSourceCleanup with its id until job.status is finished, then check counts.failed.",
    body: schema.cleanupInput,
    status: 202,
    response: schema.cleanupJob,
  },
  getLatestSourceCleanup: {
    method: "GET",
    path: "/api/storage-sources/{id}/cleanups/latest",
    access: maintenance,
    summary: ["Find the latest cleanup job", "查询最近一次清理任务"],
    response: nullable(schema.cleanupJob),
  },
  getSourceCleanup: {
    method: "GET",
    path: "/api/storage-sources/{id}/cleanups/{jobId}",
    access: maintenance,
    summary: [
      "Get cleanup progress and paginated results",
      "查询清理进度和分页结果",
    ],
    query: T.Object({
      limit: opt(T.Integer({ minimum: 1, maximum: 100, default: 25 })),
      offset: opt(T.Integer({ minimum: 0, default: 0 })),
    }),
    response: schema.cleanupDetail,
  },
  retrySourceCleanup: {
    method: "POST",
    path: "/api/storage-sources/{id}/cleanups/{jobId}/retry",
    access: maintenance,
    summary: ["Retry failed cleanup items", "重试清理失败的项目"],
    description:
      "A 202 requeues failed items. Poll getSourceCleanup for results. If another cleanup is active for this source, wait for it to finish before retrying.",
    status: 202,
    response: schema.cleanupJob,
  },
  getFileOperations: {
    method: "GET",
    path: "/api/files/{id}/operations",
    access: [["site:files"], ["site:operations"]],
    summary: [
      "List file replicas and background tasks",
      "列出文件副本和后台任务",
    ],
    response: schema.fileOperations,
  },
  retryTask: {
    method: "POST",
    path: "/api/tasks/{id}/retry",
    access: [["site:operations"]],
    summary: ["Retry a failed background task", "重试失败的后台任务"],
    description:
      "A successful response schedules a retry. Check getFileOperations for the outcome.",
    response: ok,
  },

  listBackups: {
    method: "GET",
    path: "/api/system/backups",
    access: backups,
    summary: ["List backups", "列出备份"],
    response: T.Array(schema.backup),
  },
  createBackup: {
    method: "POST",
    path: "/api/system/backups",
    access: backups,
    summary: ["Create a backup in maintenance mode", "进入维护模式并创建备份"],
    status: 201,
    response: schema.backup,
  },
  uploadBackup: {
    method: "POST",
    path: "/api/system/backups/upload",
    access: backups,
    summary: ["Upload a backup archive", "上传备份归档"],
    description: "Send the raw .tar.gz archive, up to 5 GiB.",
    consumes: "application/gzip",
    body: schema.binary,
    status: 201,
    response: schema.backup,
  },
  downloadBackup: {
    method: "GET",
    path: "/api/system/backups/{id}",
    access: backups,
    summary: ["Download a backup archive", "下载备份归档"],
    produces: "application/gzip",
    response: schema.binary,
    responseHeaders: T.Object({ "Content-Disposition": str }),
  },
  deleteBackup: {
    method: "DELETE",
    path: "/api/system/backups/{id}",
    access: backups,
    summary: ["Delete a backup", "删除备份"],
    response: ok,
  },
  restoreBackup: {
    method: "POST",
    path: "/api/system/backups/{id}/restore",
    access: backups,
    summary: ["Restore a backup in maintenance mode", "进入维护模式并恢复备份"],
    description:
      "Restoring replaces site data, clears login sessions and rolls API tokens and revocations back to the snapshot.",
    headers: T.Object({ "X-Confirm-Restore": T.Literal("restore") }),
    response: ok,
  },
} as const satisfies Record<string, Contract>;
