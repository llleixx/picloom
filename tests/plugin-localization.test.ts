import { expect, test } from "bun:test";
import {
  assertSchemaFieldMessages,
  fieldText,
  localizePackage,
  messageText,
  type PluginManifest,
} from "@picloom/package-rules";
import { validatePluginManifest } from "@picloom/package-rules/validate";
import { definePlugin } from "@picloom/plugin-sdk";
import type { AccessParameterGroup, PackageView } from "../shared/config";
import { fixture } from "./helpers";

const pluginManifest: PluginManifest = {
  id: "test.translated",
  version: "1.0.0",
  apiVersion: 1,
  kind: "path",
  entry: "index.js",
  defaultLocale: "en-US",
  messages: {
    "en-US": {
      "package.name": "Example",
      "settings.mode.label": "Mode",
      "settings.mode.description": "Read mode",
      "settings.mode.options.stream": "Stream",
      "settings.mode.options.redirect": "Redirect",
      "settings.nested.items.a~1b.label": "Value",
      "groups.read": "read",
    },
    zh: {
      "package.name": "示例",
      "settings.mode.label": "模式",
      "settings.mode.options.stream": "文件流",
      "settings.mode.options.redirect": "重定向",
      "settings.nested.items.a~1b.label": "值",
      "groups.read": "读取",
    },
    "zh-CN": {
      "settings.mode.label": "读取模式",
    },
  },
  configSchemaVersion: 1,
  configSchema: {
    type: "object",
    properties: {
      mode: {
        "x-ui": {
          labelKey: "settings.mode.label",
          descriptionKey: "settings.mode.description",
          enumKeys: [
            "settings.mode.options.stream",
            "settings.mode.options.redirect",
          ],
          order: 1,
          groupKey: "groups.read",
        },
        type: "string",
        enum: ["stream", "redirect"],
        default: "stream",
      },
      nested: {
        type: "array",
        items: {
          type: "object",
          properties: {
            "a/b": {
              "x-ui": { labelKey: "settings.nested.items.a~1b.label" },
              type: "string",
            },
          },
        },
      },
    },
    allOf: [
      {
        if: { properties: { mode: { const: "stream" } } },
        then: {
          required: ["mode"],
        },
      },
    ],
  },
};

test("plugin localization falls back per field and preserves original metadata and values", () => {
  const original = structuredClone(pluginManifest);
  const validated = validatePluginManifest(pluginManifest);
  if (validated.kind !== "path") throw new Error("Expected path manifest");
  const display = localizePackage(validated, "zh-CN");
  const mode = (validated.configSchema.properties as any).mode;
  expect(display.name).toBe("示例");
  expect(fieldText(validated, "zh-CN", mode["x-ui"]).label).toBe("读取模式");
  expect(fieldText(validated, "zh-CN", mode["x-ui"]).description).toBe(
    "Read mode",
  );
  expect(fieldText(validated, "zh-CN", mode["x-ui"]).enumLabels).toEqual([
    "文件流",
    "重定向",
  ]);
  expect(mode.enum).toEqual(["stream", "redirect"]);
  expect(mode.default).toBe("stream");
  expect(mode["x-ui"]).toMatchObject({ order: 1 });
  expect(messageText(validated, "zh-CN", mode["x-ui"].groupKey)).toBe("读取");
  expect(
    fieldText(
      validated,
      "zh-CN",
      (validated.configSchema.properties as any).nested.items.properties["a/b"][
        "x-ui"
      ],
    ).label,
  ).toBe("值");

  expect(localizePackage(validated, "fr-FR").name).toBe("Example");
  expect(pluginManifest).toEqual(original);
});

test("translation validation rejects unsupported changes and invalid references", () => {
  for (const messages of [
    { zh_CN: {} },
    { zh: { "package.name": 42 } },
    { zh: { typo: "组" } },
    { zh: { "package.name": " " } },
  ])
    expect(() =>
      validatePluginManifest({
        ...pluginManifest,
        messages: { ...pluginManifest.messages, ...messages },
      }),
    ).toThrow();
  for (const ui of [
    { labelKey: "missing" },
    { enumKeys: ["package.name"] },
    { widget: "unknown" },
    { group: "inline" },
  ])
    expect(() =>
      assertSchemaFieldMessages(pluginManifest, {
        type: "object",
        properties: {
          f: {
            type: "string",
            enum: ["a", "b"],
            "x-ui": ui as any,
          },
        },
      }),
    ).toThrow();
});

