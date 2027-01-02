import { applicationHandler } from "../src/http/app";
import { mcpHandler } from "../src/mcp/server";
import { tools } from "../src/mcp/registry";
import { operationFor } from "../src/http/contracts";
import { assertResponseContract } from "./response-contract";
import type { fixture } from "./helpers";
export type Fixture = Awaited<ReturnType<typeof fixture>>;
export const version = "2026-07-28";
export function request(
  token: string,
  method: string,
  params: Record<string, unknown> = {},
  headers: Record<string, string> = {},
) {
  return new Request("http://localhost/api/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": version,
      "Mcp-Method": method,
      ...(typeof params.name === "string" ? { "Mcp-Name": params.name } : {}),
      ...(token ? { authorization: "Bearer " + token } : {}),
      ...headers,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method,
      params: {
        ...params,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": version,
          "io.modelcontextprotocol/clientCapabilities": {},
          "io.modelcontextprotocol/clientInfo": {
            name: "picloom-test",
            version: "1",
          },
        },
      },
    }),
  });
}

export async function rpc(
  f: Fixture,
  token: string,
  method: string,
  params: Record<string, unknown> = {},
) {
  f.app.config.mcpEnabled = true;
  const serve = applicationHandler(f.app);
  const tool = tools.find((t) => t.name === params.name);
  let mismatch: Error | undefined;
  const mcp = mcpHandler(f.app, async (req, client, requestId) => {
    const path = new URL(req.url).pathname;
    const { id } = operationFor(req.method, path);
    const response = await serve(req, client, requestId);
    try {
      if (!tool?.operations.includes(id)) throw Error("Undeclared operation");
      await assertResponseContract(req.method, path, response);
    } catch (cause) {
      mismatch ??= Error(String(params.name) + " via " + id, { cause });
    }
    return response;
  });
  const response = await mcp(request(token, method, params), "127.0.0.1");
  const body = await response.json();
  if (mismatch) throw mismatch;
  if (!response.ok || body.error) throw new Error(JSON.stringify(body.error));
  return body.result;
}

export function call(
  f: Fixture,
  token: string,
  name: string,
  args: Record<string, unknown> = {},
): Promise<{ structuredContent?: any; isError?: boolean; content: any[] }> {
  return rpc(f, token, "tools/call", { name, arguments: args });
}
export async function issue(f: Fixture, scopes: readonly string[]) {
  const response = await f.request("/api/tokens", "POST", {
    name: "mcp",
    scopes,
  });
  if (response.status !== 201) throw new Error(await response.text());
  return response.json();
}
