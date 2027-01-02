import { expect, spyOn, test } from "bun:test";
import { definePlugin } from "@picloom/plugin-sdk";
import { entity } from "../src/persistence/port";
import sharp from "sharp";
import { AppError } from "../src/core/errors";
import { fixture } from "./helpers";
import { call, issue, rpc } from "./mcp-helpers";

test("MCP search matches the REST page, with no storage or image bytes", async () => {
  const f = await fixture();
  try {
    const { token } = await issue(f, ["site:files"]);
    const first = await (await f.upload()).json();
    const second = await (await f.upload()).json();
    const response = await f.request(
      "/api/files?status=ready&owner=me&limit=1",
      "GET",
      undefined,
      token,
    );
    const [expected] = await response.json();
    const found = await call(f, token, "search_images", { limit: 1 });
    expect(found.isError).not.toBe(true);
    expect(found.structuredContent).toMatchObject({
      total: Number(response.headers.get("x-total-count")),
      nextOffset: 1,
      items: [{ id: expected.id, url: expected.url, width: 40, height: 20 }],
    });
    const item = found.structuredContent.items[0];
    expect(item).not.toHaveProperty("storageKey");
    expect(item).not.toHaveProperty("guestIp");
    expect(found.content.map((c: { type: string }) => c.type)).toEqual([
      "text",
    ]);
    const more = await call(f, token, "search_images", { limit: 1, offset: 1 });
    expect(more.structuredContent.nextOffset).toBeNull();
    expect([item.id, more.structuredContent.items[0].id].sort()).toEqual(
      [first.id, second.id].sort(),
    );
    expect((await call(f, token, "search_images", { limit: 26 })).isError).toBe(
      true,
    );
  } finally {
    await f.close();
  }
});

