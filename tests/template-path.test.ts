import { expect, test } from "bun:test";
import {
  PluginError,
  type InstanceServices,
  type PathPlugin,
} from "@picloom/plugin-sdk";
import { createTestServices } from "@picloom/plugin-sdk/testing";
import { datePath } from "../src/builtins/path/date-path/index";
import { templatePath } from "../src/builtins/path/template-path/index";
import { DEFAULT_TEMPLATE } from "../src/builtins/path/template-path/template";
import { AppError } from "../src/core/errors";
import { fixture } from "./helpers";

const baseServices = createTestServices();
const services: InstanceServices = {
  ...baseServices,
  async readSecrets() {
    throw new Error("Template path must not read secrets");
  },
};

const context = {
  signal: new AbortController().signal,
  requestId: "template-path-test",
  log() {},
};

const baseInput: Parameters<PathPlugin["generate"]>[0] = {
  record: {
    id: "ceab7c0c-35c8-4c66-b50a-27b78a2a6596",
    createdAt: Date.UTC(2026, 11, 6, 23, 30, 9, 456),
    origin: { kind: "upload", userId: null },
    ownerId: null,
    organization: { tags: [], collections: [] },
  },
  originalName: "微信图片 (1).png",
  metadata: {
    mimeType: "image/webp",
    byteSize: 2048,
    width: 1920,
    height: 1080,
  },
};

const createRuntime = (
  overrides: Partial<{
    template: string;
    timezone: string;
    storageTemplate: string;
  }> = {},
) =>
  templatePath.module.createInstance({
    id: "test-template-path",
    config: {
      template: DEFAULT_TEMPLATE,
      timezone: "UTC",
      storageTemplate: "",
      ...overrides,
    },
    services,
  });

test("default template, date-path style, random-path sharding and full variable set work accurately", async () => {
  const defaultPlugin = await createRuntime();
  expect(await defaultPlugin.generate(baseInput, context)).toEqual({
    logicalKey: "2026/12/06/微信图片-1-ceab7c0c.webp",
  });

  // Blank whitespace storageTemplate omits storageKey
  const blankStorage = await createRuntime({ storageTemplate: "   " });
  expect(await blankStorage.generate(baseInput, context)).toEqual({
    logicalKey: "2026/12/06/微信图片-1-ceab7c0c.webp",
  });

  // Replicate builtin.date-path
  const dateLike = await createRuntime({
    template: "{year}/{month}/{day}/{id}",
  });
  expect(await dateLike.generate(baseInput, context)).toEqual({
    logicalKey: "2026/12/06/ceab7c0c35c84c66b50a27b78a2a6596.webp",
  });

  // Replicate builtin.random-path 2-level storage sharding
  const randomLike = await createRuntime({
    template: "{id}",
    storageTemplate: "{id[0:2]}/{id[2:4]}/{logical_key}",
  });
  expect(await randomLike.generate(baseInput, context)).toEqual({
    logicalKey: "ceab7c0c35c84c66b50a27b78a2a6596.webp",
    storageKey: "ce/ab/ceab7c0c35c84c66b50a27b78a2a6596.webp",
  });

  // Short public link + archived storage path + full variables
  const archived = await createRuntime({
    template: "{id[:12]}",
    storageTemplate:
      "{ext}/{year}/{month}/{hour}-{minute}-{second}/{width || '0'}x{height || '0'}/{timestamp}-{timestamp_ms}/{uuid}/{logical_key}",
  });
  const tsSec = Math.floor(baseInput.record.createdAt / 1000);
  expect(await archived.generate(baseInput, context)).toEqual({
    logicalKey: "ceab7c0c35c8.webp",
    storageKey: `webp/2026/12/23-30-09/1920x1080/${tsSec}-${baseInput.record.createdAt}/ceab7c0c-35c8-4c66-b50a-27b78a2a6596/ceab7c0c35c8.webp`,
  });

  // Missing dimensions evaluate to "" and trigger fallback
  expect(
    await archived.generate(
      {
        ...baseInput,
        metadata: { ...baseInput.metadata, width: null, height: null },
      },
      context,
    ),
  ).toMatchObject({
    storageKey: `webp/2026/12/23-30-09/0x0/${tsSec}-${baseInput.record.createdAt}/ceab7c0c-35c8-4c66-b50a-27b78a2a6596/ceab7c0c35c8.webp`,
  });
});

