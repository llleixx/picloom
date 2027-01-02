import { Type as T, type Static } from "@sinclair/typebox";
import type { ApiOutput } from "../../../shared/api-contract";
import type { Json, PackageView, PluginUsage } from "../../../shared/config";
import { choices } from "../../../shared/contracts/common";
import { isPluginUpgradeTarget } from "../../../shared/plugin-versions";
import { AppError, Conflict, requireValue } from "../../core/errors";
import { tool, result, type Api } from "../tool";
import { mergeSettings } from "./extensions";

const required = T.String({ minLength: 1, maxLength: 128 });
const input = T.Object(
  {
    pluginId: required,
    keys: T.Array(required, { minItems: 1, maxItems: 100, uniqueItems: true }),
    targetVersion: required,
    fixes: T.Optional(
      T.Record(T.String(), T.Record(T.String(), T.Unsafe<Json>({})), {
        description:
          'Changes to ordinary configuration fields by instance key, e.g. {"key":{"region":"eu"}}. Never send secrets.',
      }),
    ),
  },
  { additionalProperties: false },
);
type Input = Static<typeof input>;
const outcome = T.Object({
  key: required,
  ownerId: T.Optional(T.String()),
  ownerType: T.Optional(choices(["source", "profile", "pipeline", "preset"])),
  status: choices(["updated", "unchanged", "initialization_failed", "failed"]),
  fromVersion: T.Optional(T.String()),
  targetVersion: T.Optional(T.String()),
  version: T.Optional(T.String()),
  ready: T.Optional(T.Boolean()),
  code: T.Optional(T.String()),
  fields: T.Optional(T.Array(T.String())),
  next: T.Optional(T.String()),
});
type Outcome = Static<typeof outcome>;
type Upgrade = ApiOutput<"previewPluginUpgrade">["configuration"];
type Changes = Map<string, Upgrade>;
type Node = Pick<
  ApiOutput<"getUploadProfile">["path"],
  "key" | "version" | "pluginId" | "ready" | "errorCode"
> & { params?: string[] };

// The owner version protects the whole edit. The upgrade intent inside each
// preview separately protects the plugin instance and its migrated secrets.
async function readOwner(api: Api, { ownerId: id, ownerType }: PluginUsage) {
  const params = { id };
  switch (ownerType) {
    case "source": {
      const { data } = await api.call("getStorageSource", { params });
      const { name, maxStorageBytes, configVersion: expectedVersion } = data;
      return {
        nodes: [{ ...data, key: id }],
        async save(changes: Changes) {
          const { data: saved } = await api.call("updateStorageSource", {
            params,
            body: {
              ...requireValue(changes.get(id)),
              name,
              maxStorageBytes,
              expectedVersion,
            },
          });
          return [{ ...saved, key: saved.id }];
        },
      };
    }
    case "profile": {
      const { data } = await api.call("getUploadProfile", { params });
      const { path, configVersion: expectedVersion, id: _, ...fields } = data;
      return {
        nodes: [path],
        async save(changes: Changes) {
          const { data: saved } = await api.call("updateUploadProfile", {
            params,
            body: {
              ...fields,
              path: requireValue(changes.get(path.key)),
              expectedVersion,
            },
          });
          return [saved.path];
        },
      };
    }
    case "preset": {
      const { data } = await api.call("getProcessingPreset", { params });
      const { plugin, configVersion: expectedVersion, id: _, ...fields } = data;
      const exposed = [
        ...new Set([
          ...fields.enabledParams,
          ...Object.keys(fields.defaultParams),
        ]),
      ];
      return {
        nodes: [{ ...plugin, params: exposed }],
        async save(changes: Changes) {
          const { data: saved } = await api.call("updateProcessingPreset", {
            params,
            body: {
              ...fields,
              plugin: requireValue(changes.get(plugin.key)),
              expectedVersion,
            },
          });
          return [saved.plugin];
        },
      };
    }
    case "pipeline": {
      const { data } = await api.call("getPipeline", { params });
      const { name, kind, steps, configVersion: expectedVersion } = data;
      return {
        nodes: steps.map((s) => ({ ...s, params: s.enabledParams })),
        async save(changes: Changes) {
          const updated = steps.map(
            ({ key, pluginId, version, config, enabledParams }) => ({
              ...(changes.get(key) ?? { key, pluginId, version, config }),
              enabledParams,
            }),
          );
          const body =
            kind === "post_save"
              ? { kind, name, steps: updated, expectedVersion }
              : {
                  kind,
                  name,
                  expectedVersion,
                  steps: updated.map((s, i) => ({
                    ...s,
                    onNotApplicable: requireValue(steps[i]?.onNotApplicable),
                  })),
                };
          return (await api.call("updatePipeline", { params, body })).data
            .steps;
        },
      };
    }
  }
}