test("registration validates translations and management APIs return untranslated descriptors", async () => {
  const f = await fixture();
  try {
    const definition = {
      manifest: pluginManifest,
      module: {
        async createInstance() {
          throw new Error("Not called");
        },
      },
    };
    expect(() =>
      f.app.plugins.register({
        manifest: {
          ...pluginManifest,
          messages: {
            ...pluginManifest.messages,
            zh: { "package.name": 1 as any },
          },
        },
        module: definition.module,
      }),
    ).toThrow();
    f.app.plugins.register(definition, { source: "external" });
    const listResponse = await f.request("/api/plugins");
    expect(listResponse.status).toBe(200);
    const list = (await listResponse.json()) as PackageView[];
    const view = list.find((p) => p.id === pluginManifest.id)!;
    expect((view as any).name).toBeUndefined();
    expect(view.defaultLocale).toBe("en-US");
    expect(view.messages).toEqual(pluginManifest.messages);
    if (view.manifest.kind !== "path") throw new Error("Expected path");
    expect(
      (view.manifest.configSchema.properties?.mode as any)?.title,
    ).toBeUndefined();
  } finally {
    await f.close();
  }
});

test("plugin authoring requires a default name and keeps schema text out of data rules", () => {
  if (pluginManifest.kind !== "path") throw new Error("Expected path");
  for (const value of [
    { ...pluginManifest, defaultLocale: "fr-FR" },
    { ...pluginManifest, defaultLocale: "en-us" },
    {
      ...pluginManifest,
      messages: {
        ...pluginManifest.messages,
        "en-US": { "package.name": " " },
      },
    },
    {
      ...pluginManifest,
      configSchema: { ...pluginManifest.configSchema, title: "Inline" },
    },
  ])
    expect(() => validatePluginManifest(value)).toThrow();
});

test("access parameter APIs use a single package catalog", async () => {
  const f = await fixture();
  try {
    f.app.plugins.register(
      definePlugin({
        id: "test.localized-access",
        kind: "processor",
        version: "1.0.0",
        defaultLocale: "en-US",
        messages: {
          "en-US": {
            "package.name": "Example",
            "params.mode.label": "Mode",
            "params.hidden.label": "Hidden",
            "params.group": "Parameters",
          },
          "zh-CN": {
            "package.name": "示例",
            "params.mode.label": "模式",
            "params.hidden.label": "隐藏字段",
            "params.group": "参数",
          },
        },
        stages: {
          access: {
            configSchemaVersion: 1,
            configSchema: { type: "object", properties: {} },
            paramsSchema: {
              type: "object",
              properties: {
                mode: {
                  "x-ui": {
                    labelKey: "params.mode.label",
                    groupKey: "params.group",
                  },
                  type: "string",
                },
                hidden: {
                  "x-ui": { labelKey: "params.hidden.label" },
                  type: "string",
                },
              },
            },
            async createInstance() {
              return {
                async process() {
                  return { status: "pass" };
                },
              };
            },
          },
        },
      }),
      { source: "external" },
    );
    const access = (await f.app.configuration.pipelines()).find(
      (p) => p.kind === "access",
    )!;
    await f.app.configuration.savePipeline(
      {
        ...access,
        expectedVersion: access.configVersion,
        steps: [
          {
            pluginId: "test.localized-access",
            version: "1.0.0",
            config: {},
            enabledParams: ["mode"],
            onNotApplicable: "abort",
          },
        ],
      },
      access.id,
    );
    const response = await f.request("/api/access-parameters");
    expect(response.status).toBe(200);
    const [group] = (await response.json()) as AccessParameterGroup[];
    expect(messageText(group!, "fr-FR", "package.name")).toBe("Example");
    expect(messageText(group!, "zh-CN", "package.name")).toBe("示例");
    expect(
      fieldText(
        group!,
        "fr-FR",
        (group!.paramsSchema.properties as any).mode["x-ui"],
      ).label,
    ).toBe("Mode");
    expect(group!.paramsSchema.properties).not.toHaveProperty("hidden");
    expect(group!.messages["zh-CN"]).toEqual({
      "package.name": "示例",
      "params.mode.label": "模式",
      "params.group": "参数",
    });
    expect(
      messageText(
        group!,
        "fr-FR",
        (group!.paramsSchema.properties as any).mode["x-ui"].groupKey,
      ),
    ).toBe("Parameters");
  } finally {
    await f.close();
  }
});
