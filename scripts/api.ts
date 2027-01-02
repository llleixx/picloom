import { fromJsonSchema } from "@modelcontextprotocol/server";
import { tools } from "../src/mcp/registry";
import { operations, type Operation } from "../src/http/contracts";

const check = process.argv.includes("--check");
async function generate(file: string, source: string) {
  const result = Bun.spawnSync(
    [process.execPath, "fmt", "--no-script", "--stdin-filepath=" + file],
    { stdin: Buffer.from(source) },
  );
  if (!result.success) throw Error(result.stderr.toString());
  const formatted = result.stdout.toString();
  if (check) {
    if ((await Bun.file(file).text()) !== formatted)
      throw Error(file + " is out of date. Run bun run api:generate");
  } else await Bun.write(file, formatted);
}

// The browser needs method/path pairs only. Its types come from the same contracts.
const routes = Object.fromEntries(
  operations.map((op) => [op.id, [op.method, op.path]]),
);
await generate("web/src/lib/api-routes.json", JSON.stringify(routes));

function accessText(op: Operation, zh: boolean) {
  const rules = op.access;
  if (typeof rules === "string")
    return {
      public: zh ? "公开" : "Public",
      session: zh ? "仅会话" : "Session only",
      authenticated: zh ? "任意有效令牌或会话" : "Any token or session",
      uploadKey: "`X-Upload-Key`",
    }[rules];
  const alternatives = rules.map((group) =>
    group.map((scope) => "`" + scope + "`").join(" + "),
  );
  if (op.guest) alternatives.push(zh ? "访客" : "Guest");
  return alternatives.join(zh ? " 或 " : " or ");
}
function reference(zh: boolean) {
  const text = zh
    ? [
        "# API 操作索引",
        "查看[调用示例与认证说明](./http-api.md)和[令牌授权范围](../guide/access.md#api-令牌)。完整请求与响应结构见站点的 `GET /api/openapi.json`。通过 `GET /api/auth/permissions` 查询当前凭证可用的操作。",
        "权限列表示 Bearer 令牌所需的权限。加号表示需要同时具备。站点文件管理包含除手动处理外的个人文件权限，手动处理还需要 site:processing。会话沿用账号角色限制，写操作需携带 CSRF 令牌。资源归属、上传配置和确认字段仍然生效。",
      ]
    : [
        "# API operation index",
        "See [authentication and examples](./http-api.md) and [token grants](../guide/access.md#api-tokens). Read the instance’s `GET /api/openapi.json` for request and response schemas. Query `GET /api/auth/permissions` to discover operations available to your credential.",
        "The grants column lists Bearer requirements. A plus sign means all listed scopes are required. Site file management includes all personal file scopes except processing, which also requires site:processing. Sessions follow account roles and require CSRF on writes. Resource ownership, profile restrictions and confirmation fields still apply.",
      ];
  for (const category of new Set(
    operations.map((op) => op.path.split("/")[2]),
  )) {
    text.push("## `/api/" + category + "`");
    const rows = operations
      .filter((op) => op.path.split("/")[2] === category)
      .map((op) =>
        [
          "`" + op.method + " " + op.path + "`",
          op.summary[zh ? 1 : 0] + " `" + op.id + "`",
          accessText(op, zh),
          String(op.status ?? 200),
        ].join(" | "),
      );
    text.push(
      [
        zh
          ? "| 请求 | 操作 | 权限 | 成功 |"
          : "| Request | Operation | Grants | Success |",
        "| --- | --- | --- | --- |",
        ...rows.map((row) => "| " + row + " |"),
      ].join("\n"),
    );
  }
  return text.join("\n\n") + "\n";
}
for (const lang of ["en", "zh"])
  await generate(
    "docs/" + lang + "/reference/api-operations.md",
    reference(lang === "zh"),
  );

const examples = [
  ["search_images", { limit: 5 }],
  [
    "start_processing",
    {
      fileIds: ["image-id"],
      source: { type: "preset", presetId: "preset-id", configVersion: 1 },
      requestId: "batch-1",
    },
  ],
  ["set_theme_state", { state: "active", id: "theme-id", version: "2.0.0" }],
  [
    "upgrade_plugin_config",
    { pluginId: "plugin-id", keys: ["instance-key"], targetVersion: "2.0.0" },
  ],
] as const;

const inputs = new Map<string, ReturnType<typeof fromJsonSchema>>();
for (const tool of tools) {
  if (inputs.has(tool.name)) throw Error("Duplicate MCP tool: " + tool.name);
  for (const id of tool.operations) {
    const op = operations.find((op) => op.id === id);
    if (
      !op ||
      op.access === "session" ||
      op.access === "uploadKey" ||
      op.id === "login"
    )
      throw Error(
        tool.name + " requires an operation unavailable to tokens: " + id,
      );
    if (tool.readOnly && op.method !== "GET" && op.method !== "HEAD")
      throw Error(tool.name + " declares a write operation: " + id);
  }
  try {
    inputs.set(tool.name, fromJsonSchema(tool.input));
    fromJsonSchema(tool.output);
  } catch (cause) {
    throw Error("Invalid MCP schema for " + tool.name, { cause });
  }
}
for (const [name, args] of examples) {
  const input = inputs.get(name);
  if (!input || (await input["~standard"].validate(args)).issues)
    throw Error("Invalid MCP example for " + name);
}

function toolReference(zh: boolean) {
  const header = zh
    ? [
        "# MCP 工具索引",
        "在[外部集成](../guide/integrations.md#mcp)中连接客户端。实际列表取决于令牌权限。表中列出各分支可能调用的[管理 API 操作](./api-operations.md)，一次调用只执行所需分支。",
        "| 工具 | 用途 | 可能调用的操作 |",
      ]
    : [
        "# MCP Tools",
        "Follow [External Integrations](../guide/integrations.md#mcp) to connect. The list depends on the token. Each tool calls only the [management API operations](./api-operations.md) needed for the selected action.",
        "| Tool | Purpose | Possible operations |",
      ];
  return (
    header.join("\n\n") +
    "\n| --- | --- | --- |\n" +
    tools
      .map((t) => {
        const description = (zh ? t.zh : t.description).replaceAll("|", "\\|");
        const ids = t.operations.map((id) => "`" + id + "`").join(", ");
        return "| `" + t.name + "` | " + description + " | " + ids + " |";
      })
      .join("\n") +
    (zh
      ? "\n\n## 调用示例\n\n将示例中的 ID、配置键和版本替换为当前实例查询到的值。每批处理使用新的 requestId。\n\n"
      : "\n\n## Example calls\n\nUse IDs, keys and versions from your instance. Choose a new requestId for each batch.\n\n") +
    examples
      .map(
        ([name, args]) => "- `" + name + "` · `" + JSON.stringify(args) + "`",
      )
      .join("\n") +
    "\n"
  );
}
for (const lang of ["en", "zh"])
  await generate(
    "docs/" + lang + "/reference/mcp-tools.md",
    toolReference(lang === "zh"),
  );