async function migrate(
  api: Api,
  usage: PluginUsage,
  node: Node,
  target: PackageView,
  fixes: Input["fixes"],
) {
  const { key, stage, ownerType } = usage;
  const { manifest, version } = target;
  if (!isPluginUpgradeTarget(target, usage))
    throw new AppError(
      "PLUGIN_UPGRADE_UNSUPPORTED",
      "Choose a newer compatible version of this plugin",
    );
  const {
    data: { configuration, fields },
  } = await api.call("previewPluginUpgrade", {
    params: { id: key },
    body: { version },
  });
  if (
    configuration.key !== key ||
    configuration.pluginId !== target.id ||
    configuration.version !== version ||
    configuration.upgrade.fromVersion !== node.version
  )
    throw new Conflict();
  const descriptor =
    manifest.kind === "processor" ? stage && manifest.stages[stage] : manifest;
  if (!descriptor)
    throw new AppError("UNSUPPORTED_STAGE", "Target stage unavailable");
  if (manifest.kind === "processor" && stage) {
    const stageManifest = manifest.stages[stage];
    const schema =
      ownerType === "preset"
        ? stageManifest?.manual?.paramsSchema
        : stageManifest?.paramsSchema;
    const removed = node.params?.filter(
      (k) => !Object.hasOwn(schema?.properties ?? {}, k),
    );
    if (removed?.length)
      throw new AppError(
        "PARAMETERS_REMOVED",
        "Target no longer accepts configured parameters",
        400,
        removed.map((path) => ({ path, message: "Removed" })),
      );
  }
  const edits = fixes && Object.hasOwn(fixes, key) ? fixes[key] : undefined;
  if (edits)
    configuration.config = mergeSettings(
      descriptor.configSchema,
      configuration.config,
      edits,
    );
  else if (fields.length)
    throw new AppError(
      "CONFIG_INVALID",
      "Correct fields and retry",
      400,
      fields,
    );
  return configuration;
}

function failed(key: string, error: unknown): Outcome {
  const { code, fields } =
    error instanceof AppError
      ? error
      : new AppError("INTERNAL", "Upgrade failed");
  return {
    key,
    status: "failed",
    code,
    fields: fields?.slice(0, 12).map((f) => f.path.slice(0, 256)),
    next:
      code === "CONFLICT"
        ? "Read references again and retry."
        : code === "PLUGIN_UPGRADE_UNSUPPORTED"
          ? "Choose a newer external version supporting this reference in list_extensions."
          : code === "PARAMETERS_REMOVED"
            ? "Review exposed parameters and defaults on the owner."
            : fields?.length
              ? "Correct ordinary fields in fixes or update secrets in Picloom."
              : "Check this reference and target version.",
  };
}

function checked(
  key: string,
  node: Node | undefined,
  version: string,
  changed: boolean,
): Outcome {
  if (!node || node.version !== version) return failed(key, new Conflict());
  return {
    key,
    version: node.version,
    ready: node.ready,
    status: node.ready
      ? changed
        ? "updated"
        : "unchanged"
      : "initialization_failed",
    ...(!node.ready
      ? {
          code: node.errorCode ?? "NOT_READY",
          next: "The version is saved. Resolve initialization in Picloom.",
        }
      : {}),
  };
}

