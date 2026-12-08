import {
  assetPath,
  assertSchema,
  cloneJson,
  DeclarationError,
  equalJson,
  fieldText,
  formatMessage,
  initialConfig,
  initialValue,
  isCanonicalLocale,
  localizePackage,
  messageText,
  pointer,
  readPointer,
  resolveLocalizedValue,
  sameParameterConstraints,
  sameParameterDefault,
  schemaEntries,
  schemaNodes,
  schemaOrEmpty,
  sensitivePaths,
  themeAssetUrl,
  writePointer,
  type Config,
  type ConfigSchema,
  type FieldHint,
  type FieldSchema,
  type Json,
  type LocalizedPackage,
  type MessageCatalog,
  type PackageLocalization,
  type ParamsSchema,
  type PluginKind,
  type PluginManifest,
  type Schema,
  type Stage,
  type StageManifest,
  type ThemeManifest,
  type ThemePage,
} from "@picloom/package-rules";
import type { PluginErrorCode } from "@picloom/plugin-sdk";

export {
  assetPath,
  assertSchema,
  cloneJson,
  DeclarationError,
  equalJson,
  fieldText,
  formatMessage,
  initialConfig,
  initialValue,
  isCanonicalLocale,
  localizePackage,
  localizePackage as localizePlugin,
  messageText,
  pointer,
  readPointer,
  resolveLocalizedValue,
  sameParameterConstraints,
  sameParameterDefault,
  schemaEntries,
  schemaNodes,
  schemaOrEmpty,
  sensitivePaths,
  themeAssetUrl,
  writePointer,
  type Config,
  type ConfigSchema,
  type FieldHint,
  type FieldSchema,
  type Json,
  type LocalizedPackage,
  type MessageCatalog,
  type PackageLocalization,
  type ParamsSchema,
  type PluginKind,
  type PluginManifest,
  type Schema,
  type StageManifest,
  type ThemeManifest,
};

export type PipelineKind = Stage;

export interface InitError {
  code: PluginErrorCode;
  message?: string;
}

export interface PackageView extends PackageLocalization {
  id: string;
  version: string;
  kind: PluginKind;
  author?: string;
  supportedStages?: PipelineKind[];
  manifest: PluginManifest;
  source: "builtin" | "external";
  status: "loaded" | "failed";
  error: string | null;
  canUninstall: boolean;
  instances: Array<{ id: string; name: string }>;
}

export interface PluginUsage {
  key: string;
  version: string;
  ownerType: "source" | "profile" | "pipeline";
  ownerId: string;
  name: string;
  stage?: PipelineKind;
  stepIndex?: number;
}

export interface ThemeView {
  manifest: ThemeManifest;
  config: Config;
  baseUrl: string;
  source: "builtin" | "external";
}

export interface InstalledTheme extends ThemeView {
  status: "loaded" | "failed";
  error: string | null;
  compatible: boolean;
  enabled: boolean;
  active: boolean;
  canUninstall: boolean;
}

export interface PackageInspection<M = PluginManifest> {
  ticket: string;
  manifest: M;
  fileCount: number;
  expandedBytes: number;
}

export interface SecretEdit {
  action: "preserve" | "replace" | "clear";
  value?: Json;
}

export interface UpgradeIntent {
  fromVersion: string;
  configVersion: number;
}

export interface UpgradePreview {
  configuration: PluginConfiguration;
  fields: Array<{ path: string; message: string }>;
}

export interface PluginConfiguration {
  upgrade?: UpgradeIntent;
  key?: string;
  pluginId: string;
  version: string;
  config: Config;
  secretEdits?: Record<string, SecretEdit>;
  secretPresence?: Record<string, boolean>;
  ready?: boolean;
  error?: string | null;
  errorCode?: PluginErrorCode | null;
}

export interface ConfiguredStep extends PluginConfiguration {
  enabledParams?: string[];
  onNotApplicable?: "skip" | "abort";
}

export type ProfileEditor = Omit<ProfileView, "pathInstanceId"> & {
  path: PluginConfiguration;
};

export interface PipelineView {
  id: string;
  name: string;
  kind: PipelineKind;
  configVersion: number;
  steps: ConfiguredStep[];
  references: Reference[];
}

export type PipelineInput = Pick<PipelineView, "name" | "kind" | "steps"> & {
  expectedVersion?: number;
};

export interface Reference {
  type: string;
  id: string;
  name: string;
}

export interface InstanceView {
  maxStorageBytes: number | null;
  usedStorageBytes: number;
  canImport: boolean;
  maxFileBytes?: number;
  replicaCount: number;
  id: string;
  pluginId: string;
  version: string;
  kind: PluginKind;
  name: string;
  config: Config;
  configVersion: number;
  ready: boolean;
  error: string | null;
  errorCode: PluginErrorCode | null;
  secretPresence: Record<string, boolean>;
  references: Reference[];
}

export interface PipelineStep {
  instanceId: string;
  onNotApplicable?: "skip" | "abort";
}

export interface GroupView {
  id: string;
  name: string;
  selectionStrategy: "priority" | "weighted_random";
  replicaCount: number;
  configVersion: number;
  members: Array<{ instanceId: string; weight: number }>;
}

export interface ProfileView {
  id: string;
  name: string;
  publicPrefix: string;
  pathInstanceId: string;
  storageGroupId: string;
  enabled: boolean;
  allowGuestUpload?: boolean;
  configVersion: number;
  maxUploadBytes: number | null;
  allowedMimeTypes: string[];
  uploadPipelineId: string | null;
  postSavePipelineId: string | null;
}

export type GroupInput = Omit<GroupView, "id" | "configVersion"> & {
  expectedVersion?: number;
};

export type ProfileInput = Omit<ProfileView, "id" | "configVersion"> & {
  expectedVersion?: number;
};

export interface OperationsView {
  replicas: Array<{
    id: string;
    instanceId: string;
    instanceDeleted: boolean;
    name: string;
    status: string;
  }>;
  tasks: Array<{
    id: string;
    kind: string;
    status: string;
    attempts: number;
    retryError?: string | null;
    replicaId?: string | null;
    error: string | null;
    failedStep?: { id: string; name: string };
    pipelineId: string | null;
  }>;
}

export interface AccessParameterGroup extends PackageLocalization {
  id: string;
  plugin: { id: string };
  paramsSchema: ParamsSchema;
}

export interface RegistryPackageBase extends PackageLocalization {
  type: "plugin" | "theme";
  id: string;
  version: string;
  apiVersion: 1;
  publisher: "official" | "community";
  author?: string;
  repo: string;
  downloadUrl: string;
  sha256: string;
  size: number;
  publishedAt?: string;
}

export type RegistryPluginPackage = RegistryPackageBase & {
  type: "plugin";
  kind: PluginKind;
  supportedStages?: Stage[];
};

export type RegistryThemePackage = RegistryPackageBase & {
  type: "theme";
  pages: ThemePage[];
  previewUrl?: string;
};

export type RegistryPackage = RegistryPluginPackage | RegistryThemePackage;

export interface RegistryCatalog {
  format: 1;
  generatedAt: string;
  packages: RegistryPackage[];
}
