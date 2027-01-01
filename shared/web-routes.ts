/** Public UI routes; API authorization remains on the server. */
export const ownerPages = ["/app/plugins", "/app/themes"];
export const adminPages = [
  "/app/themes",
  "/app/users",
  "/app/plugins",
  "/app/settings",
  "/app/system",
  "/app/config/sources",
  "/app/config/groups",
  "/app/config/profiles",
  "/app/config/pipelines",
  "/app/config/processing-presets",
];
export const webPages = [
  "/",
  "/login",
  "/app/images",
  "/app/processing-runs",
  "/app/collections",
  "/app/tags",
  "/app/tokens",
  "/app/account",
  ...adminPages,
];
export const webNamespaces = ["/app/", "/login/", "/assets/"];
export function isWebRequest(path: string) {
  return (
    path === "/" ||
    webNamespaces.some((p) => path === p.slice(0, -1) || path.startsWith(p))
  );
}
export function reservedPrefix(value: string) {
  return (
    value === "/" ||
    ["/api/", ...webNamespaces].some((p) => value.startsWith(p))
  );
}
export type PublicPrefixIssue = "root" | "reserved" | "format";
export function normalizePublicPrefix(value: string) {
  const trimmed = value.trim();
  if (!trimmed || trimmed === "/") return trimmed;
  const withLeading = trimmed.startsWith("/") ? trimmed : "/" + trimmed;
  return withLeading.endsWith("/") ? withLeading : withLeading + "/";
}
export function validatePublicPrefix(value: string): PublicPrefixIssue | null {
  if (value === "/") return "root";
  if (!value.startsWith("/") || !value.endsWith("/")) return "format";
  if (reservedPrefix(value)) return "reserved";
  const inner = value.slice(1, -1);
  if (
    !inner ||
    inner.length > 2048 ||
    /[\\\x00-\x1f\x7f?#:]/.test(inner) ||
    inner.split("/").some((s) => !s || s === "." || s === "..")
  )
    return "format";
  return null;
}
