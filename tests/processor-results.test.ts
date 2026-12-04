import { expect, test } from "bun:test";
import {
  definePlugin,
  type UploadPlugin,
  type UploadProcessInput,
} from "@picloom/plugin-sdk";
import { fixture } from "./helpers";

for (const stage of ["upload", "access"] as const) {
  test(`${stage} rejects malformed processor results before continuing the pipeline`, async () => {
    const f = await fixture();
    let processResult: unknown = { status: "pass" };
    let followingCalls = 0;
    let replace = false;
    const descriptor = {
      ...(stage === "access" ? { cacheable: false } : {}),
      configSchemaVersion: 1,
      configSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      } as const,
      async createInstance() {
        return {
          async process(input: Pick<UploadProcessInput, "writeOutput">) {
            if (replace) {
              const output = await input.writeOutput(new Uint8Array(f.png));
              return { status: "replace" as const, output };
            }
            return processResult as Awaited<
              ReturnType<UploadPlugin["process"]>
            >;
          },
        };
      },
    };
    try {
      const original = await (await f.upload()).json();
      f.app.plugins.register(
        definePlugin({
          defaultLocale: "en-US",
          messages: {
            "en-US": {
              "package.name": "Results",
            },
          },
          id: "test.results",
          kind: "processor",
          version: "1.0.0",
          apiVersion: 1,
          stages: { [stage]: descriptor },
        }),
        { source: "external" },
      );
      f.app.plugins.register(
        definePlugin({
          defaultLocale: "en-US",
          messages: {
            "en-US": {
              "package.name": "Following",
            },
          },
          id: "test.following",
          kind: "processor",
          version: "1.0.0",
          apiVersion: 1,
          stages: {
            [stage]: {
              ...descriptor,
              async createInstance() {
                return {
                  async process() {
                    followingCalls++;
                    return { status: "pass" as const };
                  },
                };
              },
            },
          },
        }),
        { source: "external" },
      );
      const existing =
        stage === "access"
          ? (await f.app.configuration.pipelines()).find(
              (p) => p.kind === "access",
            )!
          : undefined;
      const chain = await f.app.configuration.savePipeline(
        {
          name: "Validate results",
          kind: stage,
          ...(existing ? { expectedVersion: existing.configVersion } : {}),
          steps: [
            {
              pluginId: "test.results",
              version: "1.0.0",
              config: {},
              onNotApplicable: "skip",
            },
            {
              pluginId: "test.following",
              version: "1.0.0",
              config: {},
              onNotApplicable: "abort",
            },
          ],
        },
        existing?.id,
      );
      if (stage === "upload") {
        const profile = await f.app.configuration.profileEditor(f.profileId);
        await f.app.configuration.saveProfileEditor(
          {
            ...profile,
            expectedVersion: profile.configVersion,
            uploadPipelineId: chain.id,
          },
          profile.id,
        );
      }
      const request = () =>
        stage === "upload"
          ? f.upload()
          : f.request(new URL(original.url).pathname);
      const assertInvalid = async (code = "PROCESSING_RESULT_INVALID") => {
        const before = followingCalls;
        const response = await request();
        const body = await response.text();
        expect(response.status).toBe(500);
        expect(JSON.parse(body).error.code).toBe(code);
        expect(followingCalls).toBe(before);
      };
      for (const value of [
        undefined,
        null,
        [],
        "pass",
        {},
        { status: "replcae" },
        { status: "unsupported", reason: 1 },
        { status: "unsupported", reason: { key: "reason" } },
        { status: "unsupported", organization: { tagIds: [] } },
        { status: ["pass"] },
        { status: ["replace"] },
        { status: ["reject"], reason: "Policy rejected" },
        { status: "reject" },
        { status: "reject", reason: 1 },
        { status: "reject", reason: { key: "reason" } },
        { status: "replace" },
        { status: "replace", output: null },
        { status: "replace", output: 1 },
      ]) {
        processResult = value;
        await assertInvalid();
      }
      processResult = { status: "replace", output: { foreign: true } };
      await assertInvalid("PLUGIN_OUTPUT");
      // Valid skip/pass results still continue; malformed unsupported cannot exploit skip.
      for (const status of ["pass", "unsupported"]) {
        processResult = Object.freeze({ status });
        const before = followingCalls;
        const response = await request();
        expect(response.status).toBe(stage === "upload" ? 201 : 200);
        await response.arrayBuffer();
        expect(followingCalls).toBe(before + 1);
      }
      await f.app.configuration.savePipeline(
        {
          ...chain,
          expectedVersion: chain.configVersion,
          steps: chain.steps.map((step) => ({
            ...step,
            onNotApplicable: "abort",
          })),
        },
        chain.id,
      );
      processResult = Object.freeze({
        status: "unsupported",
        reason: "Unsupported input",
      });
      const beforeAbort = followingCalls;
      const aborted = await request();
      expect(aborted.status).toBe(422);
      expect((await aborted.json()).error).toMatchObject({
        code: "REJECTED",
        message: "Unsupported input",
      });
      expect(followingCalls).toBe(beforeAbort);
      processResult = { status: "reject", reason: "Policy rejected" };
      const rejected = await request();
      expect(rejected.status).toBe(422);
      expect((await rejected.json()).error.code).toBe("REJECTED");
      replace = true;
      const replaced = await request();
      expect(replaced.status).toBe(stage === "upload" ? 201 : 200);
      await replaced.arrayBuffer();
    } finally {
      await f.close();
    }
  });
}
