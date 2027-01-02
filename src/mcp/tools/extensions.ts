import { Type as T, type Static } from "@sinclair/typebox";
import {
  installedTheme,
  plugin,
  pluginUsages,
} from "../../../shared/contracts/administration-schemas";
import {
  choices,
  int,
  nullable,
  opt,
  str,
} from "../../../shared/contracts/common";
import { comparePluginVersions } from "../../../shared/plugin-versions";
import {
  messageText,
  pointer,
  sensitivePaths,
  type Config,
  type FieldSchema,
  type InstalledTheme,
  type Json,
  type PackageView,
  type PluginUsage,
  type RegistryPackage,
} from "../../../shared/config";
import { AppError, requireValue } from "../../core/errors";
import { tool, result, page, pageSchema, paging, type Api } from "../tool";

const required = T.String({ minLength: 1, maxLength: 128 });
const versioned = { id: required, version: required };
const strict = { additionalProperties: false };
const kind = choices(["plugin", "theme"]);
const selection = T.Object({ kind, ...versioned }, strict);
type Selection = Static<typeof selection>;
type Installed = PackageView | InstalledTheme;
const themeFields = installedTheme.properties;
const summary = T.Object({
  type: kind,
  ...versioned,
  name: str,
  status: themeFields.status,
  source: opt(themeFields.source),
  canUninstall: opt(themeFields.canUninstall),
  enabled: opt(themeFields.enabled),
  active: opt(themeFields.active),
  compatible: opt(themeFields.compatible),
  kind: opt(plugin.properties.kind),
  supportedStages: plugin.properties.supportedStages,
  referenceCount: opt(int),
});
const extensionItem = T.Object({
  ...summary.properties,
  status: opt(themeFields.status),
  references: opt(pluginUsages),
  nextReferenceOffset: opt(nullable(int)),
  configSchema: opt(themeFields.manifest.properties.configSchema),
  settings: opt(T.Record(str, T.Unsafe<Json>({}))),
  preview: opt(
    T.Object({
      baseUrl: themeFields.baseUrl,
      pages: themeFields.manifest.properties.pages,
    }),
  ),
  installedVersion: opt(str),
  publisher: opt(str),
  repo: opt(str),
  size: opt(int),
  pages: opt(T.Array(str)),
});
const listing = T.Object(
  {
    source: T.Optional(choices(["installed", "market", "updates"])),
    kind: T.Optional(kind),
    id: T.Optional(required),
    version: T.Optional(required),
    q: T.Optional(T.String({ maxLength: 128 })),
    locale: T.Optional(T.String({ maxLength: 64 })),
    detail: T.Optional(choices(["references", "settings", "preview"])),
    refresh: T.Optional(T.Boolean()),
    referenceOffset: T.Optional(
      T.Integer({
        minimum: 0,
        description:
          "Continue one plugin version at nextReferenceOffset, with detail=references.",
      }),
    ),
    ...paging,
  },
  strict,
);

function name(
  pkg: PackageView["manifest"] | InstalledTheme["manifest"] | RegistryPackage,
  locale?: string,
) {
  return messageText(pkg, locale || pkg.defaultLocale, "package.name").slice(
    0,
    150,
  );
}

function describe(pkg: Installed, locale?: string) {
  const { id, version } = pkg.manifest;
  const data = {
    id,
    version,
    name: name(pkg.manifest, locale),
    status: pkg.status,
    source: pkg.source,
    canUninstall: pkg.canUninstall,
  };
  return "compatible" in pkg
    ? {
        ...data,
        type: "theme" as const,
        enabled: pkg.enabled,
        active: pkg.active,
        compatible: pkg.compatible,
      }
    : {
        ...data,
        type: "plugin" as const,
        kind: pkg.kind,
        supportedStages: pkg.supportedStages,
        referenceCount: pkg.instances.length,
      };
}

function offer(pkg: RegistryPackage, locale?: string) {
  const { type, id, version, publisher, repo, size } = pkg;
  return {
    type,
    id,
    version,
    publisher,
    repo,
    size,
    name: name(pkg, locale),
    ...(pkg.type === "theme"
      ? { pages: pkg.pages }
      : { kind: pkg.kind, supportedStages: pkg.supportedStages }),
  };
}

async function installed(api: Api, kind?: Selection["kind"]) {
  const items: Installed[] = [];
  if (kind === "plugin" || (!kind && api.can("listPlugins")))
    items.push(...(await api.call("listPlugins", {})).data);
  if (kind === "theme" || (!kind && api.can("listThemes")))
    items.push(...(await api.call("listThemes", {})).data);
  return items;
}

async function findPackage(api: Api, { kind, id, version }: Selection) {
  return (await installed(api, kind)).find(
    (p) => p.manifest.id === id && p.manifest.version === version,
  );
}

