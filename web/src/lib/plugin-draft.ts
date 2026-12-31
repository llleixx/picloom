import { ApiError, callApi } from "./api";
import {
  initialConfig,
  type ConfiguredStep,
  type PackageView,
  type PipelineKind,
  type PipelineView,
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

/** Both the pipeline editor and the plugin upgrade dialog save the entire pipeline. */
export function savePipeline({
  id,
  name,
  kind,
  steps,
  configVersion,
}: PipelineView) {
  const body =
    kind === "post_save"
      ? {
          name,
          kind,
          steps: steps.map(({ onNotApplicable: _behavior, ...step }) => step),
        }
      : {
          name,
          kind,
          steps: steps.map((step) => {
            if (!step.onNotApplicable) throw new ApiError("INVALID_INPUT", "");
            return { ...step, onNotApplicable: step.onNotApplicable };
          }),
        };
  if (id)
    return callApi("updatePipeline", {
      params: { id },
      body: { ...body, expectedVersion: configVersion },
    });
  if (body.kind === "access") throw new ApiError("INVALID_INPUT", "");
  return callApi("createPipeline", {
    body:
      body.kind === "post_save"
        ? body
        : { name, kind: body.kind, steps: body.steps },
  });
}
