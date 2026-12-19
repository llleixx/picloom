import { withAbortSignal } from "@picloom/plugin-sdk";
import { AppError, detailedError } from "../core/errors";
import type { Metadata } from "../plugins/api";

// The CommonJS entry lets the compiled host bundle the native Sharp addon.
export const sharp: typeof import("sharp").default = require("sharp");
// Temporary inputs must not remain open in libvips' operation cache on Windows.
sharp.cache(false);
class UnsupportedFormatError extends Error {}
export async function identify(
  path: string,
  maxPixels: number,
  signal?: AbortSignal,
): Promise<Metadata> {
  try {
    const image = sharp(path, { limitInputPixels: maxPixels, animated: true });
    const m = await withAbortSignal(image, signal, () => image.metadata());
    const mime: Record<string, string> = {
      jpeg: "image/jpeg",
      png: "image/png",
      webp: "image/webp",
      svg: "image/svg+xml",
      gif: "image/gif",
      tiff: "image/tiff",
    };
    const type =
      m.format === "heif"
        ? m.compression === "av1"
          ? "image/avif"
          : undefined
        : m.format && mime[m.format];
    if (!type) throw new UnsupportedFormatError("Unsupported format");
    // EXIF orientations 5–8 swap axes; use one frame for animated inputs.
    const swapAxes =
      m.orientation !== undefined && m.orientation >= 5 && m.orientation <= 8;
    const width = m.width ?? null;
    const height = m.pageHeight ?? m.height ?? null;
    return {
      mimeType: type,
      byteSize: Bun.file(path).size,
      width: swapAxes ? height : width,
      height: swapAxes ? width : height,
      animated: (m.pages ?? 1) > 1,
      alpha: m.hasAlpha,
    };
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof UnsupportedFormatError)
      throw new AppError(
        "UNSUPPORTED_IMAGE_FORMAT",
        "Unsupported image format",
        415,
      );
    if (error instanceof Error && /exceeds pixel limit/i.test(error.message))
      throw detailedError(
        "PIXEL_LIMIT_EXCEEDED",
        `Image exceeds pixel limit (max ${maxPixels} pixels)`,
        415,
        { limit: maxPixels },
      );
    throw new AppError(
      "INVALID_IMAGE",
      "Invalid or corrupted image file",
      415,
    );
  }
}

/** Internal workspace thumbnail, independent of configured pipelines. */
export async function thumbnail(
  path: string,
  maxPixels: number,
  edge: number,
  signal?: AbortSignal,
) {
  try {
    const image = sharp(path, {
      limitInputPixels: maxPixels,
      page: 0,
      pages: 1,
    })
      .autoOrient()
      .resize({
        width: edge,
        height: edge,
        fit: "inside",
        withoutEnlargement: true,
      })
      .webp({ quality: 80 });
    const { data, info } = await withAbortSignal(image, signal, () =>
      image.toBuffer({ resolveWithObject: true }),
    );
    return {
      bytes: data,
      metadata: {
        mimeType: "image/webp",
        byteSize: data.byteLength,
        width: info.width,
        height: info.height,
        animated: false,
        alpha: info.channels === 4,
      },
    };
  } catch {
    signal?.throwIfAborted();
    throw new AppError(
      "INVALID_IMAGE",
      "Cannot generate thumbnail within image limits",
      415,
    );
  }
}
