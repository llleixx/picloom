import { defaultThemeManifest } from "../../shared/default-theme";
import type { Route } from "./contracts";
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
  op: Route,
  body: () => Promise<Record<string, unknown>>,
): Promise<Response | null> {
  if (op.id === "listThemes") {
    return json(themes.list());
  }
  if (op.id === "activateTheme") {
    const b = await body();
    if (b.id === null) {
      return json(await themes.activate(defaultThemeManifest));
    }
    strings(b, ["id", "version"]);
    return json(
      await themes.activate({
        id: b.id as string,
        version: b.version as string,
      }),
    );
  }
  if (op.id === "inspectTheme") {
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
  if (op.id === "inspectMarketTheme") {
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
  if (op.id === "installTheme") {
    const b = await body();
    strings(b, ["ticket"]);
    return json(
      await themes.install(b.ticket as string, b.confirmTrusted === true),
      op.status,
    );
  }
  const id = op.params.id!,
    version = op.params.version!;
  switch (op.id) {
    case "cancelThemeInspection":
      await themes.cancel(op.params.ticket!);
      return json({ ok: true });
    case "configureTheme":
      return json(await themes.configure(id, version, (await body()).config));
    case "setThemeEnabled":
      return json(
        await themes.setEnabled(id, version, (await body()).enabled as boolean),
      );
    case "previewTheme":
      return json(themes.preview(id, version));
    case "uninstallTheme":
      return json(await themes.uninstall(id, version));
    default:
      return null;
  }
}