test("code-point slicing preserves emoji and CJK, supports negative slices, and trims edge punctuation", async () => {
  const plugin = await createRuntime({
    template: "{year[-2:]}/{original_name[:1]}/{original_name[:3]}/{id[-6:]}",
  });
  const result = await plugin.generate(
    {
      ...baseInput,
      originalName: "📷截图abc.png",
    },
    context,
  );
  expect(result.logicalKey).toBe("26/📷/📷截图/2a6596.webp");
  // Ensure no lone UTF-16 surrogates exist
  expect(result.logicalKey.isWellFormed()).toBe(true);

  // Slicing original_name or slug trims trailing '-', '_', '.' to avoid double separators
  const trimmed = await createRuntime({
    template: "{original_name[:6] || 'image'}-{id[:8]}",
  });
  expect(
    await trimmed.generate(
      { ...baseInput, originalName: "hello-world.png" },
      context,
    ),
  ).toEqual({
    logicalKey: "hello-ceab7c0c.webp",
  });
});

test("modifiers lower, upper, and slug compose with slices and single/double-quoted || fallbacks", async () => {
  const casePlugin = await createRuntime({
    template: "{original_name | lower}-{id[:8] | upper}",
  });
  expect(
    await casePlugin.generate(
      { ...baseInput, originalName: "IMG_Hero.JPG" },
      context,
    ),
  ).toEqual({
    logicalKey: "img_hero-CEAB7C0C.webp",
  });

  const slugPlugin = await createRuntime({
    template: '{year}/{month}/{original_name | slug[:12] || "img"}-{id[:8]}',
  });
  // Diacritics + punctuation + slice boundary trim ("cafe-creme-p" is 12 chars; "cafe-creme-2026"[:11] -> "cafe-creme-" -> "cafe-creme")
  const slugTrimPlugin = await createRuntime({
    template: "{original_name | slug[:11] || 'img'}-{id[:8]}",
  });
  expect(
    await slugTrimPlugin.generate(
      { ...baseInput, originalName: "Café Crème (2026)!.png" },
      context,
    ),
  ).toEqual({
    logicalKey: "cafe-creme-ceab7c0c.webp",
  });

  // Mixed Chinese + ASCII digits keeps ASCII digits in slug
  expect(
    await slugPlugin.generate(
      { ...baseInput, originalName: "微信图片_20261207.jpg" },
      context,
    ),
  ).toEqual({
    logicalKey: "2026/12/20261207-ceab7c0c.webp",
  });

  // Pure Chinese becomes empty after slug and falls back to literal or variable
  expect(
    await slugPlugin.generate(
      { ...baseInput, originalName: "纯中文截图.png" },
      context,
    ),
  ).toEqual({
    logicalKey: "2026/12/img-ceab7c0c.webp",
  });

  const fallbackToId = await createRuntime({
    template: "{original_name | slug || id[:8]}",
  });
  expect(
    await fallbackToId.generate(
      { ...baseInput, originalName: "纯中文截图.png" },
      context,
    ),
  ).toEqual({
    logicalKey: "ceab7c0c.webp",
  });
});

