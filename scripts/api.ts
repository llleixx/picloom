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
