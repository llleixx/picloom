export {};

const outfile = process.argv[2] ?? "/out/picloom";

// Keep JIT and runtime APIs for external plugin Workers while removing CLI, build, test and unused subsystems.
const remove: Bun.Build.TrimFeature[] = [
  "bundler",
  "macros",
  "bun-info",
  "test",
  "lint",
  "fmt",
  "check",
  "install",
  "aot",
  "repl",
  "create",
  "upgrade",
  "run",
  "inspector",
  "profiler",
  "ffi",
  "webview",
  "terminal",
  "dialogs",
  "open-in-editor",
  "reload",
  "execve",
  "process-report",
  "shell",
  "secrets",
  "cron",
  "image",
  "intl-segmenter",
];

const result = await Bun.build({
  entrypoints: ["src/release.ts"],
  external: ["@img/sharp-libvips-*"],
  compile: {
    aot: false,
    outfile,
    trim: { remove },
  },
});

if (!result.success) {
  for (const log of result.logs) console.error(log);
  process.exit(1);
}