test("original_name sanitization strips path traversal, Markdown link-breaking brackets, dotfiles, and uses final MIME extension", async () => {
  const plugin = await createRuntime({
    template: "{original_name || 'fallback'}",
  });

  // Markdown-breaking parentheses and spaces
  expect(
    await plugin.generate(
      { ...baseInput, originalName: "screenshot (1).png" },
      context,
    ),
  ).toEqual({
    logicalKey: "screenshot-1.webp",
  });

  // Directory traversal components, quotes, brackets, and multi-dot preservation
  expect(
    await plugin.generate(
      {
        ...baseInput,
        originalName: "C:\\fakepath\\../../etc/a.b [draft] '1'.jpg",
      },
      context,
    ),
  ).toEqual({
    logicalKey: "a.b-draft-1.webp",
  });

  // Unicode NFD normalized to NFC
  expect(
    await plugin.generate(
      { ...baseInput, originalName: "Cafe\u0301.png" },
      context,
    ),
  ).toEqual({
    logicalKey: "Café.webp",
  });

  // Leading-dot hidden extension-only filenames become empty and trigger fallback
  for (const name of [undefined, "", ".png", "..", "...", "   .jpg"]) {
    expect(
      await plugin.generate({ ...baseInput, originalName: name }, context),
    ).toEqual({
      logicalKey: "fallback.webp",
    });
  }

  // Every supported final MIME type determines extension regardless of source extension
  const formats = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "image/svg+xml": "svg",
    "image/gif": "gif",
    "image/avif": "avif",
    "image/tiff": "tiff",
  };
  for (const [mimeType, ext] of Object.entries(formats)) {
    expect(
      await plugin.generate(
        {
          ...baseInput,
          originalName: "photo.jpeg",
          metadata: { ...baseInput.metadata, mimeType },
        },
        context,
      ),
    ).toEqual({
      logicalKey: `photo.${ext}`,
    });
  }

  // Unsupported or missing MIME types throw non-retryable UNSUPPORTED PluginError
  for (const mimeType of [null, "text/plain", "image/bmp"]) {
    try {
      await plugin.generate(
        {
          ...baseInput,
          metadata: { ...baseInput.metadata, mimeType },
        },
        context,
      );
      throw new Error("Expected generate to throw");
    } catch (error) {
      expect(error).toBeInstanceOf(PluginError);
      expect((error as PluginError).code).toBe("UNSUPPORTED");
      expect((error as PluginError).retryable).toBe(false);
    }
  }
});

test("timezone defaults to UTC when omitted or blank and shifts dates in both template-path and date-path", async () => {
  for (const tz of [undefined, ""] as const) {
    const fallbackUtc = await templatePath.module.createInstance({
      id: "tp-utc",
      config: {
        template: "{year}/{month}/{day}",
        ...(tz === undefined ? {} : { timezone: tz }),
      },
      services,
    });
    expect(await fallbackUtc.generate(baseInput, context)).toEqual({
      logicalKey: "2026/12/06.webp",
    });

    const dateUtc = await datePath.module.createInstance({
      id: "dp-utc",
      config: tz === undefined ? {} : { timezone: tz },
      services,
    });
    expect(await dateUtc.generate(baseInput, context)).toEqual({
      logicalKey: "2026/12/06/ceab7c0c35c84c66b50a27b78a2a6596.webp",
    });
  }

  const dateShanghai = await datePath.module.createInstance({
    id: "dp-shanghai",
    config: { timezone: "Asia/Shanghai" },
    services,
  });
  expect(await dateShanghai.generate(baseInput, context)).toEqual({
    logicalKey: "2026/12/07/ceab7c0c35c84c66b50a27b78a2a6596.webp",
  });
  expect(await datePath.module.validateConfig!({})).toEqual([]);
  expect(await datePath.module.validateConfig!({ timezone: "" })).toEqual([]);
  expect(
    await datePath.module.validateConfig!({ timezone: "Asia/Shanghai" }),
  ).toEqual([]);
  expect(
    await datePath.module.validateConfig!({ timezone: "Mars/Olympus" }),
  ).toEqual([expect.objectContaining({ path: "/timezone" })]);

  const shanghai = await createRuntime({
    template: "{year}/{month}/{day}/{hour}-{minute}-{second}",
    timezone: "Asia/Shanghai",
  });

  // 2026-12-06T23:30:09Z -> 2026-12-07 07:30:09 in Asia/Shanghai
  expect(await shanghai.generate(baseInput, context)).toEqual({
    logicalKey: "2026/12/07/07-30-09.webp",
  });

  // 2026-12-06T16:00:00Z -> exact midnight 2026-12-07 00:00:00 in Asia/Shanghai (never 24)
  expect(
    await shanghai.generate(
      {
        ...baseInput,
        record: {
          ...baseInput.record,
          createdAt: Date.UTC(2026, 11, 6, 16, 0, 0),
        },
      },
      context,
    ),
  ).toEqual({
    logicalKey: "2026/12/07/00-00-00.webp",
  });
});

