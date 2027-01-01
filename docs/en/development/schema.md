# Config Schema & Localization

Plugin configuration, request parameters, and theme configuration share the same compact JSON Schema subset and `messages` localization system. Picloom generates dashboard forms and validates inputs directly from your schema.

## Complete Starter Example

```ts
defaultLocale: "en-US",
messages: {
  "en-US": {
    "package.name": "Image resize",
    "group.basic": "Basic",
    "width.label": "Maximum width",
    "width.help": "Smaller images are kept as-is",
    "mode.fit": "Fit inside",
    "mode.cover": "Crop to fill",
  },
  "zh-CN": {
    "package.name": "图片缩放",
    "group.basic": "基础设置",
    "width.label": "最大宽度",
    "width.help": "不放大小图",
    "mode.fit": "等比缩放",
    "mode.cover": "裁剪填充",
  },
},
configSchema: {
  type: "object",
  properties: {
    enabled: { type: "boolean", default: true },
    width: {
      type: "integer",
      minimum: 1,
      default: 1280,
      "x-ui": {
        labelKey: "width.label",
        descriptionKey: "width.help",
        groupKey: "group.basic",
        order: 1,
        visibleWhen: { path: "/enabled", equals: true },
      },
    },
    mode: {
      type: "string",
      enum: ["fit", "cover"],
      default: "fit",
      "x-ui": { enumKeys: ["mode.fit", "mode.cover"] },
    },
  },
  required: ["enabled"],
  if: { properties: { enabled: { const: true } }, required: ["enabled"] },
  then: { required: ["width"] },
},
```

---

## Capabilities of the Three Schemas {#three-schema-boundaries}

All three schemas are optional (omitting one is equivalent to `{}`); when declared, the root must be `type: "object"`:

| Capability                                           | Plugin config (`configSchema`)                                            | Request parameters (`paramsSchema`)                   | Theme config (`configSchema`) |
| ---------------------------------------------------- | ------------------------------------------------------------------------- | ----------------------------------------------------- | ----------------------------- |
| Field types                                          | `object` / `array` / `string` / `number` / `integer` / `boolean` / `null` | Flat `string` / `number` / `integer` / `boolean` only | Same as plugin config         |
| Required (`required`)                                | Supported                                                                 | Not supported (all optional)                          | Supported                     |
| Combinators (`allOf`/`if`/etc.)                      | Supported                                                                 | Within individual parameters only                     | Supported                     |
| Secrets & immutability (`x-sensitive`/`x-immutable`) | Supported                                                                 | Not supported                                         | Not supported                 |
| Localized text (`x-localized`)                       | Not supported                                                             | Not supported                                         | Supported                     |

### Supported Keywords

| Category           | Keywords                                                                                                                                                   |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Structure          | `$schema`, `type`, `properties`, `required`, `additionalProperties: false`, `items`                                                                        |
| Values & defaults  | `enum`, `const`, `default`                                                                                                                                 |
| Numbers            | `minimum`, `maximum`, `exclusiveMinimum`, `exclusiveMaximum`, `multipleOf`                                                                                 |
| Strings            | `minLength`, `maxLength`, `pattern`, `format` (`date`/`time`/`date-time`/`duration`/`email`/`hostname`/`ipv4`/`ipv6`/`uri`/`uri-reference`/`uuid`/`regex`) |
| Arrays             | `minItems`, `maxItems`, `uniqueItems`                                                                                                                      |
| Combinators        | `allOf`, `anyOf`, `oneOf`, `not`, `if`, `then`, `else`                                                                                                     |
| Picloom extensions | `x-ui`, `x-sensitive`, `x-immutable`, `x-localized`                                                                                                        |

Strict schema rules:

- Every field must have a single `type` (type arrays, `$ref`, open objects, and tuple arrays are not supported); undeclared properties are rejected.
- Do not use inline JSON Schema `title` / `description` strings; always reference keys in `messages` via `x-ui`.
- `allOf`/`anyOf`/`oneOf`/`not`/`if`/`then`/`else` may only narrow constraints on already-declared fields—never introduce new fields, `default`, or `x-*` extensions inside branches.

