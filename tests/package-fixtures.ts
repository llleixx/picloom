import { crc32, deflateRawSync } from "node:zlib";
import { pathToFileURL } from "node:url";

export function zip(
  entries: Record<string, string | Uint8Array>,
  options: { deflate?: boolean; mode?: number } = {},
) {
  const locals: Buffer[] = [],
    central: Buffer[] = [];
  let offset = 0;
  for (const [path, text] of Object.entries(entries)) {
    const name = Buffer.from(path),
      data = Buffer.from(text),
      raw = options.deflate ? deflateRawSync(data) : data,
      method = options.deflate ? 8 : 0,
      crc = crc32(data) >>> 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x800, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(raw.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, raw);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50);
    c.writeUInt16LE(0x314, 4);
    c.writeUInt16LE(20, 6);
    c.writeUInt16LE(0x800, 8);
    c.writeUInt16LE(method, 10);
    c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(raw.length, 20);
    c.writeUInt32LE(data.length, 24);
    c.writeUInt16LE(name.length, 28);
    c.writeUInt32LE(((options.mode ?? 0x81a4) * 65536) >>> 0, 38);
    c.writeUInt32LE(offset, 42);
    central.push(c, name);
    offset += 30 + name.length + raw.length;
  }
  const directory = Buffer.concat(central),
    end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(Object.keys(entries).length, 8);
  end.writeUInt16LE(Object.keys(entries).length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

export const demoManifest = {
  id: "example.date",
  version: "1.0.0",
  kind: "path" as const,
  apiVersion: 1 as const,
  entry: "index.js",
  defaultLocale: "en-US",
  messages: { "en-US": { "package.name": "Example path plugin" } },
  configSchemaVersion: 1,
  configSchema: {
    type: "object" as const,
    properties: {},
    additionalProperties: false as const,
  },
};

export const demoCode = `export default {manifest:${JSON.stringify(demoManifest)},module:{async createInstance(){return {async generate({record}){return {logicalKey:'example/'+record.id+'.png'}}}}}};`;

export function demoPackage(code = demoCode) {
  return zip(
    {
      "plugin.json": JSON.stringify(demoManifest),
      "index.js": code,
    },
    { deflate: true },
  );
}

// Build a self-contained external package: no imports back into the application.
export async function bundledPackage(
  _id: string,
  _kind: string,
  source: string,
) {
  const { mkdtemp, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = await mkdtemp(join(tmpdir(), "star-plugin-build-"));
  try {
    const entry = join(dir, "index.ts");
    await Bun.write(entry, source);
    const build = await Bun.build({
      entrypoints: [entry],
      target: "bun",
      format: "esm",
    });
    if (!build.success) throw new Error(build.logs.join("\n"));
    const code = await build.outputs[0]!.text();
    const outPath = join(dir, "index.js");
    await Bun.write(outPath, code);
    const imported = await import(
      pathToFileURL(outPath).href + "?v=" + crypto.randomUUID()
    );
    const manifest = imported.default?.manifest;
    if (!manifest) {
      throw new Error("Bundled plugin must export { manifest, module }");
    }
    return zip({
      "plugin.json": JSON.stringify(manifest),
      "index.js": code,
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export function externalBuiltin(
  name: string,
  symbol: string,
  id: string,
  kind: string,
) {
  const path = new URL(
    `../src/builtins/${kind}/${name}/index.ts`,
    import.meta.url,
  ).pathname;
  return bundledPackage(
    id,
    kind,
    `import { ${symbol} } from ${JSON.stringify(path)}; export default { manifest: { ...${symbol}.manifest, id: ${JSON.stringify(id)}, messages: { ...${symbol}.manifest.messages, "en-US": { ...${symbol}.manifest.messages["en-US"], "package.name": ${JSON.stringify(id)} } } }, module: ${symbol}.module };`,
  );
}
