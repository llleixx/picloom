import type { Route } from "./contracts";
import type { Organization } from "../core/organization";
import type { Identity } from "../core/auth";
import { AppError } from "../core/errors";
import type { OrganizationQuery } from "../../shared/organization";
const json = (
  value: unknown,
  status = 200,
  headers: Record<string, string> = {},
) =>
  Response.json(value, {
    status,
    headers: { "cache-control": "no-store", ...headers },
  });
/** The caller checks API scopes or session credentials and CSRF before dispatch. */
export async function organizationRequest(
  app: { organization: Organization },
  auth: Identity,
  op: Route,
  body: () => Promise<Record<string, unknown>>,
  query = new URLSearchParams(),
): Promise<Response | null> {
  const id = op.params.id!;
  switch (op.id) {
    case "listTags":
    case "listCollections": {
      const owner = query.get("owner"),
        ownerId = await app.organization.owner(auth, owner ?? undefined);
      const options: OrganizationQuery = {};
      for (const key of ["limit", "offset"] as const)
        if (query.has(key)) {
          const text = query.get(key)!;
          if (!/^\d+$/.test(text))
            throw new AppError("INVALID_INPUT", "Invalid pagination");
          options[key] = Number(text);
        }
      if (query.has("q")) options.q = query.get("q")!;
      if (query.has("sort"))
        options.sort = query.get("sort") as OrganizationQuery["sort"];
      if (query.has("order"))
        options.order = query.get("order") as OrganizationQuery["order"];
      const page =
        op.id === "listTags"
          ? await app.organization.listTags(auth, ownerId, options)
          : await app.organization.listCollections(auth, ownerId, options);
      return json(page.items, 200, { "X-Total-Count": String(page.total) });
    }
    case "createTag":
      return json(
        await app.organization.createTag(auth, await body()),
        op.status,
      );
    case "createCollection":
      return json(
        await app.organization.createCollection(auth, await body()),
        op.status,
      );
    case "getCollection":
      return json(await app.organization.getCollection(auth, id));
    case "updateTag":
      return json(await app.organization.updateTag(auth, id, await body()));
    case "updateCollection":
      return json(
        await app.organization.updateCollection(auth, id, await body()),
      );
    case "deleteTag":
    case "deleteCollection":
      await app.organization.delete(
        auth,
        op.id === "deleteTag" ? "tag" : "collection",
        id,
      );
      return json({ ok: true });
    case "batchTags":
    case "batchCollections":
      return json(
        await app.organization.batch(
          auth,
          op.id === "batchTags" ? "tag" : "collection",
          await body(),
        ),
      );
    default:
      return null;
  }
}