function references(refs: PluginUsage[], version: string, offset = 0) {
  const selected = refs
    .filter((r) => r.version === version)
    .sort(
      (a, b) =>
        a.ownerType.localeCompare(b.ownerType) ||
        a.ownerId.localeCompare(b.ownerId) ||
        (a.stepIndex ?? 0) - (b.stepIndex ?? 0) ||
        a.key.localeCompare(b.key),
    );
  const { items, total, nextOffset } = page(
    selected.slice(offset, offset + 25),
    offset,
    selected.length,
  );
  return {
    references: items,
    referenceCount: total,
    nextReferenceOffset: nextOffset,
  };
}

async function list(api: Api, input: Static<typeof listing>) {
  const {
    source = "installed",
    kind,
    id,
    version,
    detail,
    locale,
    offset = 0,
    limit = 10,
  } = input;
  const q = input.q?.trim().toLowerCase();
  if (
    detail &&
    (source !== "installed" ||
      !id ||
      (detail === "references"
        ? kind !== "plugin"
        : kind !== "theme" || !version))
  )
    throw new AppError(
      "INVALID_INPUT",
      "Select an installed plugin ID for references or an installed theme ID and version for settings or preview",
    );
  if (
    input.referenceOffset !== undefined &&
    (detail !== "references" || !version)
  )
    throw new AppError(
      "INVALID_INPUT",
      "Specify one plugin version for reference pagination",
    );
  if (input.refresh && source === "installed")
    throw new AppError(
      "INVALID_INPUT",
      "Refresh only applies to the marketplace",
    );
  const packages = source === "market" ? [] : await installed(api, kind);
  const local = packages.map((p) => describe(p, locale));
  const market =
    source === "installed"
      ? []
      : (
          await api.call("getMarketplace", {
            query: input.refresh ? { refresh: "1" } : {},
          })
        ).data.packages
          .filter((p) => !kind || p.type === kind)
          .map((p) => offer(p, locale));
  const newest = new Map<string, string>();
  if (source === "updates")
    for (const item of local) {
      const key = item.type + ":" + item.id;
      const current = newest.get(key);
      if (!current || comparePluginVersions(item.version, current) > 0)
        newest.set(key, item.version);
    }
  const updates =
    source === "updates"
      ? market.flatMap((item) => {
          const installedVersion = newest.get(item.type + ":" + item.id);
          return installedVersion &&
            comparePluginVersions(item.version, installedVersion) > 0
            ? [{ ...item, installedVersion }]
            : [];
        })
      : [];
  const entries = (
    source === "installed" ? local : source === "market" ? market : updates
  )
    .filter(
      (p) =>
        (!id || p.id === id) &&
        (!version || p.version === version) &&
        (!q || [p.name, p.id].some((value) => value.toLowerCase().includes(q))),
    )
    .sort(
      (a, b) =>
        a.type.localeCompare(b.type) ||
        a.id.localeCompare(b.id) ||
        comparePluginVersions(b.version, a.version) ||
        a.version.localeCompare(b.version),
    );
  const items = entries.slice(offset, offset + limit);
  if (detail === "references" && items.length) {
    const refs = (
      await api.call("listPluginConfigurations", { params: { id: id! } })
    ).data;
    for (const p of items)
      Object.assign(p, references(refs, p.version, input.referenceOffset));
  } else if (detail && items.length) {
    const params = { id: id!, version: version! };
    if (detail === "settings") {
      const theme = requireValue(
        packages.find(
          (p): p is InstalledTheme =>
            "compatible" in p &&
            p.manifest.id === id &&
            p.manifest.version === version,
        ),
      );
      Object.assign(items[0]!, {
        configSchema: theme.manifest.configSchema,
        settings: theme.config,
      });
    } else {
      const preview = (await api.call("previewTheme", { params })).data;
      Object.assign(items[0]!, {
        preview: { baseUrl: preview.baseUrl, pages: preview.manifest.pages },
      });
    }
  }
  return result(page(items, offset, entries.length));
}

function loaded(pkg: Installed, alreadyInstalled?: boolean) {
  const failed = pkg.status === "failed";
  return {
    ...result({
      ...describe(pkg),
      alreadyInstalled,
      ...(failed
        ? {
            code: "PACKAGE_LOAD_FAILED",
            next: "Check the package and reload the failed plugin or install a compatible version.",
          }
        : {}),
    }),
    isError: failed,
  };
}

