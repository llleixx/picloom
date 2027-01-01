import {
  Type as T,
  type TSchema,
  type TObject,
  type Static,
} from "@sinclair/typebox";
import { pluginErrorCodes } from "@picloom/plugin-sdk";
import type {
  ConfigSchema,
  Json,
  ParamsSchema,
  ThemeManifest,
} from "@picloom/package-rules";
import { importMimeTypes } from "../import";
import {
  str,
  strings,
  choices,
  opt,
  bool,
  int,
  nullable,
  organization,
} from "./common";

const nullableText = nullable(str);
const sizeLimit = nullable(T.Integer({ minimum: 1 }));
const count = T.Integer({ minimum: 0 });
const name = T.String({ minLength: 1, maxLength: 100 });
const reference = T.Object({ type: str, id: str, name: str });
const versioned = { id: str, configVersion: int };
export const expectedVersion = T.Integer({
  description:
    "Use configVersion from the last read. On HTTP 409, check error.code before retrying.",
});

// The package protocol owns the recursive schemas and the host validates
// each extension's config against its declaration at run time.
const json = T.Unsafe<Json>({});
export const config = T.Record(str, json, {
  description:
    "Supply the complete configuration according to the package's configSchema.",
});
const declaration = <S>() =>
  T.Unsafe<S>({
    type: "object",
    required: ["type"],
    properties: {
      type: { const: "object" },
      properties: { type: "object", additionalProperties: { type: "object" } },
    },
    additionalProperties: true,
  });
const localization = {
  defaultLocale: str,
  messages: T.Record(str, T.Record(str, str)),
};
export const packageVersion = T.Object({ id: str, version: str });
const packageInfo = {
  ...packageVersion.properties,
  ...localization,
  author: opt(str),
};
const metadata = { ...packageInfo, apiVersion: T.Literal(1) };
const kind = choices(["path", "storage", "processor"]);
const stage = choices(["upload", "access", "post_save"]);
const registryPackage = {
  ...metadata,
  publisher: choices(["official", "community"]),
  repo: str,
  downloadUrl: str,
  sha256: str,
  size: count,
  publishedAt: opt(str),
};
export const catalog = T.Object({
  format: T.Literal(1),
  generatedAt: str,
  packages: T.Array(
    T.Union([
      T.Object({
        ...registryPackage,
        type: T.Literal("plugin"),
        kind,
        supportedStages: opt(T.Array(stage)),
      }),
      T.Object({
        ...registryPackage,
        type: T.Literal("theme"),
        pages: T.Array(choices(["home", "login"])),
        previewUrl: opt(str),
      }),
    ]),
  ),
});
const configDeclaration = {
  configSchemaVersion: int,
  configSchema: declaration<ConfigSchema>(),
};
const stageManifest = opt(
  T.Object({
    ...configDeclaration,
    paramsSchema: opt(declaration<ParamsSchema>()),
    manual: opt(
      T.Object({
        kind: choices(["transform", "organize"]),
        direct: bool,
        external: bool,
        paramsSchema: opt(declaration<ParamsSchema>()),
      }),
    ),
    cacheable: opt(bool),
  }),
);
const pluginBase = {
  ...metadata,
  entry: str,
  workers: opt(strings),
};
const pluginManifest = T.Union([
  T.Object({ ...pluginBase, kind: T.Literal("path"), ...configDeclaration }),
  T.Object({
    ...pluginBase,
    kind: T.Literal("storage"),
    ...configDeclaration,
    localDirectory: opt(T.Object({ configPath: str })),
    maxFileBytes: opt(int),
  }),
  T.Object({
    ...pluginBase,
    kind: T.Literal("processor"),
    stages: T.Object({
      upload: stageManifest,
      access: stageManifest,
      post_save: stageManifest,
    }),
  }),
]);
const page = opt(T.Object({ entry: str, styles: opt(strings) }));
const themeManifest = T.Object({
  ...metadata,
  pages: T.Object({ home: page, login: page }),
  styles: opt(strings),
  preview: opt(str),
  configSchema: declaration<ThemeManifest["configSchema"]>(),
});
const source = choices(["builtin", "external"]);
const loadStatus = {
  status: choices(["loaded", "failed"]),
  error: nullableText,
  canUninstall: bool,
};
export const plugin = T.Object({
  ...packageInfo,
  kind,
  supportedStages: opt(T.Array(stage)),
  manifest: pluginManifest,
  source,
  ...loadStatus,
  instances: T.Array(T.Object({ id: str, name: str })),
});
export const theme = T.Object({
  manifest: themeManifest,
  config,
  baseUrl: str,
  source,
});
export const installedTheme = T.Object({
  ...theme.properties,
  ...loadStatus,
  compatible: bool,
  enabled: bool,
  active: bool,
});
export const binary = T.String({ format: "binary" });
export const archive = T.Object({ file: binary });
const inspection = <M extends TSchema>(manifest: M) =>
  T.Object({
    ticket: T.String({
      description:
        "Valid for 15 minutes. Install or cancel the staged package.",
    }),
    manifest,
    fileCount: count,
    expandedBytes: count,
  });