test("validateConfig catches invalid timezones, syntax errors, trailing extensions, and empty-metadata path segments", async () => {
  const validate = templatePath.module.validateConfig!;

  expect(await validate({ template: DEFAULT_TEMPLATE })).toEqual([]);
  expect(await validate({ template: DEFAULT_TEMPLATE, timezone: "" })).toEqual(
    [],
  );
  expect(
    await validate({
      template: DEFAULT_TEMPLATE,
      timezone: "Asia/Shanghai",
      storageTemplate: "{ext}/{year}/{logical_key}",
    }),
  ).toEqual([]);

  // Invalid timezones
  for (const timezone of ["Mars/Olympus", " UTC "]) {
    const errors = await validate({
      template: DEFAULT_TEMPLATE,
      timezone,
      storageTemplate: "",
    });
    expect(errors).toEqual([expect.objectContaining({ path: "/timezone" })]);
  }

  // Trailing hardcoded file extensions
  for (const suffix of [
    ".jpg",
    ".JPEG",
    ".png",
    ".webp",
    ".{ext}",
    ".{ ext }",
  ]) {
    const errors = await validate({
      template: `{year}/{id}${suffix}`,
      timezone: "UTC",
      storageTemplate: "",
    });
    expect(errors).toHaveLength(1);
    expect(errors[0]!.path).toBe("/template");
    expect(errors[0]!.message).toContain("Extension is appended automatically");
  }

  // logical_key forbidden in public template
  const logicalInPublic = await validate({
    template: "prefix/{logical_key}",
    timezone: "UTC",
    storageTemplate: "",
  });
  expect(logicalInPublic).toEqual([
    expect.objectContaining({
      path: "/template",
      message: expect.stringContaining("logical_key"),
    }),
  ]);

  // Invalid templates: empty, slashes, unknown vars/modifiers, bad slices, bad literals, unclosed braces
  const badTemplates = [
    "",
    "   ",
    "/{id}",
    "{id}/",
    "{year}//{id}",
    "{year}/../{id}",
    "{year}/{unknown_var}",
    "{year}/{owner_id}",
    "{id | md5}",
    "{id[:0]}",
    "{id[0:0]}",
    "{id[5:2]}",
    "{id[-2:-5]}",
    "{id[8]}",
    "{id[]}",
    "{id[a:b]}",
    "{id[:8}",
    "{}",
    "{original_name || }",
    "{original_name || 'bad/slash'}",
    "{original_name || 'bad?query'}",
    "{year}/{id",
    "{year}/id}",
  ];
  for (const bad of badTemplates) {
    const errors = await validate({
      template: bad,
      timezone: "UTC",
      storageTemplate: "",
    });
    expect(errors).toEqual([expect.objectContaining({ path: "/template" })]);
  }

  // Sandbox dry-run catches missing fallback when optional values are empty
  for (const unsafeEmpty of [
    "{year}/{original_name}/{id[:8]}",
    "{original_name}",
    "{year}/{original_name}",
    "{year}/{original_name | slug}",
    "{year}/{width}/{id[:8]}",
  ]) {
    const errors = await validate({
      template: unsafeEmpty,
      timezone: "UTC",
      storageTemplate: "",
    });
    expect(errors).toEqual([
      expect.objectContaining({
        path: "/template",
        message: expect.stringContaining("fallback"),
      }),
    ]);
  }

  // Errors in storageTemplate point to /storageTemplate
  const storageErrors = await validate({
    template: "{id[:12]}",
    timezone: "UTC",
    storageTemplate: "{year}/{original_name}/{logical_key}",
  });
  expect(storageErrors).toEqual([
    expect.objectContaining({ path: "/storageTemplate" }),
  ]);
});

