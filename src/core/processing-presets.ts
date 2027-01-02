import {
  equalJson,
  messageText,
  pointer,
  readPointer,
  type PluginManifest,
  type ParamsSchema,
} from "../../shared/config";
import {
  PROCESSING_PARAM_LIMIT,
  manualProcessing,
  PROCESSING_PARAM_JSON_LIMIT,
  type ProcessingOption,
  type ProcessingPreset,
  type ProcessingPresetInput,
  type ProcessingSource,
} from "../../shared/processing";
import {
  entity,
  type Instance,
  type Persistence,
  type ProcessingPresetRecord,
  type Repositories,
} from "../persistence/port";
import type { PluginManager } from "../plugins/manager";
import { AppError, Conflict, requireValue } from "./errors";
import {
  invalidParams,
  parameterMessages,
  requestParameters,
} from "./request-params";
import {
  hasFileAccess,
  hasSiteAccess,
  verifySiteAccess,
  type Identity,
} from "./auth";

export function managesProcessing(actor: Identity) {
  return (
    hasSiteAccess(actor, "site:files") &&
    hasSiteAccess(actor, "site:processing")
  );
}
function allowed(actor: Identity, kind: ProcessingOption["kind"]) {
  return (
    managesProcessing(actor) ||
    (hasFileAccess(actor, "files:process") &&
      hasFileAccess(actor, "files:read") &&
      (kind === "organize"
        ? hasFileAccess(actor, "files:organize")
        : hasFileAccess(actor, "files:delete") &&
          hasFileAccess(actor, "files:upload")))
  );
}
function exposedParameters(
  properties: NonNullable<ParamsSchema["properties"]>,
  preset?: ProcessingPresetRecord,
) {
  if (!preset) return properties;
  const fields = new Map(
    preset.enabled_params
      .filter((key) => Object.hasOwn(properties, key))
      .map((key) => ["/" + pointer(key), [key, properties[key]!] as const]),
  );
  // A hidden field can itself control another field, in either declaration order.
  let size: number;
  do {
    size = fields.size;
    for (const [path, [key, field]] of fields) {
      const ui = field["x-ui"];
      if (!ui?.visibleWhen || fields.has(ui.visibleWhen.path)) continue;
      const { visibleWhen, ...hint } = ui;
      const fixed = readPointer(preset.params_json, visibleWhen.path);
      if (equalJson(fixed, visibleWhen.equals))
        fields.set(path, [key, { ...field, "x-ui": hint }]);
      else fields.delete(path);
    }
  } while (fields.size < size);
  return Object.fromEntries(fields.values());
}
export function checkParamSize(
  values: ProcessingPreset["defaultParams"],
  path = "/params",
) {
  const keys = Object.keys(values);
  if (keys.length > PROCESSING_PARAM_LIMIT)
    throw invalidParams(
      `Processing parameters exceed ${PROCESSING_PARAM_LIMIT} keys`,
      path,
    );
  if (JSON.stringify(values).length > PROCESSING_PARAM_JSON_LIMIT)
    throw invalidParams(
      `Serialized processing parameters exceed ${PROCESSING_PARAM_JSON_LIMIT} UTF-16 code units`,
      path,
    );
  return keys;
}
export function validateParams(
  schema: ParamsSchema | undefined,
  values: ProcessingPreset["defaultParams"],
  path = "/params",
) {
  const keys = checkParamSize(values, path);
  const unknown = keys.find(
    (key) => !Object.hasOwn(schema?.properties ?? {}, key),
  );
  if (unknown !== undefined)
    throw invalidParams(
      "Unknown or disabled processing parameters",
      path + "/" + pointer(unknown),
    );
  requestParameters(schema, keys, values, "body", path);
}
export const changed = () =>
  new AppError("PROCESSING_CHANGED", "The image or preset changed", 409);

