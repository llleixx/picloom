import type { Static } from "@sinclair/typebox";
import type * as schemas from "./contracts/administration-schemas";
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

export type PackageView = Static<typeof schemas.plugin>;
export type PluginUsage = Static<typeof schemas.pluginUsages>[number];
export type ThemeView = Static<typeof schemas.theme>;
export type InstalledTheme = Static<typeof schemas.installedTheme>;

export type PackageInspection<M = PluginManifest> = Omit<
  Static<typeof schemas.pluginInspection>,
  "manifest"
> & {
  manifest: M;
};

export type SecretEdit = Static<typeof schemas.secretEdit>;
export type UpgradeIntent = Static<typeof schemas.upgrade>;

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

export type InstanceView = Omit<
  Static<typeof schemas.storageSource>,
  "kind"
> & {
  kind: PluginKind;
};

export interface PipelineStep {
  instanceId: string;
  onNotApplicable?: "skip" | "abort";
}

export type GroupView = Static<typeof schemas.storageGroup>;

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

export type RegistryCatalog = Static<typeof schemas.catalog>;
export type RegistryPackage = RegistryCatalog["packages"][number];
export type RegistryPackageBase = Pick<RegistryPackage, keyof RegistryPackage>;
export type RegistryPluginPackage = Extract<
  RegistryPackage,
  { type: "plugin" }
>;
export type RegistryThemePackage = Extract<RegistryPackage, { type: "theme" }>;
