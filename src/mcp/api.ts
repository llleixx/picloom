import type {
  ApiInput,
  ApiOutput,
  JsonOperation,
} from "../../shared/api-contract";
import { formatApiPath } from "../../shared/api-contract";
import { contracts, type OperationId } from "../../shared/contracts";
import { AppError } from "../core/errors";
import { operationFor } from "../http/contracts";
import type { Api, Tool } from "./tool";

export type Serve = (
  request: Request,
  client: string,
  requestId: string,
) => Promise<Response>;

export function managementApi(
  serve: (req: Request) => Promise<Response>,
  origin: string,
  authorization: string,
  signal: AbortSignal,
  profileIds: Api["profileIds"],
  can: Api["can"],
  tool: Tool,
): Api {
  async function invoke<K extends OperationId>(id: K, input: ApiInput<K>) {
    if (!tool.operations.includes(id))
      throw new Error("Undeclared management operation");
    if (!can(id)) throw new AppError("FORBIDDEN", "Operation not granted", 403);
    const { method, path } = contracts[id];
    const url = new URL(formatApiPath(path, input.params, input.query), origin);
    // A path parameter can collide with a literal sibling such as /files/owners.
    if (operationFor(method, url.pathname).id !== id)
      throw new AppError("INVALID_INPUT", "Invalid resource identifier");
    const cancel =
      id === "cancelPluginInspection" || id === "cancelThemeInspection";
    if (!cancel) signal.throwIfAborted();
    const response = await serve(
      new Request(url, {
        method,
        headers: { authorization, "content-type": "application/json" },
        body: JSON.stringify(input.body),
        signal: cancel ? undefined : signal,
      }),
    );
    if (!response.ok) {
      const { error } = await response.json();
      throw new AppError(
        error.code,
        "Management operation failed",
        response.status,
        error.fields,
      );
    }
    return response;
  }
  return {
    profileIds,
    can,
    async call<K extends JsonOperation>(id: K, input: ApiInput<K>) {
      const response = await invoke(id, input);
      return {
        data: (await response.json()) as ApiOutput<K>,
        headers: response.headers,
      };
    },
    async image(id, input) {
      const response = await invoke(id, input);
      const mimeType = response.headers.get("content-type")?.split(";")[0];
      if (!mimeType?.startsWith("image/") || !response.body)
        throw new AppError("INVALID_IMAGE", "Preview unavailable");
      const chunks: Uint8Array[] = [];
      let size = 0;
      for await (const chunk of response.body) {
        size += chunk.length;
        if (size > 2 * 1024 * 1024)
          throw new AppError("TOO_LARGE", "Preview too large", 413);
        chunks.push(chunk);
      }
      return {
        type: "image",
        mimeType,
        data: Buffer.concat(chunks).toString("base64"),
      };
    },
  };
}
