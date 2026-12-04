import { mkdir, copyFile, readdir, rm } from "node:fs/promises";
import { resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
const cli = resolve(root, "node_modules/@picloom/plugin-tools/dist/cli.js");
const names = ["path", "storage", "processor", "access", "post-save"];
await mkdir(resolve(root, "outputs/examples"), { recursive: true });
for (const name of names) {
  await rm(resolve(root, "outputs/examples", `${name}.zip`), { force: true });
}
for (const name of names) {
  const directory = resolve(import.meta.dir, name);
  const result = Bun.spawn([process.execPath, cli, "build"], {
    cwd: directory,
    stdout: "inherit",
    stderr: "inherit",
  });
  if (await result.exited) throw new Error(`Failed to build ${name}`);
  const distDir = resolve(directory, "dist");
  const zipName = (await readdir(distDir)).find((f) => f.endsWith(".zip"));
  if (!zipName) throw new Error(`Missing built archive for ${name}`);
  const archive = resolve(root, "outputs/examples", `${name}.zip`);
  await copyFile(resolve(distDir, zipName), archive);
  console.log(archive);
}
