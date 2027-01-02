import { Type as T } from "@sinclair/typebox";
import { fieldText, pointer } from "../../../shared/config";
import { opt, paramsSchemaFields, str } from "../../../shared/contracts/common";
import type { ApiOutput } from "../../../shared/api-contract";
import { AppError } from "../../core/errors";
import { parseQuery, requestParameters } from "../../core/request-params";

type Groups =
  ApiOutput<"getAccessParameters"> | ApiOutput<"getUploadParameters">;

export const parameterGroups = T.Array(
  T.Object({
    pluginId: str,
    stepIndex: opt(T.Integer()),
    parameters: paramsSchemaFields.properties,
  }),
);

export function options(groups: Groups) {
  return groups.map((group) => ({
    pluginId: group.plugin.id,
    ...("stepIndex" in group ? { stepIndex: group.stepIndex } : {}),
    parameters: Object.fromEntries(
      Object.entries(group.paramsSchema.properties).map(([key, rule]) => {
        const { "x-ui": ui, ...schema } = rule;
        return [
          key,
          { ...schema, ...fieldText(group, group.defaultLocale, ui) },
        ];
      }),
    ),
  }));
}

export function variantUrl(
  url: string,
  values: Record<string, string | number | boolean>,
  groups: Groups,
) {
  const target = new URL(url);
  for (const [key, value] of Object.entries(values))
    target.searchParams.set(key, String(value));
  const query = parseQuery(target.searchParams);
  for (const key of Object.keys(values)) {
    const applicable = groups.filter((g) =>
      Object.hasOwn(g.paramsSchema.properties, key),
    );
    try {
      if (!applicable.length)
        throw new AppError("INVALID_PARAMS", "Parameter unavailable");
      for (const group of applicable)
        requestParameters(group.paramsSchema, [key], query);
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      throw new AppError("INVALID_PARAMS", "Check get_link_options", 400, [
        {
          path: "/accessParams/" + pointer(key),
          message: "Unknown or invalid access parameter",
        },
      ]);
    }
  }
  return target.href;
}