export const pluginInspection = inspection(pluginManifest);
export const themeInspection = inspection(themeManifest);
export const install = T.Object({
  ticket: str,
  confirmTrusted: T.Literal(true),
});

export const pluginUsages = T.Array(
  T.Object({
    key: str,
    version: str,
    ownerType: choices(["source", "profile", "pipeline", "preset"]),
    ownerId: str,
    name: str,
    stage: opt(stage),
    stepIndex: opt(count),
  }),
);
export const upgrade = T.Object({ fromVersion: str, configVersion: int });
export const secretEdit = T.Object(
  {
    action: choices(["preserve", "clear", "replace"]),
    value: opt(json),
  },
  { description: "Supply value when replacing a sensitive field." },
);
const secretEdits = T.Record(str, secretEdit, {
  description:
    "Use JSON Pointer paths for sensitive fields. Omitted edits preserve stored secrets on the same instance. Use clear to remove a secret or replace with a value to update it. Sensitive values in config are ignored.",
});
const pluginConfig = { pluginId: str, version: str, config };
export const pluginInput = {
  ...pluginConfig,
  secretEdits: opt(secretEdits),
  upgrade: opt(upgrade),
};
export const pluginState = {
  ...pluginConfig,
  secretPresence: T.Record(str, bool),
  ready: bool,
  error: nullableText,
  errorCode: nullable(choices(pluginErrorCodes)),
};
export const upgradePreview = T.Object({
  configuration: T.Object({ ...pluginConfig, key: str, upgrade, secretEdits }),
  fields: T.Array(T.Object({ path: str, message: str })),
});
export const revealedSecret = T.Object({ value: opt(json) });
export const sourceInput = {
  ...pluginInput,
  name,
  maxStorageBytes: opt(sizeLimit),
};
export const storageSource = T.Object({
  ...versioned,
  ...pluginState,
  kind: T.Literal("storage"),
  name: str,
  maxStorageBytes: sizeLimit,
  usedStorageBytes: count,
  maxFileBytes: opt(count),
  canImport: bool,
  references: T.Array(reference),
  replicaCount: count,
});
export const groupInput = {
  name,
  selectionStrategy: choices(["priority", "weighted_random"]),
  replicaCount: T.Integer({
    minimum: 1,
    description: "Cannot exceed the number of members.",
  }),
  members: T.Array(
    T.Object({
      instanceId: str,
      weight: T.Number({ exclusiveMinimum: 0 }),
    }),
    { minItems: 1 },
  ),
};
export const storageGroup = T.Object({ ...versioned, ...groupInput });
const profileFields = {
  name,
  publicPrefix: str,
  storageGroupId: str,
  enabled: bool,
  maxUploadBytes: sizeLimit,
  allowedMimeTypes: T.Array(T.String({ pattern: "^image/[\\w.+-]+$" }), {
    minItems: 1,
  }),
  uploadPipelineId: nullableText,
  postSavePipelineId: nullableText,
};
const key = opt(
  T.String({
    description:
      "Pass the existing instance key to retain the configuration and its secrets.",
  }),
);
export const profileInput = {
  ...profileFields,
  allowGuestUpload: opt(bool),
  path: T.Object({ key, ...pluginInput }),
};
export const uploadProfile = T.Object({
  ...versioned,
  ...profileFields,
  allowGuestUpload: bool,
  path: T.Object({ key: str, ...pluginState }),
});
const behavior = choices(["skip", "abort"]);
const stepInput = { key, ...pluginInput };
const stepLimit = { maxItems: 100 };
const processing = {
  name,
  steps: T.Array(
    T.Object({
      ...stepInput,
      enabledParams: opt(T.Array(str, { uniqueItems: true })),
      onNotApplicable: behavior,
    }),
    stepLimit,
  ),
};
const postSave = {
  name,
  kind: T.Literal("post_save"),
  steps: T.Array(
    T.Object({
      ...stepInput,
      enabledParams: opt(
        T.Array(str, {
          maxItems: 0,
          description:
            "Post-save steps accept no request parameters. Omit this field or send an empty array.",
        }),
      ),
      onNotApplicable: opt(T.Never()),
    }),
    stepLimit,
  ),
};
// TypeBox's Union produces anyOf. The discriminator lets Ajv validate the
// selected kind alone, so a failing step never picks up another kind's errors.
const byKind = <V extends TObject[]>(...oneOf: V) =>
  T.Unsafe<Static<V[number]>>({
    type: "object",
    oneOf,
    discriminator: { propertyName: "kind" },
  });