export class ProcessingPresets {
  constructor(
    private db: Persistence,
    private plugins: PluginManager,
  ) {}
  private view(
    record: ProcessingPresetRecord,
    instance: Instance,
  ): ProcessingPreset {
    return {
      id: record.id,
      name: record.name,
      configVersion: record.config_version,
      enabled: record.enabled,
      allowMembers: record.allow_members,
      dailyLimit: record.daily_limit,
      enabledParams: record.enabled_params,
      defaultParams: record.params_json,
      plugin: this.plugins.configurationView(instance),
    };
  }
  list() {
    return this.db.read(async (r) => {
      const presets = await r.processingPresets();
      const instances = new Map(
        (await r.instances(presets.map((p) => p.plugin_instance_id))).map(
          (i) => [i.id, i],
        ),
      );
      return presets.map((p) =>
        this.view(p, requireValue(instances.get(p.plugin_instance_id))),
      );
    });
  }
  get(id: string) {
    return this.db.read(async (r) => {
      const p = requireValue(await r.processingPreset(id));
      return this.view(p, requireValue(await r.instance(p.plugin_instance_id)));
    });
  }
  async save(actor: Identity, input: ProcessingPresetInput, id?: string) {
    return this.plugins.exclusive(async () => {
      const p = id
        ? requireValue(await this.db.read((r) => r.processingPreset(id)))
        : undefined;
      if (p && p.config_version !== input.expectedVersion) throw new Conflict();
      const key = input.plugin.key;
      if (key !== undefined && key !== p?.plugin_instance_id)
        throw new AppError("INVALID_INPUT", "Foreign plugin configuration");
      const prepared = await this.plugins.prepare({
        id: key,
        expectedVersion: key
          ? (await this.db.read((r) => r.instance(key)))?.config_version
          : undefined,
        pluginId: input.plugin.pluginId,
        version: input.plugin.version,
        config: input.plugin.config,
        secretEdits: input.plugin.secretEdits,
        upgrade: input.plugin.upgrade,
        stage: "post_save",
        name: input.name.trim(),
      });
      return this.persist(actor, input, prepared, p);
    });
  }
  async clone(
    actor: Identity,
    pipelineId: string,
    stepId: string,
    name: string,
  ) {
    return this.plugins.exclusive(async () => {
      const instance = await this.db.read(async (r) => {
        if ((await r.pipeline(pipelineId))?.kind !== "post_save")
          throw new AppError("INVALID_INPUT", "Expected post-save pipeline");
        return requireValue(
          (await r.steps(pipelineId)).find(
            (s) => s.plugin_instance_id === stepId || s.id === stepId,
          ),
        ).plugin_instance_id;
      });
      const prepared = await this.plugins.prepareCopy(instance);
      return this.persist(
        actor,
        {
          name,
          enabled: false,
          allowMembers: false,
          dailyLimit: null,
          enabledParams: [],
          defaultParams: {},
        },
        prepared,
      );
    });
  }
  private async persist(
    actor: Identity,
    input: Omit<ProcessingPresetInput, "plugin">,
    prepared: Awaited<ReturnType<PluginManager["prepare"]>>,
    old?: ProcessingPresetRecord,
  ) {
    const manual = manualProcessing(this.plugins.definition(prepared.record));
    const name = input.name.trim();
    if (
      !manual ||
      !name ||
      (manual.external && input.allowMembers && !input.dailyLimit) ||
      input.enabledParams.some(
        (k) => !Object.hasOwn(manual.paramsSchema?.properties ?? {}, k),
      )
    )
      throw new AppError(
        "CONFIG_INVALID",
        "Invalid preset, parameters or member call limit",
      );
    validateParams(manual.paramsSchema, input.defaultParams, "/defaultParams");
    prepared.record.name = name;
    const p: ProcessingPresetRecord = {
      ...(old ?? entity()),
      name,
      updated_at: Date.now(),
      config_version: (old?.config_version ?? 0) + 1,
      plugin_instance_id: prepared.record.id,
      enabled: input.enabled,
      allow_members: input.allowMembers,
      daily_limit: input.dailyLimit,
      enabled_params: input.enabledParams,
      params_json: input.defaultParams,
    };
    const removed =
      old && old.plugin_instance_id !== p.plugin_instance_id
        ? old.plugin_instance_id
        : null;
    await this.db.transaction(async (r) => {
      await verifySiteAccess(r, actor, "site:configuration");
      await this.plugins.persistPrepared(r, prepared);
      await r.saveProcessingPreset(p, old?.config_version);
      if (removed) await r.deleteInstance(removed);
    });
    if (removed) await this.plugins.retire(removed);
    await this.plugins.activate(p.plugin_instance_id);
    return this.get(p.id);
  }
  async delete(actor: Identity, id: string) {
    await this.plugins.exclusive(async () => {
      const instance = await this.db.transaction(async (r) => {
        await verifySiteAccess(r, actor, "site:configuration");
        const p = requireValue(await r.processingPreset(id));
        await r.deleteProcessingPreset(id);
        await r.deleteInstance(p.plugin_instance_id);
        return p.plugin_instance_id;
      });
      await this.plugins.retire(instance);
    });
  }
  private option(
    actor: Identity,
    manifest: PluginManifest,
    preset?: ProcessingPresetRecord,
  ): ProcessingOption | undefined {
    const manual = manualProcessing(manifest);
    if (!manual || !allowed(actor, manual.kind)) return;
    if (preset) {
      if (
        !preset.enabled ||
        (!preset.allow_members && !managesProcessing(actor)) ||
        !this.plugins.isReady(preset.plugin_instance_id)
      )
        return;
    } else if (!manual.direct || manual.external || !managesProcessing(actor))
      return;
    const exposed = exposedParameters(
      manual.paramsSchema?.properties ?? {},
      preset,
    );
    return {
      source: preset
        ? {
            type: "preset",
            presetId: preset.id,
            configVersion: preset.config_version,
          }
        : { type: "plugin", pluginId: manifest.id, version: manifest.version },
      name:
        preset?.name ??
        messageText(manifest, manifest.defaultLocale, "package.name"),
      pluginId: manifest.id,
      version: manifest.version,
      kind: manual.kind,
      external: manual.external,
      paramsSchema: {
        type: "object",
        properties: exposed,
        additionalProperties: false,
      },
      defaultParams: Object.fromEntries(
        Object.entries(preset?.params_json ?? {}).filter(([k]) =>
          Object.hasOwn(exposed, k),
        ),
      ),
      defaultLocale: manifest.defaultLocale,
      messages: parameterMessages(manifest.messages, exposed),
    };
  }
  async options(actor: Identity) {
    const options: ProcessingOption[] = [];
    if (managesProcessing(actor)) {
      for (const { manifest } of this.plugins.manifestsView()) {
        const option = this.option(actor, manifest);
        if (!option) continue;
        try {
          await this.plugins.directConfiguration(manifest.id, manifest.version);
        } catch (error) {
          if (!(error instanceof AppError))
            console.warn(
              JSON.stringify({
                event: "processing_option_unavailable",
                pluginId: manifest.id,
                version: manifest.version,
              }),
            );
          continue;
        }
        options.push(option);
      }
    }
    return this.db.read(async (r) => {
      const presets = await r.processingPresets();
      const instances = new Map(
        (await r.instances(presets.map((p) => p.plugin_instance_id))).map(
          (i) => [i.id, i],
        ),
      );
      for (const p of presets) {
        const instance = instances.get(p.plugin_instance_id);
        if (!instance || !this.plugins.isReady(instance.id)) continue;
        const option = this.option(actor, this.plugins.definition(instance), p);
        if (option) options.push(option);
      }
      return options;
    });
  }
  async resolve(r: Repositories, actor: Identity, source: ProcessingSource) {
    let preset: ProcessingPresetRecord | undefined, manifest: PluginManifest;
    if (source.type === "preset") {
      preset = requireValue(await r.processingPreset(source.presetId));
      if (preset.config_version !== source.configVersion) throw changed();
      manifest = this.plugins.definition(
        requireValue(await r.instance(preset.plugin_instance_id)),
      );
    } else
      manifest = this.plugins.definition({
        plugin_id: source.pluginId,
        plugin_version: source.version,
      });
    const option = this.option(actor, manifest, preset);
    if (!option)
      throw new AppError("FORBIDDEN", "Processing option unavailable", 403);
    return { option, preset };
  }
}
