import { expect, test } from "bun:test";
import {
  mkdtemp,
  mkdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { extractPackageArchive } from "../src/infra/package-staging";
import { fixture } from "./helpers";
import { list } from "tar";

const repository = resolve(
  process.env.PICLOOM_TOOLING_DIR ??
    resolve(import.meta.dir, "../../picloom-tooling"),
);

async function runCommand(
  cmd: string[],
  cwd: string,
  success: boolean,
  path: string,
) {
  const child = Bun.spawn(cmd, {
    cwd,
    env: { ...process.env, NODE_PATH: "", PATH: path },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  if (success && code !== 0)
    throw new Error(`${cmd.join(" ")} failed (${code})\n${stdout}\n${stderr}`);
  return { code, stdout, stderr };
}

// Explicit opt-in: downloads dependencies. Child commands can only find Bun on PATH.
const toolingTest =
  process.env.PICLOOM_TEST_PLUGIN_TOOLING === "1" ? test : test.skip;
toolingTest(
  "packed SDK and creator work outside the repo and produce installable plugins",
  async () => {
    const root = await mkdtemp(join(tmpdir(), "picloom-tooling-"));
    const f = await fixture();
    try {
      const bin = join(root, "bin");
      await mkdir(bin);
      await symlink(process.execPath, join(bin, "bun"));
      await symlink(process.execPath, join(bin, "bunx"));
      expect(Bun.which("node", { PATH: bin })).toBeNull();
      expect(Bun.which("npm", { PATH: bin })).toBeNull();
      expect(Bun.which("zip", { PATH: bin })).toBeNull();
      const run = (cmd: string[], cwd: string, success = true) =>
        runCommand(cmd, cwd, success, bin);
      await mkdir(join(repository, "plugin-sdk/dist"), { recursive: true });
      await writeFile(
        join(repository, "plugin-sdk/dist/removed-module.d.ts"),
        "export {};\n",
      );
      await run(["bun", "run", "build:rules"], repository);
      await run(["bun", "run", "build:plugin-sdk"], repository);
      const pack = async (directory: string) => {
        const output = join(root, directory.replaceAll("/", "-") + ".tgz");
        await run(
          [
            "bun",
            "pm",
            "pack",
            "--ignore-scripts",
            "--filename",
            output,
            "--quiet",
          ],
          join(repository, directory),
        );
        const entries: string[] = [];
        await list({
          file: output,
          onReadEntry: (entry) => {
            entries.push(entry.path);
          },
        });
        expect(entries.some((path) => path.includes("node_modules"))).toBe(
          false,
        );
        expect(entries).toContain("package/package.json");
        expect(entries).not.toContain("package/dist/removed-module.d.ts");
        return output;
      };
      await run(["bun", "run", "build:plugin-tools"], repository);
      const rules = await pack("package-rules");
      const sdk = await pack("plugin-sdk");
      const tools = await pack("tools/plugin-tools");
      const creator = await pack("tools/create-plugin");
      const launcher = join(root, "launcher");
      await mkdir(launcher);
      await writeFile(join(launcher, "package.json"), '{"private":true}');
      await run(["bun", "add", "--ignore-scripts", creator], launcher);
      const cli = join(
        launcher,
        "node_modules/@picloom/create-plugin/index.js",
      );
      await run([cli, "--help"], root);
      const project = join(root, "my-plugin");
      await run(["bun", "create", "@picloom/plugin", project], launcher);
      expect(await Bun.file(join(project, ".gitignore")).exists()).toBe(true);
      expect(await Bun.file(join(project, "plugin.json")).exists()).toBe(false);
      const sourcePath = join(project, "src/index.ts");
      const originalSource = await readFile(sourcePath, "utf8");
      expect(originalSource).toContain('id: "example.my-plugin"');
      const conflict = await run([cli, project], root, false);
      expect(conflict.code).not.toBe(0);
      expect(await readFile(sourcePath, "utf8")).toBe(originalSource);
      expect((await run([cli, "--unknown"], root, false)).code).not.toBe(0);

      const storageStarter = join(root, "my-storage");
      await run(
        [
          "bun",
          "create",
          "@picloom/plugin",
          storageStarter,
          "--kind",
          "storage",
        ],
        launcher,
      );
      expect(
        await readFile(join(storageStarter, "src/index.ts"), "utf8"),
      ).toContain('kind: "storage"');

      const packagePath = join(project, "package.json");
      const pkg = await Bun.file(packagePath).json();
      pkg.devDependencies["@picloom/plugin-sdk"] = `file:${sdk}`;
      pkg.devDependencies["@picloom/plugin-tools"] = `file:${tools}`;
      pkg.overrides = { "@picloom/package-rules": `file:${rules}` };
      expect(await Bun.file(join(project, "scripts/build.ts")).exists()).toBe(
        false,
      );
      await Bun.write(packagePath, JSON.stringify(pkg));
      await run(["bun", "install", "--ignore-scripts"], project);
      await run(["bun", "run", "typecheck"], project);
      await run(["bun", "run", "check"], project);
      await run(["bun", "run", "build"], project);

      let currentId = "example.my-plugin";
      let currentVersion = "0.1.0";
      const artifact = () =>
        join(project, "dist", `${currentId}-${currentVersion}.zip`);
      const install = async () => {
        const bytes = await Bun.file(artifact()).bytes();
        expect([...extractPackageArchive(bytes).keys()].sort()).toEqual([
          "LICENSE",
          "index.js",
          "plugin.json",
        ]);
        const form = new FormData();
        form.set("file", new File([bytes], "plugin.zip"));
        const inspection = await f.request(
          "/api/plugins/inspect",
          "POST",
          form,
        );
        expect(inspection.status).toBe(200);
        const installed = await f.request("/api/plugins/install", "POST", {
          ticket: (await inspection.json()).ticket,
          confirmTrusted: true,
        });
        expect(installed.status).toBe(201);
        expect((await installed.json()).status).toBe("loaded");
      };
      await install();
      const profile = await f.app.configuration.profileEditor(f.profileId);
      await f.app.configuration.saveProfileEditor(
        {
          ...profile,
          expectedVersion: profile.configVersion,
          path: {
            pluginId: currentId,
            version: currentVersion,
            config: {},
          },
        },
        profile.id,
      );
      const uploaded = await f.upload();
      expect(uploaded.status).toBe(201);
      const file = await uploaded.json();
      const row = await f.app.db.read((r) => r.file(file.id));
      expect(row?.logical_key).toMatch(/^\d{4}\/\d{2}\/\d{2}\/[^/]+\.png$/);
      const download = await f.request(new URL(file.url).pathname);
      expect(download.status).toBe(200);
      await download.arrayBuffer();

      currentVersion = "0.1.1";
      await Bun.write(
        sourcePath,
        originalSource
          .replace('version: "0.1.0"', 'version: "0.1.1"')
          .replace("`${date}/", "`updated/${date}/"),
      );
      await run(["bun", "run", "check"], project);
      await run(["bun", "run", "build"], project);
      await install();
      const beforeUpgrade = await f.app.configuration.profileEditor(
        f.profileId,
      );
      expect(beforeUpgrade.path.version).toBe("0.1.0");
      const preview = await f.app.plugins.previewUpgrade(
        beforeUpgrade.path.key!,
        currentVersion,
      );
      await f.app.configuration.saveProfileEditor(
        {
          ...beforeUpgrade,
          expectedVersion: beforeUpgrade.configVersion,
          path: preview.configuration,
        },
        beforeUpgrade.id,
      );
      const upgradedUpload = await f.upload();
      expect(upgradedUpload.status).toBe(201);
      const upgradedFile = await upgradedUpload.json();
      const upgradedRow = await f.app.db.read((r) => r.file(upgradedFile.id));
      expect(upgradedRow?.logical_key).toStartWith("updated/");

      // Validate SDK declarations and Sharp types using a second real stage implementation.
      currentId = "example.resize";
      currentVersion = "1.0.0";
      const processor = await readFile(
        resolve(import.meta.dir, "../examples/processor/src/index.ts"),
        "utf8",
      );
      await Bun.write(sourcePath, processor);
      await run(["bun", "run", "check"], project);
      await run(["bun", "run", "build"], project);
      await install();
      const pipeline = await f.app.configuration.savePipeline({
        name: "Standalone SDK resize",
        kind: "upload",
        steps: [
          {
            pluginId: currentId,
            version: currentVersion,
            config: { width: 8 },
            enabledParams: [],
            onNotApplicable: "abort",
          },
        ],
      });
      const updatedProfile = await f.app.configuration.profileEditor(
        f.profileId,
      );
      await f.app.configuration.saveProfileEditor(
        {
          ...updatedProfile,
          expectedVersion: updatedProfile.configVersion,
          uploadPipelineId: pipeline.id,
        },
        updatedProfile.id,
      );
      const resized = await f.upload();
      expect(resized.status).toBe(201);
      const resizedFile = await resized.json();
      const resizedRow = await f.app.db.read((r) => r.file(resizedFile.id));
      expect(resizedRow?.width).toBe(8);

      async function rejectBuild(message: string, source: string) {
        await Bun.write(sourcePath, source);
        await Bun.write(artifact(), "stale archive");
        const result = await run(["bun", "run", "build"], project, false);
        expect(result.code).not.toBe(0);
        expect(result.stderr).toContain(message);
        expect(await Bun.file(artifact()).exists()).toBe(false);
      }
      await rejectBuild(
        "SemVer",
        processor.replace('version: "1.0.0"', 'version: "not-semver"'),
      );
      await rejectBuild(
        "author",
        processor.replace(
          'kind: "processor",',
          'kind: "processor", author: " ",',
        ),
      );
      await rejectBuild(
        "do not import the Sharp runtime",
        'import sharp from "sharp"; console.log(sharp);\n' + processor,
      );
      await rejectBuild(
        "Could not resolve",
        'import missing from "picloom-test-missing-dependency"; console.log(missing);\n' +
          processor,
      );
    } finally {
      await f.close();
      await rm(root, { recursive: true, force: true });
    }
  },
  180_000,
);

toolingTest(
  "theme SDK type-checks in an independent project without host or plugin SDK",
  async () => {
    const root = await mkdtemp(join(tmpdir(), "picloom-theme-sdk-"));
    try {
      const path = process.env.PATH!;
      await runCommand(
        ["bun", "run", "build:theme-sdk"],
        repository,
        true,
        path,
      );
      const archive = join(root, "theme-sdk.tgz");
      await runCommand(
        [
          "bun",
          "pm",
          "pack",
          "--ignore-scripts",
          "--filename",
          archive,
          "--quiet",
        ],
        join(repository, "theme-sdk"),
        true,
        path,
      );
      await writeFile(
        join(root, "package.json"),
        JSON.stringify({
          private: true,
          type: "module",
          devDependencies: {
            "@picloom/theme-sdk": "file:./theme-sdk.tgz",
          },
        }),
      );
      await runCommand(["bun", "install"], root, true, path);
      await writeFile(
        join(root, "index.ts"),
        `
import { defineTheme, type Manifest, type ThemeModule, type ThemeContext } from "@picloom/theme-sdk";
const manifest: Manifest = { id:"standalone.theme", version:"1.0.0", apiVersion:1, defaultLocale:"en-US", messages:{"en-US":{"package.name":"Standalone"}}, pages:{home:{entry:"entry.js"}}, configSchema:{type:"object",properties:{heading:{type:"string","x-localized":true}}} };
export const module: ThemeModule = { mount(element: HTMLElement, ctx: ThemeContext) { const stop=ctx.subscribe(snapshot=>{element.textContent=ctx.t("package.name")+ctx.localized(ctx.config.heading)+snapshot.locale}); return {dispose:stop}; } };
export default defineTheme({
  id: "standalone.theme",
  version: "1.0.0",
  defaultLocale: "en-US",
  messages: { "en-US": { "package.name": "Standalone" } },
  configSchema: {
    type: "object",
    properties: { heading: { type: "string", "x-localized": true } },
  },
  mount(element, ctx) {
    element.textContent = ctx.t("package.name") + ctx.localized(ctx.config.heading);
    return { dispose() {} };
  },
});
`,
      );
      await writeFile(
        join(root, "tsconfig.json"),
        JSON.stringify({
          compilerOptions: {
            strict: true,
            noEmit: true,
            moduleResolution: "Bundler",
            module: "ESNext",
            target: "ES2022",
            lib: ["ES2022", "DOM"],
          },
        }),
      );
      await runCommand(
        ["bun", "check", "--no-script", "index.ts"],
        root,
        true,
        path,
      );
      const text = await readFile(
        join(root, "node_modules/@picloom/theme-sdk/dist/index.d.ts"),
        "utf8",
      );
      expect(text).not.toContain("../shared");
      expect(text).not.toContain("plugin-sdk");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
  180_000,
);