async function upgradeOwner(
  api: Api,
  group: PluginUsage[],
  target: PackageView,
  fixes: Input["fixes"],
  outcomes: Map<string, Outcome>,
) {
  try {
    const owner = await readOwner(api, group[0]!);
    const changes: Changes = new Map();
    for (const usage of group) {
      const { key } = usage;
      try {
        const node = owner.nodes.find((n) => n.key === key);
        if (
          !node ||
          node.version !== usage.version ||
          node.pluginId !== target.id
        )
          throw new Conflict();
        if (node.version === target.version)
          outcomes.set(key, checked(key, node, target.version, false));
        else changes.set(key, await migrate(api, usage, node, target, fixes));
      } catch (error) {
        outcomes.set(key, failed(key, error));
      }
    }
    if (!changes.size) return;
    const saved = await owner.save(changes);
    for (const { key } of group) {
      if (outcomes.get(key)?.status === "failed") continue;
      outcomes.set(
        key,
        checked(
          key,
          saved.find((n) => n.key === key),
          target.version,
          changes.has(key),
        ),
      );
    }
  } catch (error) {
    for (const { key } of group)
      if (!outcomes.has(key)) outcomes.set(key, failed(key, error));
  }
}

export const upgradeTools = [
  tool({
    name: "upgrade_plugin_config",
    description:
      "Migrate selected configuration keys from list_extensions detail=references to a loaded version. Saves once per owner. Retry failed keys only. Never send secrets.",
    zh: "切换选中的插件引用。按所属对象合并保存，分别报告实际版本与初始化状态。仅通过 fixes 补充普通配置。",
    readOnly: false,
    operations: [
      "listPlugins",
      "listPluginConfigurations",
      "previewPluginUpgrade",
      "getStorageSource",
      "updateStorageSource",
      "getUploadProfile",
      "updateUploadProfile",
      "getPipeline",
      "updatePipeline",
      "getProcessingPreset",
      "updateProcessingPreset",
    ],
    input,
    output: T.Object({
      pluginId: required,
      targetVersion: required,
      requestId: T.Optional(T.String()),
      results: T.Array(outcome),
    }),
    async run(api, { pluginId, keys, targetVersion, fixes }) {
      if (Object.keys(fixes ?? {}).some((key) => !keys.includes(key)))
        throw new AppError(
          "INVALID_INPUT",
          "Supply fixes only for selected keys",
        );
      const plugins = (await api.call("listPlugins", {})).data;
      const target = requireValue(
        plugins.find((p) => p.id === pluginId && p.version === targetVersion),
      );
      if (target.status !== "loaded")
        throw new AppError(
          "PACKAGE_LOAD_FAILED",
          "Reload the target before migrating",
        );
      const refs = (
        await api.call("listPluginConfigurations", { params: { id: pluginId } })
      ).data;
      const usages = new Map(refs.map((u) => [u.key, u]));
      const groups = new Map<string, PluginUsage[]>();
      for (const key of keys) {
        const ref = usages.get(key);
        if (!ref) continue;
        const id = ref.ownerType + ":" + ref.ownerId;
        if (!groups.has(id)) groups.set(id, []);
        groups.get(id)!.push(ref);
      }
      const outcomes = new Map<string, Outcome>();
      for (const group of groups.values())
        await upgradeOwner(api, group, target, fixes, outcomes);
      const results = keys.map((key) => {
        const ref = usages.get(key);
        return {
          ...(outcomes.get(key) ??
            failed(key, new AppError("NOT_FOUND", "Unknown configuration"))),
          fromVersion: ref?.version,
          targetVersion,
          ownerId: ref?.ownerId,
          ownerType: ref?.ownerType,
        };
      });
      return {
        ...result({ pluginId, targetVersion, results }),
        isError: results.every((item) => !item.ready),
        partial: results.some((item) => !item.ready),
      };
    },
  }),
];
