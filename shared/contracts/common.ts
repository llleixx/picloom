import {
  Type as T,
  type TSchema,
  type TObject,
  type Static,
} from "@sinclair/typebox";
import type { ParameterSchema } from "@picloom/plugin-sdk";
import { ORGANIZATION_LIMIT } from "../organization";

export const str = T.String();
export const int = T.Integer();
export const bool = T.Boolean();
export const strings = T.Array(str);
export const opt = T.Optional;
export const nullable = <S extends TSchema>(value: S) =>
  T.Union([value, T.Null()]);
export const choices = <const A extends readonly string[]>(values: A) =>
  T.Unsafe<A[number]>({ type: "string", enum: [...values] });

export const paramsSchemaFields = {
  type: T.Literal("object"),
  properties: T.Record(
    str,
    T.Unsafe<ParameterSchema>({
      type: "object",
      required: ["type"],
      properties: {
        type: choices(["string", "number", "integer", "boolean"]),
      },
      additionalProperties: true,
      description:
        "Public plugin parameter declaration, including constraints and any UI hints.",
    }),
  ),
};

// TypeBox's Union emits anyOf. A discriminator lets Ajv report errors
// only from the selected branch, including inside nested objects.
export const discriminatedUnion = <V extends TObject[]>(
  propertyName: keyof Static<V[number]> & string,
  ...oneOf: V
) =>
  T.Unsafe<Static<V[number]>>({
    type: "object",
    oneOf,
    discriminator: { propertyName },
  });

const organizationIds = T.Array(T.String({ minLength: 1 }), {
  description: `Duplicate IDs are ignored. Supply at most ${ORGANIZATION_LIMIT} distinct IDs.`,
});
export const organization = T.Object(
  { tagIds: opt(organizationIds), collectionIds: opt(organizationIds) },
  { additionalProperties: false },
);
export const ok = T.Object({ ok: T.Literal(true) });
export const id = T.Object({ id: str });
export const page = {
  limit: opt(T.Integer({ minimum: 1, maximum: 100 })),
  offset: opt(T.Integer({ minimum: 0 })),
  q: opt(str),
};
export const total = T.Object({ "X-Total-Count": int });
export const userRole = choices(["owner", "admin", "member"]);
export const user = T.Object({ id: str, username: str, role: userRole });
export const errorResponse = T.Object({
  error: T.Object({
    code: str,
    message: str,
    requestId: str,
    details: opt(T.Record(str, T.Union([str, T.Number()]))),
    fields: opt(T.Array(T.Object({ path: str, message: str }))),
  }),
});