test("template path integrates end-to-end with upload profiles, format conversion, and 409 collision protection", async () => {
  const f = await fixture();
  try {
    const initialProfile = await f.app.configuration.profileEditor(f.profileId);
    // Default profile stays on builtin.random-path
    expect(initialProfile.path.pluginId).toBe("builtin.random-path");

    // Saving an invalid template-path config through Configuration fails cleanly with 400 CONFIG_INVALID
    await expect(
      f.app.configuration.saveProfileEditor(
        {
          ...initialProfile,
          expectedVersion: initialProfile.configVersion,
          path: {
            pluginId: "builtin.template-path",
            version: "1.0.0",
            config: {
              template: "{year}/{original_name}/{id[:8]}",
              timezone: "UTC",
              storageTemplate: "",
            },
          },
        },
        initialProfile.id,
      ),
    ).rejects.toMatchObject({
      code: "CONFIG_INVALID",
      status: 400,
    } satisfies Partial<AppError>);

    // Create an upload pipeline that converts PNG uploads to WebP
    const uploadPipeline = await f.app.configuration.savePipeline({
      name: "Convert to WebP",
      kind: "upload",
      steps: [
        {
          pluginId: "builtin.sharp",
          version: "1.0.0",
          config: { format: "webp" },
          onNotApplicable: "skip",
        },
      ],
    });

    const refreshed = await f.app.configuration.profileEditor(f.profileId);
    await f.app.configuration.saveProfileEditor(
      {
        ...refreshed,
        expectedVersion: refreshed.configVersion,
        uploadPipelineId: uploadPipeline.id,
        path: {
          pluginId: "builtin.template-path",
          version: "1.0.0",
          config: {
            template: "{original_name[:40] || 'image'}-{id[:8]}",
            timezone: "Asia/Shanghai",
            storageTemplate: "{ext}/{id[0:2]}/{logical_key}",
          },
        },
      },
      refreshed.id,
    );

    const uploadRes = await f.upload(undefined, f.png, "微信图片 (1).png");
    expect(uploadRes.status).toBe(201);
    const created = await uploadRes.json();
    const id8 = String(created.id).replaceAll("-", "").slice(0, 8);
    const id2 = id8.slice(0, 2);

    const record = (await f.app.db.read((tx) => tx.file(created.id)))!;
    expect(record.logical_key).toBe(`微信图片-1-${id8}.webp`);
    expect(record.storage_key).toBe(`webp/${id2}/微信图片-1-${id8}.webp`);
    expect(
      await Bun.file(`${f.root}/originals/${record.storage_key}`).exists(),
    ).toBe(true);

    const urlPath = new URL(created.url).pathname;
    const readRes = await f.request(urlPath);
    expect(readRes.status).toBe(200);
    expect(readRes.headers.get("content-type")).toBe("image/webp");
    await readRes.arrayBuffer();

    // Switch to a deterministic template without {id}: duplicate uploads return 409 without overwriting
    const beforeCollision = await f.app.configuration.profileEditor(
      f.profileId,
    );
    await f.app.configuration.saveProfileEditor(
      {
        ...beforeCollision,
        expectedVersion: beforeCollision.configVersion,
        uploadPipelineId: null,
        path: {
          pluginId: "builtin.template-path",
          version: "1.0.0",
          config: {
            template: "blog/{original_name || 'unnamed'}",
            timezone: "UTC",
            storageTemplate: "",
          },
        },
      },
      beforeCollision.id,
    );

    const firstFixed = await f.upload(undefined, f.png, "hero (1).png");
    expect(firstFixed.status).toBe(201);
    const secondFixed = await f.upload(undefined, f.png, "hero (1).png");
    expect(secondFixed.status).toBe(409);
  } finally {
    await f.close();
  }
});
