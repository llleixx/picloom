import { logicalKey } from "@picloom/plugin-sdk/fs";
import type { FileContext, Metadata } from "@picloom/plugin-sdk";

export const DEFAULT_TEMPLATE =
  "{year}/{month}/{day}/{original_name[:40] || 'image'}-{id[:8]}";
export const DEFAULT_TIMEZONE = "UTC";

const BASE_VARIABLES = new Set([
  "id",
  "uuid",
  "year",
  "month",
  "day",
  "hour",
  "minute",
  "second",
  "timestamp",
  "timestamp_ms",
  "original_name",
  "ext",
  "width",
  "height",
]);

const TRIM_BOUNDARY = /^[._-]+|[._-]+$/g;

export type ModifierName = "lower" | "upper" | "slug";

export interface SliceSpec {
  readonly start?: number;
  readonly end?: number;
}

export interface ModifierStep {
  readonly name: ModifierName;
  readonly slice?: SliceSpec;
}

export type PrimaryNode =
  | { readonly kind: "var"; readonly name: string; readonly slice?: SliceSpec }
  | { readonly kind: "literal"; readonly value: string };

export interface ChainNode {
  readonly primary: PrimaryNode;
  readonly modifiers: readonly ModifierStep[];
}

export type TemplatePart =
  | { readonly kind: "literal"; readonly text: string }
  | { readonly kind: "expr"; readonly chains: readonly ChainNode[] };

export interface CompiledTemplate {
  render(vars: Readonly<Record<string, string>>): string;
}

export class TemplateSyntaxError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TemplateSyntaxError";
  }
}

const MAX_ORIGINAL_NAME_CODEPOINTS = 200;

