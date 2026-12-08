import type { Themes } from "../themes/manager";
import type { Marketplace } from "../core/marketplace";
import { THEME_PACKAGE_LIMIT } from "../infra/package-staging";
import { AppError } from "../core/errors";
import { readMultipartPackage } from "./package-upload";

const json = (value: unknown, status = 200) =>
  Response.json(value, { status, headers: { "cache-control": "no-store" } });

function strings(body: Record<string, unknown>, keys: string[]) {
  for (const key of keys) {
    if (typeof body[key] !== "string" || !(body[key] as string).trim()) {
      throw new AppError("INVALID_INPUT", `Expected ${key}`);
    }
  }
}

export async function themeRequest(
  themes: Themes,
  marketplace: Marketplace,
  req: Request,
  path: string,
  body: () => Promise<Record<string, unknown>>,
): Promise<Response> {
  const method = req.method;
  if (path === "/api/themes" && method === "GET") {
    return json(themes.list());
  }
  if (path === "/api/theme" && method === "PUT") {
    const b = await body();
    if (b.id === null) {
      return json(
        await themes.activate({ id: "builtin.default", version: "1.0.0" }),
      );
    }
    strings(b, ["id", "version"]);
    return json(
      await themes.activate({
        id: b.id as string,
        version: b.version as string,
      }),
    );
  }
  if (path === "/api/themes/inspect" && method === "POST") {
    return json(
      await themes.inspect(
        await readMultipartPackage(
          req,
          "THEME_PACKAGE_INVALID",
          THEME_PACKAGE_LIMIT,
        ),
      ),
    );
  }
  if (path === "/api/themes/inspect-market" && method === "POST") {
    const b = await body();
    strings(b, ["id", "version"]);
    return json(
      await marketplace.stageTheme(
        b.id as string,
        b.version as string,
        req.signal,
      ),
    );
  }
  if (path === "/api/themes/install" && method === "POST") {
    const b = await body();
    strings(b, ["ticket"]);
    return json(
      await themes.install(b.ticket as string, b.confirmTrusted === true),
      201,
    );
  }
  const staged = path.match(/^\/api\/themes\/staged\/([a-f0-9-]+)$/);
  if (staged && method === "DELETE") {
    await themes.cancel(staged[1]!);
    return json({ ok: true });
  }
  const route = path.match(
    /^\/api\/themes\/([^/]+)\/versions\/([^/]+)(?:\/(config|preview|enabled))?$/,
  );
  if (route) {
    const id = decodeURIComponent(route[1]!);
    const version = decodeURIComponent(route[2]!);
    const action = route[3];
    if (action === "config" && method === "PUT") {
      const b = await body();
      return json(await themes.configure(id, version, b.config));
    }
    if (action === "enabled" && method === "PUT") {
      const b = await body();
      if (typeof b.enabled !== "boolean") {
        throw new AppError("INVALID_INPUT", "Expected enabled");
      }
      return json(await themes.setEnabled(id, version, b.enabled));
    }
    if (action === "preview" && method === "GET") {
      return json(themes.preview(id, version));
    }
    if (!action && method === "DELETE") {
      return json(await themes.uninstall(id, version));
    }
  }
  throw new AppError("NOT_FOUND", "Theme endpoint not found", 404);
}