export const createPipeline = byKind(
  T.Object({ ...processing, kind: T.Literal("upload") }),
  T.Object(postSave),
);
export const updatePipeline = byKind(
  T.Object({
    ...processing,
    kind: choices(["upload", "access"]),
    expectedVersion,
  }),
  T.Object({ ...postSave, expectedVersion }),
);
export const pipeline = T.Object({
  ...versioned,
  name: str,
  kind: stage,
  steps: T.Array(
    T.Object({
      key: str,
      ...pluginState,
      enabledParams: opt(strings),
      onNotApplicable: opt(behavior),
    }),
  ),
  references: T.Array(reference),
});

export const importInput = T.Object({
  publicPrefix: str,
  mimeTypes: T.Array(choices(importMimeTypes), { minItems: 1 }),
  scope: opt(T.String({ maxLength: 2048 })),
  cursor: opt(T.String({ maxLength: 32768 })),
  stripDirectories: opt(T.Integer({ minimum: 0, default: 0 })),
  organization: opt(organization),
});
export const importResult = T.Object({
  scanned: count,
  imported: count,
  skipped: count,
  existing: count,
  unsupported: count,
  conflicts: count,
  failed: count,
  issues: T.Array(T.Object({ logicalKey: str, code: str })),
  nextCursor: nullableText,
});
const entity = { id: str, created_at: int, updated_at: int };
const cleanupMode = choices(["delete", "detach"]);
export const cleanupInput = T.Object({
  mode: opt(cleanupMode),
  includeLast: opt(T.Boolean({ default: true })),
});
export const cleanupJob = T.Object({
  ...entity,
  source_id: str,
  mode: cleanupMode,
  include_last: bool,
  status: choices(["active", "finished"]),
  removed_item_count: opt(count),
});
export const cleanupPreview = T.Object({
  total: count,
  withoutOtherReady: count,
  groups: T.Array(reference),
});
export const cleanupDetail = T.Object({
  job: cleanupJob,
  counts: T.Object({
    pending: count,
    running: count,
    success: count,
    kept: count,
    failed: count,
  }),
  items: T.Array(
    T.Object({
      ...entity,
      job_id: str,
      file_id: str,
      replica_id: str,
      status: choices(["pending", "running", "success", "kept", "failed"]),
      error: nullableText,
      whole_file: bool,
    }),
  ),
  remaining: count,
  groups: T.Array(reference),
});
export const fileOperations = T.Object({
  replicas: T.Array(
    T.Object({
      id: str,
      instanceId: str,
      instanceDeleted: bool,
      name: str,
      status: choices([
        "pending",
        "writing",
        "ready",
        "write_failed",
        "delete_pending",
        "deleting",
        "delete_failed",
        "deleted",
      ]),
    }),
  ),
  tasks: T.Array(
    T.Object({
      id: str,
      kind: choices(["write", "action", "delete"]),
      status: choices(["pending", "running", "success", "failed", "cancelled"]),
      attempts: count,
      retryError: nullableText,
      replicaId: nullableText,
      error: nullableText,
      failedStep: opt(T.Object({ id: str, name: str })),
      pipelineId: nullableText,
    }),
  ),
});
export const backup = T.Object({
  id: str,
  createdAt: T.Number(),
  byteSize: count,
});