---

## Defaults, Secrets, and Immutable Fields {#defaults-and-saving}

### Defaults (`default`)

- `default` is used only to initialize **new forms** and **array items added via Add item**.
- If an administrator clears a field, saving or reading will never silently restore `default`; declare mandatory fields with `required` or `if/then`.
- `""`, `false`, `0`, and `[]` are valid populated values and are distinct from an omitted field.

### Secret Fields (`x-sensitive: true`) {#secret-and-immutable-fields}

- Available only in plugin config. Marked fields (strings, objects, or arrays containing sensitive subfields) are encrypted and stored separately, excluded from `createInstance({ config })`, and read at runtime via `services.readSecrets()`.
- `default` must never contain secret values: sensitive fields themselves cannot declare `default`, objects containing sensitive subfields may only specify non-sensitive sibling fields in `default`, and sensitive arrays cannot declare `default`.

### Immutable Fields (`x-immutable: true`)

- Available only in plugin config. After creation, regular edits cannot modify or backfill the field; for arrays, place `x-immutable` directly on the array node.
- Plugin version upgrades may initialize a new immutable field that did not exist in the previous version, while existing values still cannot be changed.

---

## Form UI Hints (`x-ui`) {#ui-hints}

All `x-ui` properties are optional and affect only dashboard rendering, not validation:

| Property         | Type                             | Purpose                                                                                               |
| ---------------- | -------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `labelKey`       | `string`                         | Field label (falls back to property name if omitted)                                                  |
| `descriptionKey` | `string`                         | Helper text shown below the field                                                                     |
| `enumKeys`       | `string[]`                       | Labels matching `enum` entries in order                                                               |
| `groupKey`       | `string`                         | Section heading                                                                                       |
| `order`          | `number`                         | Sort weight (smaller values appear first)                                                             |
| `advanced`       | `boolean`                        | Collapses the field under **Show advanced**                                                           |
| `widget`         | `"textarea" \| "password"`       | Multiline textarea or masked password input (UI display only—use `x-sensitive` to store secrets)      |
| `visibleWhen`    | `{ path: string; equals: Json }` | Shows the field when the referenced JSON Pointer equals the value (hiding does not bypass validation) |

---

## Localization Dictionaries (`messages`) {#localization-dictionaries}

Plugins and themes declare a single `defaultLocale` and `messages` map at the top level:

- Package display name and optional summary use the reserved keys `"package.name"` (required in `defaultLocale`) and `"package.description"` (optional).
- The `defaultLocale` dictionary must contain **every key referenced or translated anywhere in the package** with non-empty values; other locales may provide partial translations.
- Use canonical BCP 47 tags (such as `en-US`, `zh-CN`, `ja`), regardless of the host's built-in UI languages.
- Lookup order: **active UI locale → base language (e.g. `zh`) → package `defaultLocale` → raw key**.

## Request Parameter Details {#request-parameters}

- For upload and access pipelines, the host extracts only parameter keys enabled on the pipeline step and present in the request: undeclared or disabled parameters are ignored, and omitted parameters are `undefined` in `input.params` (`default` is never auto-filled).
- [Manual post-save runs](./processors/post-save.md) use `manual.paramsSchema` and receive validated values in `input.manual.params`. A preset controls which fields can be overridden.
- In upload requests, `params` is a JSON string whose values must use true JSON types (do not pass `"0"` for numbers or `"false"` for booleans).
- In access URLs, query parameters (such as `?width=800&blur=false`) are parsed by the host according to their declared types; scalar parameters cannot be repeated.
- When extracting a schema into a standalone constant, type it with `as const satisfies ConfigSchema` (import `ConfigSchema` / `ParamsSchema` from `@picloom/plugin-sdk`, or `ThemeConfigSchema` from `@picloom/theme-sdk`) to preserve full type inference in `definePlugin` / `defineTheme`.
