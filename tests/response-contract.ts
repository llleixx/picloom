import Ajv2020 from "ajv/dist/2020";
import { operationFor } from "../src/http/contracts";
import { errorResponse } from "../shared/contracts/common";

const validator = new Ajv2020({
  strict: false,
  validateFormats: false,
  ownProperties: true,
});

/** Verify real HTTP responses without reading streams or logging payloads. */
export async function assertResponseContract(
  method: string,
  path: string,
  result: Response,
) {
  const pathname = new URL(path, "http://localhost").pathname;
  if (!pathname.startsWith("/api/") || result.status === 304) return;
  const type = result.headers.get("content-type")?.split(";")[0];
  if (result.ok) {
    const op = operationFor(method, pathname);
    if (result.status !== (op.status ?? 200))
      throw Error(op.id + " unexpected status " + result.status);
    for (const name of Object.keys(op.responseHeaders?.properties ?? {}))
      if (!result.headers.has(name)) throw Error(op.id + " missing " + name);
    if (method === "HEAD") return;
    const expected = op.produces ?? "application/json";
    if (
      expected.endsWith("/*")
        ? !type?.startsWith(expected.slice(0, -1))
        : type !== expected
    )
      throw Error(op.id + " unexpected content type " + type);
    if (type !== "application/json") return;
    const check = validator.compile(op.response);
    if (!check(await result.clone().json()))
      throw Error(op.id + " " + validator.errorsText(check.errors));
  } else if (method !== "HEAD" && type === "application/json") {
    const check = validator.compile(errorResponse);
    if (!check(await result.clone().json()))
      throw Error("Invalid API error: " + validator.errorsText(check.errors));
  }
}
