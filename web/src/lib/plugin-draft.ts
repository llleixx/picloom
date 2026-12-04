import {
  initialConfig,
  type ConfiguredStep,
  type PackageView,
  type PipelineKind,
  type PluginManifest,
  type StageManifest,
} from "../../../shared/config";

export function stageManifestFrom(
  manifest: PluginManifest,
  stage?: PipelineKind,
): StageManifest | undefined {
  if (manifest.kind === "processor") {
    return stage ? manifest.stages?.[stage] : undefined;
  }
  if (!manifest.configSchema || manifest.configSchemaVersion === undefined) {
    return undefined;
  }
  return {
    configSchemaVersion: manifest.configSchemaVersion,
    configSchema: manifest.configSchema,
  };
}

/** Synchronously create a draft configuration from an already-loaded PackageView. */
export function createPluginDraft(
  pkg: Pick<PackageView, "id" | "version" | "manifest">,
  stage?: PipelineKind,
): ConfiguredStep {
  const description = stageManifestFrom(pkg.manifest, stage);
  if (!description?.configSchema) throw new Error("Unsupported stage");
  return {
    pluginId: pkg.id,
    version: pkg.version,
    config: initialConfig(description.configSchema),
  };
}
