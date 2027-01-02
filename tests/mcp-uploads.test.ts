import { expect, spyOn, test } from "bun:test";
import { EventEmitter } from "node:events";
import * as http from "node:http";
import { Readable } from "node:stream";
import { AppError } from "../src/core/errors";
import { fixture } from "./helpers";
import { call, issue, rpc } from "./mcp-helpers";

test("MCP upload discovery filters management-only profiles and never substitutes a different default", async () => {
  const f = await fixture();
  try {
    const first = await f.app.configuration.profileEditor(f.profileId);
    const second = await f.app.configuration.saveProfileEditor({
      ...first,
      name: "Not uploaded",
      path: { ...first.path, key: undefined },
    });
    const enabled = await f.app.configuration.savePipeline({
      kind: "upload",
      name: "Blog",
      steps: [
        {
          pluginId: "builtin.sharp",
          version: "1.0.0",
          config: {},
          enabledParams: ["w"],
          onNotApplicable: "abort",
        },
      ],
    });
    await f.app.configuration.saveProfileEditor(
      {
        ...first,
        expectedVersion: first.configVersion,
        uploadPipelineId: enabled.id,
      },
      first.id,
    );
    const changed = await f.request("/api/site-upload-default", "PUT", {
      profileId: second.id,
    });
    expect(changed.ok).toBe(true);
    for (const extra of ["site:configuration", "site:users"]) {
      const { token } = await (
        await f.request("/api/tokens", "POST", {
          name: "profile",
          scopes: ["files:upload", extra],
          profileIds: [first.id],
        })
      ).json();
      const list = await call(f, token, "get_upload_options");
      expect(list.structuredContent).toMatchObject({
        defaultProfileId: null,
        items: [{ id: first.id }],
      });
      expect(list.structuredContent.next).toBeTruthy();
      expect(JSON.stringify(list)).not.toContain(second.id);
      expect(list.structuredContent).not.toHaveProperty("localParameters");
      const local = await call(f, token, "get_upload_options", {
        includeLocalParameters: true,
        profileId: first.id,
      });
      expect(local.structuredContent.localParameters).toMatchObject([
        { stepIndex: 0, parameters: { w: { type: "integer", minimum: 1 } } },
      ]);
      expect(
        local.structuredContent.localParameters[0].parameters,
      ).not.toHaveProperty("q");
      for (const profileId of [undefined, second.id]) {
        expect(
          (
            await call(f, token, "get_upload_options", {
              includeLocalParameters: true,
              profileId,
            })
          ).isError,
        ).toBe(true);
        const rejected = await call(f, token, "upload_from_url", {
          url: "https://example.org/file.png",
          profileId,
        });
        expect(rejected.structuredContent.code).toBe("FORBIDDEN");
        expect(rejected.structuredContent.next).toContain("get_upload_options");
      }
    }
    const { token } = await issue(f, ["site:configuration"]);
    const list = await rpc(f, token, "tools/list");
    expect(list.tools.map((t: { name: string }) => t.name)).not.toContain(
      "get_upload_options",
    );
  } finally {
    await f.close();
  }
});

test("URL upload uses the native download once, with no delegated headers, and attaches existing tags to the result", async () => {
  const f = await fixture();
  const calls: http.RequestOptions[] = [];
  const network = spyOn(http, "request").mockImplementation(((
    options: http.RequestOptions,
    send: (response: Readable) => void,
  ) => {
    calls.push(options);
    const input = Object.assign(Readable.from([Buffer.from(f.png)]), {
      headers: {},
      statusCode: 200,
    });
    return Object.assign(new EventEmitter(), { end: () => send(input) });
  }) as typeof http.request);
  try {
    const { token } = await issue(f, ["files:upload"]);
    const { tools } = await rpc(f, token, "tools/list");
    expect(tools.map((t: { name: string }) => t.name).sort()).toEqual([
      "get_upload_options",
      "upload_from_url",
    ]);
    const list = await call(f, token, "get_upload_options");
    expect(list.structuredContent.defaultProfileId).toBe(f.profileId);
    const tag = await (
      await f.request("/api/tags", "POST", { name: "Release" })
    ).json();
    const url = "http://93.184.216.34/post.png";
    for (const args of [
      { url, params: { w: 24 } },
      { url, headers: { test: "unused" } },
      { url: "http://127.0.0.1/img" },
    ]) {
      expect((await call(f, token, "upload_from_url", args)).isError).toBe(
        true,
      );
    }
    expect(calls).toHaveLength(0);
    const imported = await call(f, token, "upload_from_url", {
      url,
      organization: { tagIds: [tag.id] },
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.headers).not.toHaveProperty("authorization");
    expect(calls[0]!.headers).not.toHaveProperty("cookie");
    expect(imported.isError).not.toBe(true);
    expect(imported.structuredContent.id).toBeTruthy();
    const file = await (
      await f.request("/api/files/" + imported.structuredContent.id)
    ).json();
    expect(file).toMatchObject({
      ...imported.structuredContent,
      tags: [{ id: tag.id }],
    });
    expect(JSON.stringify(imported)).not.toContain(url);
    const upload = f.app.files.upload.bind(f.app.files);
    const interrupted = spyOn(f.app.files, "upload").mockImplementationOnce(
      async (...args) => {
        await upload(...args);
        throw new AppError("TIMEOUT", "Test response loss", 504);
      },
    );
    const lost = await call(f, token, "upload_from_url", { url });
    interrupted.mockRestore();
    expect(lost.isError).toBe(true);
    expect(lost.structuredContent).toMatchObject({
      code: "TIMEOUT",
      outcome: "unknown",
    });
    expect(lost.structuredContent.next).not.toContain("search_images");
    expect(calls).toHaveLength(2);
    await f.app.files.sweep();
    expect(f.app.files.temporary.bytes).toBe(0);
  } finally {
    network.mockRestore();
    await f.close();
  }
});