export function sanitizeOriginalName(originalName?: string): string {
  if (!originalName) return "";
  const leaf = (originalName.split(/[/\\]/).pop() ?? "").normalize("NFC");
  if (!leaf) return "";
  const lastDot = leaf.lastIndexOf(".");
  const stem = lastDot === 0 ? "" : lastDot > 0 ? leaf.slice(0, lastDot) : leaf;
  if (!stem) return "";
  const cleaned = stem
    .replace(/[\u0000-\u001f\u007f-\u009f\s\\/?#:*"<>|()[\]{}']/gu, "-")
    .replace(/-+/g, "-")
    .replace(TRIM_BOUNDARY, "");
  return Array.from(cleaned)
    .slice(0, MAX_ORIGINAL_NAME_CODEPOINTS)
    .join("")
    .replace(TRIM_BOUNDARY, "");
}

export function toSlug(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function applySlice(
  value: string,
  slice: SliceSpec | undefined,
  trimBoundary: boolean,
): string {
  if (!slice) return value;
  const sliced = Array.from(value).slice(slice.start, slice.end).join("");
  return trimBoundary ? sliced.replace(TRIM_BOUNDARY, "") : sliced;
}

function evaluateChain(
  chain: ChainNode,
  vars: Readonly<Record<string, string>>,
): string {
  let trimBoundary =
    chain.primary.kind === "var" && chain.primary.name === "original_name";
  let current =
    chain.primary.kind === "literal"
      ? chain.primary.value
      : applySlice(
          vars[chain.primary.name] ?? "",
          chain.primary.slice,
          trimBoundary,
        );

  for (const mod of chain.modifiers) {
    if (mod.name === "lower") {
      current = current.toLowerCase();
    } else if (mod.name === "upper") {
      current = current.toUpperCase();
    } else {
      current = toSlug(current);
      trimBoundary = true;
    }
    current = applySlice(current, mod.slice, trimBoundary);
  }
  return current;
}

export function resolveTimezone(raw: unknown): string {
  if (raw === undefined || raw === "") return DEFAULT_TIMEZONE;
  if (typeof raw !== "string" || raw !== raw.trim()) {
    throw new RangeError("Invalid IANA time zone");
  }
  return raw;
}

export function createDateFormatter(raw?: unknown): Intl.DateTimeFormat {
  const timeZone = resolveTimezone(raw);
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export function formatDateVariables(
  formatter: Intl.DateTimeFormat,
  createdAt: number,
) {
  const parts = formatter.formatToParts(new Date(createdAt));
  let year = "";
  let month = "";
  let day = "";
  let hour = "";
  let minute = "";
  let second = "";
  for (const part of parts) {
    switch (part.type) {
      case "year":
        year = part.value.padStart(4, "0");
        break;
      case "month":
        month = part.value.padStart(2, "0");
        break;
      case "day":
        day = part.value.padStart(2, "0");
        break;
      case "hour":
        hour = (part.value === "24" ? "00" : part.value).padStart(2, "0");
        break;
      case "minute":
        minute = part.value.padStart(2, "0");
        break;
      case "second":
        second = part.value.padStart(2, "0");
        break;
    }
  }
  return { year, month, day, hour, minute, second };
}

export function buildVariables(
  input: {
    readonly record: Pick<FileContext, "id" | "createdAt">;
    readonly metadata: Pick<Metadata, "width" | "height">;
    readonly originalName?: string;
  },
  ext: string,
  formatter: Intl.DateTimeFormat,
): Record<string, string> {
  const { record, metadata, originalName } = input;
  const date = formatDateVariables(formatter, record.createdAt);
  const positiveInt = (n: number | null) =>
    typeof n === "number" && Number.isInteger(n) && n > 0 ? String(n) : "";

  return {
    id: record.id.replaceAll("-", "").toLowerCase(),
    uuid: record.id,
    ...date,
    timestamp: String(Math.floor(record.createdAt / 1000)),
    timestamp_ms: String(Math.trunc(record.createdAt)),
    original_name: sanitizeOriginalName(originalName),
    ext,
    width: positiveInt(metadata.width),
    height: positiveInt(metadata.height),
  };
}

export function compileTemplate(
  source: string,
  options: { allowLogicalKey?: boolean } = {},
): CompiledTemplate {
  const allowLogicalKey = options.allowLogicalKey ?? false;
  if (!source || !source.trim()) {
    throw new TemplateSyntaxError("Template must not be empty");
  }
  if (source !== source.trim()) {
    throw new TemplateSyntaxError(
      "Template must not have leading or trailing whitespace",
    );
  }
  if (source.startsWith("/") || source.endsWith("/")) {
    throw new TemplateSyntaxError("Template must not start or end with '/'");
  }
  if (
    /\.(?:\{\s*ext\b[^}]*\}|jpg|jpeg|png|webp|svg|gif|avif|tiff?)$/i.test(
      source,
    )
  ) {
    throw new TemplateSyntaxError(
      "Extension is appended automatically; omit trailing file extension",
    );
  }

  let pos = 0;
  const skipWs = () => {
    while (pos < source.length && /\s/.test(source[pos]!)) pos++;
  };

  const parseSlice = (): SliceSpec => {
    pos++; // consume '['
    const closeIdx = source.indexOf("]", pos);
    if (closeIdx === -1) {
      throw new TemplateSyntaxError("Unclosed '[' in slice");
    }
    const inner = source.slice(pos, closeIdx);
    if (inner.includes("{") || inner.includes("}")) {
      throw new TemplateSyntaxError("Unclosed '[' in slice");
    }
    pos = closeIdx + 1;

    const parts = inner.split(":");
    if (parts.length !== 2) {
      throw new TemplateSyntaxError(
        `Invalid slice '[${inner}]'; expected [start:end]`,
      );
    }

    const parseBound = (raw: string): number | undefined => {
      const trimmed = raw.trim();
      if (trimmed === "") return undefined;
      if (!/^-?\d+$/.test(trimmed)) {
        throw new TemplateSyntaxError(
          `Invalid slice index '${trimmed}' in '[${inner}]'`,
        );
      }
      const n = Number(trimmed);
      if (!Number.isSafeInteger(n)) {
        throw new TemplateSyntaxError(
          `Slice index out of range in '[${inner}]'`,
        );
      }
      return n === 0 ? 0 : n;
    };

    const start = parseBound(parts[0]!);
    const end = parseBound(parts[1]!);

    if (
      end === 0 ||
      (start !== undefined &&
        end !== undefined &&
        ((start >= 0 && end >= 0 && start >= end) ||
          (start < 0 && end < 0 && start >= end)))
    ) {
      throw new TemplateSyntaxError(
        `Slice '[${inner}]' always produces an empty result`,
      );
    }

    return { start, end };
  };

  const parsePrimary = (): PrimaryNode => {
    skipWs();
    if (pos >= source.length) {
      throw new TemplateSyntaxError("Unclosed '{' in template");
    }
    const ch = source[pos]!;
    if (ch === "'" || ch === '"') {
      pos++;
      const litStart = pos;
      while (pos < source.length && source[pos] !== ch) {
        const c = source[pos]!;
        if (/[\u0000-\u001f\u007f-\u009f\s\\/?#:*"<>|()[\]{}]/.test(c)) {
          throw new TemplateSyntaxError(
            "Invalid path character in string literal",
          );
        }
        pos++;
      }
      if (pos >= source.length) {
        throw new TemplateSyntaxError("Unclosed string literal in placeholder");
      }
      const value = source.slice(litStart, pos);
      pos++;
      return { kind: "literal", value };
    }

    const idMatch = source.slice(pos).match(/^[A-Za-z_][A-Za-z0-9_]*/);
    if (!idMatch) {
      throw new TemplateSyntaxError(
        "Expected variable name or string literal in placeholder",
      );
    }
    const name = idMatch[0];
    pos += name.length;

    if (name === "logical_key" && !allowLogicalKey) {
      throw new TemplateSyntaxError(
        "Variable 'logical_key' is only available in storageTemplate",
      );
    }
    if (
      !BASE_VARIABLES.has(name) &&
      !(allowLogicalKey && name === "logical_key")
    ) {
      throw new TemplateSyntaxError(`Unknown variable '${name}'`);
    }

    skipWs();
    const slice = source[pos] === "[" ? parseSlice() : undefined;
    return { kind: "var", name, slice };
  };

  const parseChain = (): ChainNode => {
    const primary = parsePrimary();
    const modifiers: ModifierStep[] = [];
    for (;;) {
      skipWs();
      if (source[pos] === "|" && source[pos + 1] !== "|") {
        pos++;
        skipWs();
        const modMatch = source.slice(pos).match(/^[A-Za-z_][A-Za-z0-9_]*/);
        if (!modMatch) {
          throw new TemplateSyntaxError("Expected modifier name after '|'");
        }
        const modName = modMatch[0];
        pos += modName.length;
        if (modName !== "lower" && modName !== "upper" && modName !== "slug") {
          throw new TemplateSyntaxError(
            `Unknown modifier '${modName}' (expected lower, upper, or slug)`,
          );
        }
        skipWs();
        const slice = source[pos] === "[" ? parseSlice() : undefined;
        modifiers.push({ name: modName, slice });
      } else {
        break;
      }
    }
    return { primary, modifiers };
  };

  const parseExpr = (): readonly ChainNode[] => {
    skipWs();
    if (pos >= source.length) {
      throw new TemplateSyntaxError("Unclosed '{' in template");
    }
    if (source[pos] === "}") {
      throw new TemplateSyntaxError("Empty placeholder '{}'");
    }
    const chains: ChainNode[] = [parseChain()];
    for (;;) {
      skipWs();
      if (source.slice(pos, pos + 2) === "||") {
        pos += 2;
        skipWs();
        if (pos >= source.length) {
          throw new TemplateSyntaxError("Unclosed '{' in template");
        }
        if (source[pos] === "}") {
          throw new TemplateSyntaxError("Expected expression after '||'");
        }
        chains.push(parseChain());
      } else {
        break;
      }
    }
    skipWs();
    if (pos >= source.length) {
      throw new TemplateSyntaxError("Unclosed '{' in template");
    }
    if (source[pos] !== "}") {
      throw new TemplateSyntaxError(
        `Unexpected token '${source[pos]}' in placeholder`,
      );
    }
    pos++; // consume '}'
    return chains;
  };

  const parts: TemplatePart[] = [];
  while (pos < source.length) {
    const ch = source[pos]!;
    if (ch === "{") {
      pos++;
      parts.push({ kind: "expr", chains: parseExpr() });
    } else if (ch === "}") {
      throw new TemplateSyntaxError("Unexpected '}' in template");
    } else {
      const litStart = pos;
      while (
        pos < source.length &&
        source[pos] !== "{" &&
        source[pos] !== "}"
      ) {
        pos++;
      }
      const text = source.slice(litStart, pos);
      if (/[\\\x00-\x1f\x7f?#:]/.test(text)) {
        throw new TemplateSyntaxError(
          "Template contains invalid path characters",
        );
      }
      if (text.includes("//")) {
        throw new TemplateSyntaxError(
          "Template must not contain empty path segments",
        );
      }
      parts.push({ kind: "literal", text });
    }
  }

  return {
    render(vars) {
      let out = "";
      for (const part of parts) {
        if (part.kind === "literal") {
          out += part.text;
        } else {
          let resolved = "";
          for (const chain of part.chains) {
            const candidate = evaluateChain(chain, vars);
            if (candidate !== "") {
              resolved = candidate;
              break;
            }
          }
          out += resolved;
        }
      }
      return out;
    },
  };
}

export function assertValidRenderedStem(stem: string, ext: string): string {
  logicalKey(stem);
  return logicalKey(`${stem}.${ext}`);
}

const SAMPLE_RECORD = {
  id: "12345678-1234-4abc-8def-123456789abc",
  createdAt: Date.UTC(2026, 11, 7, 15, 30, 45, 123),
} as const;

const NORMAL_SAMPLE = {
  record: SAMPLE_RECORD,
  metadata: { width: 1920, height: 1080 },
  originalName: "📷微信截图 (1).png",
} as const;

const EMPTY_SAMPLE = {
  record: SAMPLE_RECORD,
  metadata: { width: null, height: null },
  originalName: undefined,
} as const;

export function validateTemplateConfig(config: {
  readonly template?: unknown;
  readonly timezone?: unknown;
  readonly storageTemplate?: unknown;
}): Array<{ path: string; message: string }> {
  const errors: Array<{ path: string; message: string }> = [];

  let formatter: Intl.DateTimeFormat | null = null;
  try {
    formatter = createDateFormatter(config.timezone);
  } catch {
    errors.push({
      path: "/timezone",
      message: "Invalid IANA time zone (for example, UTC or Asia/Shanghai)",
    });
  }
  const dryRunFormatter = formatter ?? createDateFormatter(DEFAULT_TIMEZONE);
  const normalVars = buildVariables(NORMAL_SAMPLE, "tiff", dryRunFormatter);
  const emptyVars = buildVariables(EMPTY_SAMPLE, "tiff", dryRunFormatter);

  let normalPublicStem = "sample-key";
  let emptyPublicStem = "sample-key";

  const validateField = (
    path: "/template" | "/storageTemplate",
    raw: unknown,
    allowLogicalKey: boolean,
    normalExtra?: Record<string, string>,
    emptyExtra?: Record<string, string>,
  ): { normalStem: string; emptyStem: string } | null => {
    const label = allowLogicalKey ? "Storage template" : "Template";
    if (typeof raw !== "string") {
      errors.push({
        path,
        message: allowLogicalKey
          ? "Invalid storage path template"
          : "Template must not be empty",
      });
      return null;
    }
    try {
      const compiled = compileTemplate(raw, { allowLogicalKey });
      let normalStem: string;
      try {
        normalStem = compiled.render(
          normalExtra ? { ...normalVars, ...normalExtra } : normalVars,
        );
        assertValidRenderedStem(normalStem, "tiff");
      } catch {
        errors.push({
          path,
          message: `${label} produces an invalid or overly long path`,
        });
        return null;
      }
      try {
        const emptyStem = compiled.render(
          emptyExtra ? { ...emptyVars, ...emptyExtra } : emptyVars,
        );
        assertValidRenderedStem(emptyStem, "tiff");
        return { normalStem, emptyStem };
      } catch {
        errors.push({
          path,
          message: `${label} produces an empty or invalid path segment when optional values (such as original_name, width, or height) are empty; add a fallback like || 'image'`,
        });
        return null;
      }
    } catch (error) {
      errors.push({
        path,
        message:
          error instanceof Error
            ? error.message
            : `Invalid ${label.toLowerCase()}`,
      });
      return null;
    }
  };

  const publicResult = validateField("/template", config.template, false);
  if (publicResult) {
    normalPublicStem = publicResult.normalStem;
    emptyPublicStem = publicResult.emptyStem;
  }

  if (
    config.storageTemplate !== undefined &&
    (typeof config.storageTemplate !== "string" ||
      config.storageTemplate.trim() !== "")
  ) {
    validateField(
      "/storageTemplate",
      config.storageTemplate,
      true,
      { logical_key: normalPublicStem },
      { logical_key: emptyPublicStem },
    );
  }

  return errors;
}
