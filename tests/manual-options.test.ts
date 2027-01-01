import { expect, spyOn, test } from "bun:test";
import { definePlugin, PluginError } from "@picloom/plugin-sdk";
import type { ProcessingOption } from "../shared/processing";
import { fixture } from "./helpers";

type Fixture = Awaited<ReturnType<typeof fixture>>;
const plugin = { pluginId: "test.scale", version: "1.0.0", config: {} };
const condition = { path: "/mode", equals: "custom" };

function register(f: Fixture, validate?: () => void) {
  f.app.plugins.register(
    definePlugin({
      id: plugin.pluginId,
      version: plugin.version,
      kind: "processor",
      defaultLocale: "en",
      messages: { en: { "package.name": "Resize", "params.scale": "Scale" } },
      stages: {
        post_save: {
          configSchemaVersion: 1,
          manual: {
            kind: "transform",
            direct: true,
            external: false,
            paramsSchema: {
              type: "object",
              properties: {
                mode: { type: "string", default: "custom" },
                scale: {
                  type: "number",
                  "x-ui": { labelKey: "params.scale", visibleWhen: condition },
                },
                detail: {
                  type: "boolean",
                  "x-ui": { visibleWhen: { path: "/scale", equals: 2 } },
                },
              },
            },
          },
          async validateConfig() {
            validate?.();
            return [];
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
}

async function save(
  f: Fixture,
  name: string,
  enabledParams: string[],
  defaultParams: ProcessingOption["defaultParams"],
) {
  const response = await f.request("/api/processing-presets", "POST", {
    name,
    plugin,
    enabled: true,
    allowMembers: true,
    dailyLimit: null,
    enabledParams,
    defaultParams,
  });
  expect(response.status).toBe(201);
}

async function options(f: Fixture): Promise<ProcessingOption[]> {
  const response = await f.request("/api/processing-options");
  expect(response.status).toBe(200);
  return response.json();
}

test("a broken direct configuration leaves other processors and ready presets available", async () => {
  const f = await fixture();
  const warn = spyOn(console, "warn").mockImplementation(() => {});
  try {
    let failure: Error | undefined;
    register(f, () => {
      if (failure) throw failure;
    });
    await save(f, "Preset", [], {});
    const healthy = await options(f);
    expect(healthy.map((entry) => entry.name)).toEqual(
      expect.arrayContaining(["Resize", "Preset"]),
    );
    for (failure of [
      new PluginError("SERVICE", "private details"),
      new Error("private details"),
    ]) {
      expect(await options(f)).toEqual(
        healthy.filter((entry) => entry.name !== "Resize"),
      );
    }
    const events = warn.mock.calls.map(([entry]) => JSON.parse(String(entry)));
    expect(events).toHaveLength(2);
    for (const event of events)
      expect(event).toMatchObject({
        event: "processing_option_unavailable",
        pluginId: plugin.pluginId,
        version: plugin.version,
      });
    expect(JSON.stringify(warn.mock.calls)).not.toContain("private details");
  } finally {
    warn.mockRestore();
    await f.close();
  }
});

test("the processing parameter size limit includes hidden preset defaults", async () => {
  const f = await fixture();
  try {
    register(f);
    await save(f, "Fixed scale", ["mode"], { scale: 2 });
    const preset = (await options(f)).find(
      (option) => option.name === "Fixed scale",
    )!;
    expect(preset.defaultParams).toEqual({});
    const file = await (await f.upload()).json();
    await f.app.files.sweep();
    const submit = (mode: string) =>
      f.request("/api/processing-runs", "POST", {
        fileIds: [file.id],
        requestId: crypto.randomUUID(),
        source: preset.source,
        params: { mode },
      });
    const mode = "x".repeat(
      8192 - JSON.stringify({ scale: 2, mode: "" }).length,
    );
    const oversized = await submit(mode + "x");
    expect(oversized.status).toBe(400);
    const { error } = await oversized.json();
    expect(error.code).toBe("INVALID_PARAMS");
    expect(error.message).toContain("8192");
    expect((await submit(mode)).status).toBe(202);
  } finally {
    await f.close();
  }
});

test("preset options resolve locked conditions and preserve editable ones without exposing private defaults", async () => {
  const f = await fixture();
  try {
    register(f);
    await save(f, "Locked", ["scale"], { mode: "custom", scale: 2 });
    await save(f, "Hidden", ["detail", "scale"], { mode: "small", scale: 2 });
    await save(f, "Absent", ["scale"], { scale: 3 });
    await save(f, "Editable", ["mode", "scale"], { mode: "small" });
    const entries = await options(f);
    const get = (name: string) => entries.find((entry) => entry.name === name)!;
    const locked = get("Locked");
    expect(locked.paramsSchema.properties).toEqual({
      scale: { type: "number", "x-ui": { labelKey: "params.scale" } },
    });
    expect(locked.defaultParams).toEqual({ scale: 2 });
    expect(locked.messages.en?.["params.scale"]).toBe("Scale");
    const hidden = get("Hidden");
    expect(Object.keys(hidden.paramsSchema.properties!)).toEqual(["detail"]);
    expect(
      hidden.paramsSchema.properties!.detail?.["x-ui"]?.visibleWhen,
    ).toBeUndefined();
    expect(hidden.defaultParams).toEqual({});
    expect(hidden.messages.en?.["params.scale"]).toBeUndefined();
    expect(get("Absent").paramsSchema.properties).toEqual({});
    expect(get("Absent").defaultParams).toEqual({});
    expect(get("Editable").defaultParams).toEqual({ mode: "small" });
    for (const entry of [get("Editable"), get("Resize")])
      expect(
        entry.paramsSchema.properties!.scale?.["x-ui"]?.visibleWhen,
      ).toEqual(condition);
  } finally {
    await f.close();
  }
});