test("get_image resolves current public paths, validates active variants and only attaches requested thumbnails", async () => {
  const f = await fixture();
  try {
    const { token } = await issue(f, ["files:read"]);
    f.app.config.imageOrigin = "https://cdn.example.org";
    const original = await (await f.upload()).json();
    const path = new URL(original.url).pathname;
    const image = await call(f, token, "get_image", { path });
    expect(image.structuredContent).toMatchObject({
      id: original.id,
      url: original.url,
    });
    expect(image.content.map((c: { type: string }) => c.type)).toEqual([
      "text",
    ]);
    const file = await (
      await f.upload(
        undefined,
        await sharp(f.png).resize(640, 320).jpeg().toBuffer(),
        "photo.jpg",
      )
    ).json();
    await f.app.files.sweep();
    const replaced = await f.request(
      "/api/files/" + original.id + "/replace",
      "POST",
      {
        replacementId: file.id,
        replacementPath: new URL(file.url).pathname,
      },
    );
    expect(replaced.ok).toBe(true);
    const options = await call(f, token, "get_link_options");
    expect(options.structuredContent.groups[0].parameters.w).toMatchObject({
      type: "integer",
      minimum: 1,
    });
    const next = await call(f, token, "get_image", {
      path,
      accessParams: { w: 320 },
      includeThumbnail: true,
    });
    expect(next.structuredContent).toMatchObject({
      id: file.id,
      width: 640,
      url: original.url,
      variantUrl: original.url + "?w=320",
    });
    expect(next.content.map((c: { type: string }) => c.type)).toEqual([
      "text",
      "image",
    ]);
    expect(next.content[1].mimeType).toBe("image/webp");
    for (const [query, width] of [
      ["?w=320", 320],
      ["", 640],
    ] as const) {
      const bytes = await (await f.request(path + query)).arrayBuffer();
      expect((await sharp(Buffer.from(bytes)).metadata()).width).toBe(width);
    }
    const id = file.id;
    for (const args of [
      { id, path },
      {},
      { path: original.url },
      { id: "missing" },
      { id, accessParams: { w: 0 } },
      { id, accessParams: { unknown: 44 } },
    ]) {
      expect((await call(f, token, "get_image", args)).isError).toBe(true);
    }
    const chain = (await f.app.configuration.pipelines()).find(
      (p) => p.kind === "access",
    )!;
    f.app.plugins.register(
      definePlugin({
        id: "test.limit-width",
        kind: "processor",
        version: "1.0.0",
        defaultLocale: "en-US",
        messages: { "en-US": { "package.name": "Limit width" } },
        stages: {
          access: {
            configSchemaVersion: 1,
            configSchema: { type: "object", properties: {} },
            paramsSchema: {
              type: "object",
              properties: { w: { type: "integer", maximum: 100 } },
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
    const constrained = await f.app.configuration.savePipeline(
      {
        ...chain,
        expectedVersion: chain.configVersion,
        steps: [
          ...chain.steps,
          {
            pluginId: "test.limit-width",
            version: "1.0.0",
            enabledParams: ["w"],
            config: {},
            onNotApplicable: "abort",
          },
        ],
      },
      chain.id,
    );
    const invalid = await call(f, token, "get_image", {
      id,
      accessParams: { w: 320 },
    });
    expect(invalid.structuredContent).toMatchObject({
      code: "INVALID_PARAMS",
      fields: [{ path: "/accessParams/w" }],
    });
    expect(
      (await call(f, token, "get_image", { id, accessParams: { w: 20 } }))
        .structuredContent.variantUrl,
    ).toBe(original.url + "?w=20");
    await f.app.configuration.savePipeline(
      { ...constrained, steps: [], expectedVersion: constrained.configVersion },
      chain.id,
    );
    expect(
      (await call(f, token, "get_image", { id, accessParams: { w: 320 } }))
        .isError,
    ).toBe(true);
    expect(
      (await call(f, token, "get_link_options")).structuredContent.groups,
    ).toEqual([]);
  } finally {
    await f.close();
  }
});

test("a write-only organization grant can create categories and report partial and total failures without reading the library", async () => {
  const f = await fixture();
  try {
    const { token } = await issue(f, ["files:organize"]);
    const { token: read } = await issue(f, ["files:read"]);
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) ids.push((await (await f.upload()).json()).id);
    await f.app.files.sweep();
    await expect(
      call(f, token, "find_categories", { kind: "tag" }),
    ).rejects.toThrow("find_categories");
    for (const kind of ["tag", "collection"] as const) {
      const name = "Launch";
      const created = await call(f, token, "create_category", { kind, name });
      const target = created.structuredContent.id;
      expect(target).toBeTruthy();
      const duplicate = await call(f, token, "create_category", { kind, name });
      expect(duplicate.isError).toBe(true);
      expect(duplicate.structuredContent).toMatchObject({ code: "CONFLICT" });
      expect(duplicate.structuredContent.next).toContain("files:read");
      expect(JSON.stringify(duplicate)).not.toContain(target);
      const found = await call(f, read, "find_categories", { kind, q: "Laun" });
      expect(found.structuredContent.items).toEqual([{ id: target, name }]);
      const add = [target];
      expect(
        (await call(f, token, "organize_images", { kind, ids, add }))
          .structuredContent.succeeded,
      ).toEqual(ids);
      const audit = spyOn(console, "info").mockImplementation(() => {});
      try {
        const partial = await call(f, token, "organize_images", {
          kind,
          ids: [...ids.slice(0, 2), "gone"],
          remove: add,
        });
        expect(partial.isError).not.toBe(true);
        expect(partial.structuredContent.requestId).toBeTruthy();
        expect(partial.structuredContent).toMatchObject({
          succeeded: ids.slice(0, 2),
          failed: [{ id: "gone", code: "NOT_FOUND" }],
        });
        const writes = audit.mock.calls
          .map(([line]) => String(line))
          .filter((line) => line.includes('"event":"management_write"'));
        expect(writes).toHaveLength(1);
        expect(JSON.parse(writes[0]!)).toMatchObject({
          operationId: kind === "tag" ? "batchTags" : "batchCollections",
          requestId: partial.structuredContent.requestId,
        });
      } finally {
        audit.mockRestore();
      }
      const filtered = await call(
        f,
        read,
        "search_images",
        kind === "tag" ? { tag: add } : { collection: target },
      );
      expect(
        filtered.structuredContent.items.map((v: { id: string }) => v.id),
      ).toEqual([ids[2]]);
      for (const args of [
        { ids: ["gone"], add },
        { ids: [ids[0], ids[0]], add },
        { ids },
        { ids, add, remove: add },
        { ids, add: ["deleted"] },
      ]) {
        expect(
          (await call(f, token, "organize_images", { kind, ...args })).isError,
        ).toBe(true);
      }
    }
  } finally {
    await f.close();
  }
});

test("MCP honors owner boundaries, including guest images and blocked thumbnails", async () => {
  const f = await fixture();
  try {
    const { token: personal } = await issue(f, [
      "files:read",
      "files:organize",
    ]);
    const { token: site } = await issue(f, ["site:files"]);
    const member = await (
      await f.request("/api/users", "POST", {
        username: "member",
        role: "member",
        password: "test-password",
      })
    ).json();
    const own = await (await f.upload()).json();
    await f.app.files.sweep();
    const guest = entity(),
      foreign = entity();
    await f.app.db.transaction(async (r) => {
      const base = (await r.file(own.id))!;
      await r.insertFile({
        ...base,
        ...guest,
        owner_id: null,
        guest_ip: "192.0.2.12",
        logical_key: "guest.png",
        storage_key: "guest-store",
      });
      await r.insertFile({
        ...base,
        ...foreign,
        owner_id: member.id,
        logical_key: "private.png",
        storage_key: "private-store",
      });
    });
    for (const token of [personal, site]) {
      const { tools } = await rpc(f, token, "tools/list");
      for (const [toolName, field] of [
        ["search_images", "owner"],
        ["search_images", "source"],
        ["find_categories", "ownerId"],
        ["create_category", "ownerId"],
      ] as const) {
        const tool = tools.find(
          (item: { name: string }) => item.name === toolName,
        );
        expect(field in tool.inputSchema.properties).toBe(token === site);
      }
      const found = await call(f, token, "search_images");
      expect(found.structuredContent.total).toBe(1);
      expect(found.structuredContent.items[0].id).toBe(own.id);
    }
    for (const [toolName, args] of [
      ["search_images", { owner: member.id }],
      ["search_images", { owner: "all" }],
      ["search_images", { source: "mock" }],
      ["find_categories", { kind: "tag", ownerId: member.id }],
      ["create_category", { kind: "tag", ownerId: member.id, name: "test" }],
    ] as const)
      expect((await call(f, personal, toolName, args)).isError).toBe(true);
    const sitePage = await call(f, site, "search_images", { owner: "all" });
    const rest = await f.request(
      "/api/files?status=ready",
      "GET",
      undefined,
      site,
    );
    expect(sitePage.structuredContent.total).toBe(3);
    expect(
      sitePage.structuredContent.items.map((item: { id: string }) => item.id),
    ).toEqual((await rest.json()).map((item: { id: string }) => item.id));
    expect(JSON.stringify(sitePage)).not.toContain("192.0.2.12");
    const owner = await call(f, site, "search_images", { owner: member.id });
    expect(owner.structuredContent.items[0].id).toBe(foreign.id);
    const guests = await call(f, site, "search_images", { owner: "guest" });
    expect(guests.structuredContent.items[0].id).toBe(guest.id);
    expect(JSON.stringify(guests)).not.toContain("192.0.2.12");
    for (const id of [foreign.id, guest.id]) {
      expect(
        (await call(f, personal, "get_image", { id, includeThumbnail: true }))
          .structuredContent.code,
      ).toBe("NOT_FOUND");
    }
    const tag = await call(f, personal, "create_category", {
      kind: "tag",
      name: "own",
    });
    const scoped = await call(f, site, "organize_images", {
      kind: "tag",
      ids: [foreign.id, guest.id],
      add: [tag.structuredContent.id],
    });
    expect(scoped.isError).toBe(true);
    expect(scoped.structuredContent.failed).toHaveLength(2);
    await f.app.db.transaction(async (r) => {
      const current = (await r.file(own.id))!;
      await r.saveFile({ ...current, status: "blocked" }, "ready");
    });
    for (const args of [
      { includeThumbnail: true },
      { accessParams: { w: 20 } },
    ]) {
      expect(
        (await call(f, personal, "get_image", { id: own.id, ...args })).isError,
      ).toBe(true);
    }
  } finally {
    await f.close();
  }
});

test("one batch edits 100 files, with one audit record and intact pagination for long URLs", async () => {
  const f = await fixture();
  try {
    const { token } = await issue(f, ["files:read", "files:organize"]);
    const original = await (await f.upload()).json();
    await f.app.files.sweep();
    const ids: string[] = [];
    const broad = "图".repeat(110);
    await f.app.db.transaction(async (r) => {
      const file = (await r.file(original.id))!;
      for (let n = 0; n < 100; n++) {
        const row = entity();
        const key = "archive/" + broad + n + ".jpg";
        await r.insertFile({
          ...file,
          ...row,
          logical_key: key,
          storage_key: key,
        });
        ids.push(row.id);
      }
    });
    const batch = await call(f, token, "create_category", {
      kind: "tag",
      name: "long",
    });
    const add = [batch.structuredContent.id];
    const audit = spyOn(console, "info").mockImplementation(() => {});
    try {
      const tagged = await call(f, token, "organize_images", {
        kind: "tag",
        ids,
        add,
      });
      expect(tagged.structuredContent.succeeded).toEqual(ids);
      const lines = audit.mock.calls
        .map((line) => String(line[0]))
        .filter((line) => line.includes('"operationId":"batchTags"'));
      expect(lines).toHaveLength(1);
      expect(lines[0]).not.toContain(add[0]);
      expect(lines[0]).not.toContain(token);
      expect(lines[0]).not.toContain(ids[0]!);
    } finally {
      audit.mockRestore();
    }
    const found = (await call(f, token, "search_images", { tag: add }))
      .structuredContent;
    expect(found.total).toBe(100);
    expect(found.items.length).toBeGreaterThan(0);
    expect(found.items.length).toBeLessThan(10);
    expect(Buffer.byteLength(JSON.stringify(found))).toBeLessThanOrEqual(8192);
    expect(found.nextOffset).toBe(found.items.length);
    const next = (
      await call(f, token, "search_images", {
        tag: add,
        offset: found.nextOffset,
      })
    ).structuredContent;
    expect(new Set([...found.items, ...next.items].map((i) => i.id)).size).toBe(
      found.items.length + next.items.length,
    );
    for (const item of found.items)
      expect(decodeURIComponent(item.url)).toContain(broad);
  } finally {
    await f.close();
  }
});

test("category conflicts and lost responses return only verified exact matches in the requested owner scope", async () => {
  const f = await fixture();
  try {
    const { token } = await issue(f, ["site:files"]);
    const member = await (
      await f.request("/api/users", "POST", {
        username: "author",
        role: "member",
        password: "test-password",
      })
    ).json();
    for (const kind of ["tag", "collection"]) {
      await call(f, token, "create_category", { kind, name: "Café" });
      const args = { kind, ownerId: member.id };
      await call(f, token, "create_category", { ...args, name: "A Café" });
      const created = await call(f, token, "create_category", {
        ...args,
        name: "Café",
      });
      const duplicate = await call(f, token, "create_category", {
        ...args,
        name: "  CAFE\u0301  ",
      });
      expect(duplicate.isError).toBe(true);
      expect(duplicate.structuredContent).toMatchObject({
        code: "CONFLICT",
        existing: { id: created.structuredContent.id, name: "Café" },
      });
    }
    const create = f.app.organization.createTag.bind(f.app.organization);
    const interrupted = spyOn(
      f.app.organization,
      "createTag",
    ).mockImplementationOnce(async (...args) => {
      await create(...args);
      throw new AppError("TIMEOUT", "Test response loss", 504);
    });
    const lost = await call(f, token, "create_category", {
      kind: "tag",
      name: "Editorial",
    });
    interrupted.mockRestore();
    const found = await call(f, token, "find_categories", {
      kind: "tag",
      q: "Editorial",
    });
    expect(lost.structuredContent).toMatchObject({
      code: "TIMEOUT",
      existing: found.structuredContent.items[0],
    });
  } finally {
    await f.close();
  }
});
