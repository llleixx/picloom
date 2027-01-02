import {
  createMcpHandler,
  fromJsonSchema,
  McpServer,
} from "@modelcontextprotocol/server";
import pkg from "../../package.json";
import type { Application } from "../bootstrap";
import type { InFlight } from "../core/concurrency";
import { requestError } from "../core/errors";
import { permissionView } from "../http/contracts";
import { managementApi, type Serve } from "./api";
import { available, tools } from "./registry";
import type { Api, Tool, ToolResult } from "./tool";

const suggestions: Record<string, string> = {
  DEFAULT_PROFILE_REQUIRED: "Check get_upload_options and supply a profileId.",
  PROCESSING_CHANGED:
    "Refresh list_processing_options and check the source version and parameters.",
  PREVIEW_EXPIRED: "Start a new processing run to regenerate the sample.",
  INVALID_PARAMS:
    "Refresh the available parameters and correct the listed fields.",
  INVALID_INPUT: "Correct the inputs and retry.",
  CONFLICT: "Read the current state before resubmitting.",
  FORBIDDEN: "Check the token grants and resource ownership.",
  NOT_FOUND: "Check the identifier and refresh the list.",
  CONFIG_INVALID: "Check the target configuration fields.",
  TOO_LARGE: "Request less data or omit the preview.",
};

function reject(status: number, code: string) {
  return Response.json(
    { error: { code } },
    {
      status,
      headers: {
        "cache-control": "no-store",
        ...(status === 429 ? { "retry-after": "60" } : {}),
      },
    },
  );
}

function siteOrigin(request: Request, configured: string) {
  const url = new URL(request.url);
  const host = request.headers.get("host") ?? url.host;
  const origin = request.headers.get("origin");
  if (configured) {
    const site = new URL(configured);
    if (
      host.toLowerCase() !== site.host ||
      (origin !== null && origin !== site.origin)
    )
      return null;
    return site.origin;
  }
  if (
    origin !== null ||
    host !== url.host ||
    !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
  )
    return null;
  return url.origin;
}

function reply(
  { data, image, isError, partial }: ToolResult,
  requestId: string,
) {
  const structuredContent = isError || partial ? { ...data, requestId } : data;
  const text = {
    type: "text" as const,
    text: JSON.stringify(structuredContent),
  };
  return {
    structuredContent,
    content: image ? [text, image] : [text],
    isError,
  };
}

function register(
  requestId: string,
  can: Api["can"],
  run: (
    tool: Tool,
    args: Record<string, unknown>,
    signal: AbortSignal,
  ) => ReturnType<Tool["run"]>,
) {
  const server = new McpServer(
    { name: "picloom", version: pkg.version },
    { capabilities: { tools: { listChanged: false } } },
  );
  for (const tool of tools) {
    if (!available(tool, can)) continue;
    const input = tool.scope?.(tool.input, can) ?? tool.input;
    server.registerTool(
      tool.name,
      {
        description: tool.description,
        annotations: { readOnlyHint: tool.readOnly },
        inputSchema: fromJsonSchema<Record<string, unknown>>(input),
        outputSchema: fromJsonSchema<Record<string, unknown>>(tool.output),
      },
      async (args, { mcpReq }) =>
        reply(await run(tool, args, mcpReq.signal), requestId),
    );
  }
  return server;
}

export function mcpHandler(
  app: Application,
  serve: Serve,
  inFlight?: InFlight,
) {
  const requests = new Map<string, number>();
  let windowEnd = 0,
    active = 0;
  function admit(key: string, limit: number) {
    if (Date.now() >= windowEnd) {
      windowEnd = Date.now() + 60_000;
      requests.clear();
    }
    const used = requests.get(key) ?? 0;
    if (used >= limit || (!used && requests.size >= 8192)) return false;
    requests.set(key, used + 1);
    return true;
  }
  return async (req: Request, client: string) => {
    if (!app.config.mcpEnabled) return reject(404, "NOT_FOUND");
    const origin = siteOrigin(req, app.config.origin);
    if (!origin) return reject(403, "ORIGIN");
    if (!admit("ip:" + client, 1200)) return reject(429, "RATE_LIMIT");
    const authorization = req.headers.get("authorization");
    if (!authorization?.startsWith("Bearer "))
      return reject(401, "UNAUTHORIZED");
    try {
      const actor = await app.auth.authenticate(req);
      if (actor.kind !== "token") return reject(401, "UNAUTHORIZED");
      if (!admit("token:" + actor.credential.id, 300))
        return reject(429, "RATE_LIMIT");
      const permitted = new Set(permissionView(actor).operationIds);
      const can: Api["can"] = (id) => permitted.has(id);
      const requestId = crypto.randomUUID();
      const handler = createMcpHandler(
        () =>
          register(requestId, can, async (tool, args, signal) => {
            if (active >= 32)
              return {
                data: {
                  code: "RATE_LIMIT",
                  next: "Wait for another tool call to complete.",
                },
                isError: true,
              };
            // An aborted SDK response can finish before the tool releases staged packages.
            const leave = inFlight?.enter("requests");
            active++;
            try {
              const api = managementApi(
                (inner) => serve(inner, client, requestId),
                origin,
                authorization,
                AbortSignal.any([req.signal, signal]),
                actor.credential.allowed_profile_ids ?? null,
                can,
                tool,
              );
              return await tool.run(api, args);
            } catch (error) {
              const { code, message, fields } = requestError(error);
              return {
                data: {
                  code,
                  message,
                  fields: fields?.slice(0, 12).map((f) => ({
                    path: f.path.slice(0, 256),
                    message: f.message.slice(0, 160),
                  })),
                  next:
                    suggestions[code] ??
                    "Check the resource state before retrying.",
                },
                isError: true,
              };
            } finally {
              active--;
              leave?.();
            }
          }),
        { maxRequestBodySize: 128 * 1024 },
      );
      const response = await handler.fetch(req);
      response.headers.set("cache-control", "private, no-store");
      return response;
    } catch (e) {
      const error = requestError(e);
      return reject(error.status, error.code);
    }
  };
}