async function install(api: Api, selected: Selection) {
  const { kind, id, version } = selected;
  const existing = await findPackage(api, selected);
  if (existing) return loaded(existing, true);
  const theme = kind === "theme";
  let ticket: string | undefined;
  try {
    const inspected = await api.call(
      theme ? "inspectMarketTheme" : "inspectMarketPlugin",
      { body: { id, version } },
    );
    ticket = inspected.data.ticket;
    const saved = await api.call(theme ? "installTheme" : "installPlugin", {
      body: { ticket, confirmTrusted: true },
    });
    ticket = undefined;
    return loaded(saved.data, false);
  } catch (error) {
    if (ticket)
      await api
        .call(theme ? "cancelThemeInspection" : "cancelPluginInspection", {
          params: { ticket },
        })
        .catch(() => {});
    const saved = await findPackage(api, selected);
    if (saved) return loaded(saved, true);
    throw error;
  }
}
async function uninstall(api: Api, selected: Selection) {
  const { kind, id, version } = selected;
  try {
    await api.call(kind === "theme" ? "uninstallTheme" : "uninstallPlugin", {
      params: { id, version },
    });
    return result({ ...selected, removed: true });
  } catch (error) {
    if (error instanceof AppError && error.code === "NOT_FOUND")
      throw new AppError("NOT_FOUND", "This version is not installed.", 404);
    if (!(error instanceof AppError) || error.status !== 409) throw error;
    if (kind === "theme") {
      const target = await findPackage(api, selected);
      if (!target) throw error;
      return {
        ...result({
          ...describe(target),
          removed: false,
          code: error.code,
          next:
            target.source === "builtin"
              ? "Built-in themes cannot be removed."
              : "Switch the active theme if needed, then disable this version before removal.",
        }),
        isError: true,
      };
    }
    const refs = (
      await api.call("listPluginConfigurations", { params: { id } })
    ).data;
    return {
      ...result({
        ...selected,
        removed: false,
        ...references(refs, version),
        code: error.code,
        next:
          error.code === "PLUGIN_BUILTIN"
            ? "Built-in plugins cannot be removed."
            : "Inspect references with list_extensions, migrate them and wait for in-flight calls to finish.",
      }),
      isError: true,
    };
  }
}

