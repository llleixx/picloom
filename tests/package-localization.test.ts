import { expect, test } from "bun:test";
import {
  assertPackageLocalization,
  assertSchemaFieldMessages,
  fieldText,
  messageText,
  type PackageLocalization,
} from "@picloom/package-rules";

const catalog: PackageLocalization = {
  defaultLocale: "en-US",
  messages: {
    "en-US": {
      "package.name": "Example",
      label: "Layout",
      help: "Choose layout",
      wide: "Wide",
      compact: "Compact",
    },
    zh: { label: "布局", wide: "宽屏" },
    "zh-CN": { compact: "紧凑" },
  },
};

test("shared field copy resolves each key without changing the catalog or configuration", () => {
  const node = {
    type: "string" as const,
    enum: ["wide", "compact"],
    default: "",
    "x-ui": {
      labelKey: "label",
      descriptionKey: "help",
      enumKeys: ["wide", "compact"],
    },
  };
  const schema = { type: "object" as const, properties: { mode: node } };
  const original = structuredClone({ catalog, node });
  assertPackageLocalization(catalog as unknown as Record<string, unknown>);
  assertSchemaFieldMessages(catalog, schema);
  expect(fieldText(catalog, "zh-CN", node["x-ui"])).toEqual({
    label: "布局",
    description: "Choose layout",
    enumLabels: ["宽屏", "紧凑"],
  });
  expect(messageText(catalog, "fr-FR", "label")).toBe("Layout");
  expect(messageText(catalog, "zh-CN", "missing")).toBe("missing");
  expect(fieldText(catalog, "en-US")).toEqual({
    label: undefined,
    description: undefined,
    enumLabels: undefined,
  });
  expect({ catalog, node }).toEqual(original);
});

test("shared catalog and reference validation have no plugin or theme policy", () => {
  for (const messages of [
    {},
    { "en-US": { label: "Layout" } },
    { "en-US": { "package.name": " " } },
    { "en-US": { "package.name": "Example" }, zh: { label: "布局" } },
    { "en-US": { "package.name": "Example" }, zh_CN: {} },
  ] as PackageLocalization["messages"][]) {
    expect(() =>
      assertPackageLocalization({
        defaultLocale: "en-US",
        messages,
      }),
    ).toThrow();
  }
  for (const node of [
    { type: "string", "x-ui": { labelKey: "missing" } },
    {
      type: "string",
      enum: ["one"],
      "x-ui": { enumKeys: ["wide", "compact"] },
    },
    { type: "string", title: "Inline" },
  ])
    expect(() =>
      assertSchemaFieldMessages(catalog, {
        type: "object",
        properties: { f: node as any },
      }),
    ).toThrow();
  expect(() =>
    assertSchemaFieldMessages(catalog, {
      type: "object",
      properties: {
        f: {
          type: "string",
          "x-ui": { labelKey: "label", widget: "password" },
        },
      },
    }),
  ).not.toThrow();
});
