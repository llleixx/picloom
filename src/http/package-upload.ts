import { AppError } from "../core/errors";
import { PLUGIN_PACKAGE_LIMIT } from "../infra/package-staging";

export async function readMultipartPackage(
  req: Request,
  invalidCode = "PACKAGE_INVALID",
  maxBytes = PLUGIN_PACKAGE_LIMIT,
): Promise<Uint8Array> {
  const reader = req.body?.getReader();
  if (!reader) {
    throw new AppError(invalidCode, "Choose a ZIP package");
  }
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes + 65536) {
        throw new AppError(
          "TOO_LARGE",
          `Package must not exceed ${Math.round(maxBytes / 1024 ** 2)} MiB`,
          413,
        );
      }
      parts.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.byteLength;
  }
  let form: FormData;
  try {
    form = await new Response(bytes, {
      headers: { "content-type": req.headers.get("content-type") ?? "" },
    }).formData();
  } catch {
    throw new AppError(invalidCode, "Upload package using multipart/form-data");
  }
  const file = form.get("file");
  if (!(file instanceof File)) {
    throw new AppError(invalidCode, "Choose a ZIP package");
  }
  return new Uint8Array(await file.arrayBuffer());
}