function object(value: Json | undefined): value is Config {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export function mergeSettings(
  schema: FieldSchema,
  original: Config,
  changes: Config,
  path = "",
): Config {
  const merged = { ...original };
  for (const [key, value] of Object.entries(changes)) {
    const fieldPath = path + "/" + pointer(key);
    const fields = schema.properties ?? {};
    const field = Object.hasOwn(fields, key) ? fields[key] : undefined;
    if (
      !field ||
      field["x-sensitive"] ||
      (field.type === "array" && sensitivePaths(field).length)
    )
      throw new AppError(
        "INVALID_INPUT",
        "Only declared non-sensitive fields can be changed",
        400,
        [{ path: fieldPath, message: "Unknown or sensitive field" }],
      );
    const before = original[key];
    const prior = object(before) ? before : {};
    if (object(value) && field["x-localized"])
      merged[key] = { ...prior, ...value };
    else if (object(value) && field.type === "object")
      merged[key] = mergeSettings(field, prior, value, fieldPath);
    else merged[key] = value;
  }
  return merged;
}

const packageScopes = (plugin: boolean, theme: boolean) =>
  T.Object(
    {
      ...versioned,
      kind: plugin && theme ? kind : T.Literal(plugin ? "plugin" : "theme"),
    },
    strict,
  );
export const extensionTools = [
  tool({
    name: "list_extensions",
    description:
      "List installed extensions (default), market packages or newer releases (updates). For installed packages use detail=references with kind=plugin and id, or settings/preview with kind=theme, id and version.",
    zh: "盘点插件与主题、查询市场和更新，按需展开插件引用、主题设置或预览入口。",
    readOnly: true,
    operations: [
      "listPlugins",
      "listThemes",
      "getMarketplace",
      "listPluginConfigurations",
      "previewTheme",
    ],
    visible: (can) =>
      can("listPlugins") || can("listThemes") || can("getMarketplace"),
    input: listing,
    scope(schema, can) {
      const local = can("listPlugins"),
        themes = can("listThemes"),
        market = can("getMarketplace");
      const props = { ...schema.properties };
      if (!local) delete props.referenceOffset;
      if (!market) {
        delete props.refresh;
        props.source = T.Optional(T.Literal("installed"));
      }
      if (!local || !themes) {
        const installedKind = T.Optional(T.Literal(local ? "plugin" : "theme"));
        props.detail = T.Optional(
          local ? T.Literal("references") : choices(["settings", "preview"]),
        );
        // The marketplace covers both kinds even with only one local grant.
        if (market)
          return T.Object(props, {
            ...strict,
            anyOf: [
              T.Object({ source: T.Literal("market") }),
              T.Object({ kind: installedKind }),
            ],
          });
        props.kind = installedKind;
      }
      return T.Object(props, strict);
    },
    output: pageSchema(extensionItem),
    run: list,
  }),
  tool({
    name: "install_extension",
    description:
      "Install an exact marketplace version. A plugin runs on the server. Existing configurations and the active theme do not switch automatically.",
    zh: "安装市场指定版本，返回真实加载状态。保留原有插件配置和默认主题。",
    readOnly: false,
    operations: [
      "listPlugins",
      "listThemes",
      "inspectMarketPlugin",
      "inspectMarketTheme",
      "installPlugin",
      "installTheme",
      "cancelPluginInspection",
      "cancelThemeInspection",
    ],
    visible: (can) => can("installPlugin") || can("installTheme"),
    scope: (_, can) => packageScopes(can("installPlugin"), can("installTheme")),
    input: selection,
    output: T.Object({ ...summary.properties, alreadyInstalled: T.Boolean() }),
    run: install,
  }),
  tool({
    name: "reload_plugin",
    description:
      "Retry loading a failed installed plugin after correcting its environment.",
    zh: "重试加载指定的失败插件版本。",
    readOnly: false,
    operations: ["reloadPlugin"],
    input: T.Object(versioned, strict),
    output: summary,
    async run(api, params) {
      try {
        return loaded((await api.call("reloadPlugin", { params })).data);
      } catch (error) {
        if (error instanceof AppError && error.code === "CONFLICT")
          throw new AppError(
            "CONFLICT",
            "This plugin version is already loaded.",
            409,
          );
        throw error;
      }
    },
  }),
  tool({
    name: "uninstall_extension",
    description:
      "Remove an unused plugin or disabled theme version. Check returned references or theme state on conflict.",
    zh: "卸载未被引用的插件或已停用的主题，受阻时返回引用或主题状态。",
    readOnly: false,
    operations: [
      "uninstallPlugin",
      "uninstallTheme",
      "listPluginConfigurations",
      "listThemes",
    ],
    visible: (can) => can("uninstallPlugin") || can("uninstallTheme"),
    scope: (_, can) =>
      packageScopes(can("uninstallPlugin"), can("uninstallTheme")),
    input: selection,
    output: T.Object({ ...versioned, removed: T.Boolean() }),
    run: uninstall,
  }),
  tool({
    name: "configure_theme",
    description:
      "Change declared settings on an installed theme version. Unspecified fields and locales are retained. Arrays replace the whole field.",
    zh: "修改指定主题版本的设置，保留未修改的字段与语言。",
    readOnly: false,
    operations: ["listThemes", "configureTheme"],
    input: T.Object(
      {
        ...versioned,
        changes: T.Record(T.String(), T.Unsafe<Json>({}), { minProperties: 1 }),
      },
      strict,
    ),
    output: summary,
    async run(api, { id, version, changes }) {
      const themes = (await api.call("listThemes", {})).data;
      const current = requireValue(
        themes.find(
          (t) => t.manifest.id === id && t.manifest.version === version,
        ),
      );
      const config = mergeSettings(
        current.manifest.configSchema,
        current.config,
        changes,
      );
      const saved = await api.call("configureTheme", {
        params: { id, version },
        body: { config },
      });
      return result(describe(saved.data));
    },
  }),
  tool({
    name: "set_theme_state",
    description:
      "Enable, disable or activate an installed version. Use state=active with id=null to restore the built-in theme.",
    zh: "启停或切换默认主题，支持恢复内置主题。",
    readOnly: false,
    operations: ["setThemeEnabled", "activateTheme", "listThemes"],
    input: T.Object(
      {
        id: T.Union([required, T.Null()]),
        version: T.Optional(required),
        state: choices(["enabled", "disabled", "active"]),
      },
      strict,
    ),
    output: summary,
    async run(api, { id, version, state }) {
      if (id === null) {
        if (version || state !== "active")
          throw new AppError(
            "INVALID_INPUT",
            "Use id=null only to restore the built-in theme",
          );
        await api.call("activateTheme", { body: { id: null } });
      } else {
        if (!version)
          throw new AppError("INVALID_INPUT", "Specify a theme version");
        if (state === "active")
          await api.call("activateTheme", { body: { id, version } });
        else
          await api.call("setThemeEnabled", {
            params: { id, version },
            body: { enabled: state === "enabled" },
          });
      }
      const themes = (await api.call("listThemes", {})).data;
      const current = requireValue(
        themes.find((t) =>
          id === null
            ? t.source === "builtin"
            : t.manifest.id === id && t.manifest.version === version,
        ),
      );
      const changed =
        state === "active"
          ? current.active
          : current.enabled === (state === "enabled");
      if (!changed)
        throw new AppError(
          "CONFLICT",
          "Theme state changed. List installed themes again.",
          409,
        );
      return result(describe(current));
    },
  }),
];
