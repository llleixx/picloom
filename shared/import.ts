import type { Static } from "@sinclair/typebox";
import type {
  importInput,
  importResult,
} from "./contracts/administration-schemas";

export const importMimeTypes = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/svg+xml",
  "image/avif",
  "image/tiff",
] as const;
export type ImportInput = Omit<Static<typeof importInput>, "mimeTypes"> & {
  mimeTypes: string[];
};
export type ImportResult = Static<typeof importResult>;
export function imageMimeFromKey(key: string): string | null {
  const ext = key.split(".").at(-1)?.toLowerCase();
  return (
    (
      {
        jpg: "image/jpeg",
        jpeg: "image/jpeg",
        png: "image/png",
        webp: "image/webp",
        gif: "image/gif",
        svg: "image/svg+xml",
        avif: "image/avif",
        tif: "image/tiff",
        tiff: "image/tiff",
      } as Record<string, string>
    )[ext ?? ""] ?? null
  );
}
