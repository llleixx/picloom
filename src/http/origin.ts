function firstToken(value: string | null): string {
  return value?.split(",")[0]?.trim() ?? "";
}

export function resolveRequestOrigin(request: Request): string {
  const base = new URL(request.url);
  const rawProto = firstToken(
    request.headers.get("x-forwarded-proto"),
  ).toLowerCase();
  const protocol =
    rawProto === "http" || rawProto === "https"
      ? `${rawProto}:`
      : base.protocol;
  const rawHost =
    firstToken(request.headers.get("x-forwarded-host")) || base.host;
  try {
    const candidate = new URL(`${protocol}//${rawHost}`);
    if (
      candidate.username ||
      candidate.password ||
      candidate.pathname !== "/" ||
      candidate.search ||
      candidate.hash
    )
      return base.origin;
    if (!/:\d+$/.test(rawHost)) {
      const rawPort = firstToken(request.headers.get("x-forwarded-port"));
      if (/^\d+$/.test(rawPort)) {
        const port = Number(rawPort);
        if (port >= 1 && port <= 65535) candidate.port = String(port);
      }
    }
    return candidate.origin;
  } catch {
    return base.origin;
  }
}
