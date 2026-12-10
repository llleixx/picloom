import { afterEach, expect, test } from "bun:test";
import {
  ApiError,
  decodeError,
  errorText,
  errorValue,
  messageText,
  notice,
  notify,
} from "../web/src/lib/api";
import { configureLanguages, setLocale, t } from "../web/src/lib/i18n";

afterEach(() => {
  configureLanguages(["zh-CN", "en-US"], "en-US");
  setLocale("en-US");
});

test("stored errors and notification parameters use the current language", () => {
  setLocale("en-US");
  const error = errorValue(
    decodeError(
      {
        error: {
          code: "TOO_LARGE",
          message: "backend text",
          requestId: "request-1",
        },
      },
      413,
    ),
  );
  const english = messageText(error);
  notify({ key: "images.previewLabel", params: { name: "相册/a.png" } });
  expect(notice.value).toBe("Preview 相册/a.png");
  setLocale("zh-CN");
  expect(messageText(error)).toBe(
    t("ui.fileIsEmptyOrExceedsTheUpload") +
      t("errors.requestId", { id: "request-1" }),
  );
  expect(messageText(error)).not.toBe(english);
  expect(notice.value).toBe("预览 相册/a.png");
  setLocale("en-US");
  expect(messageText(error)).toBe(english);
});

test("unknown errors and literal notifications preserve custom text", () => {
  const custom = decodeError(
    { error: { code: "CUSTOM", message: "Provider-specific text" } },
    400,
  );
  const native = errorValue(new Error("Original text"));
  notify("Literal notification");
  for (const lang of ["zh-CN", "en-US"]) {
    setLocale(lang);
    expect(errorText(custom)).toBe("Provider-specific text");
    expect(messageText(native)).toBe("Original text");
    expect(notice.value).toBe("Literal notification");
  }
});

test("HTTP, network and login errors translate without repeating requests", () => {
  const http = decodeError(null, 502);
  const network = new ApiError("REQUEST_NETWORK", "");
  const login = new ApiError("LOGIN_FAILED", "");
  for (const lang of ["zh-CN", "en-US"]) {
    setLocale(lang);
    expect(errorText(http)).toBe(t("errors.httpStatus", { status: 502 }));
    expect(errorText(network)).toBe(t("ui.cannotReachTheServerTryAgain"));
    expect(errorText(login)).toBe(t("ui.incorrectUsernameOrPassword"));
  }
});

test("detailed upload failure codes format limits reactively and degrade cleanly without details", () => {
  const pixel = decodeError(
    {
      error: {
        code: "PIXEL_LIMIT_EXCEEDED",
        message: "Image exceeds pixel limit",
        details: { limit: 40_000_000 },
      },
    },
    415,
  );
  const dimension = decodeError(
    {
      error: {
        code: "DIMENSION_LIMIT_EXCEEDED",
        message: "Output exceeds dimension limit",
        details: { width: 1200, height: 10000, limit: 8192 },
      },
    },
    400,
  );
  const mime = decodeError(
    {
      error: {
        code: "FORMAT_NOT_ALLOWED",
        message: "Format not allowed",
        details: { mimeType: "image/avif" },
      },
    },
    415,
  );
  const storage = decodeError(
    {
      error: {
        code: "STORAGE_FILE_TOO_LARGE",
        message: "File exceeds storage source limit",
        details: { size: 25 * 1024 ** 2, limit: 20 * 1024 ** 2 },
      },
    },
    413,
  );
  const barePixel = decodeError(
    { error: { code: "PIXEL_LIMIT_EXCEEDED", message: "fallback" } },
    415,
  );
  const bareStorage = decodeError(
    { error: { code: "STORAGE_FILE_TOO_LARGE", message: "fallback" } },
    413,
  );

  setLocale("zh-CN");
  expect(errorText(pixel)).toBe("图片超过像素上限（40 MP）。");
  expect(errorText(dimension)).toContain("8,192 px");
  expect(errorText(mime)).toBe("当前上传配置不允许该格式（AVIF）。");
  expect(errorText(storage)).toBe(
    "文件大小（25.0 MB）超过存储源单文件上限（20.0 MB）。",
  );
  expect(errorText(barePixel)).toBe("图片超过像素上限。");
  expect(errorText(bareStorage)).toBe("文件超过存储源单文件上限。");

  setLocale("en-US");
  expect(errorText(pixel)).toBe("Image exceeds the pixel limit (40 MP).");
  expect(errorText(dimension)).toContain("8,192 px");
  expect(errorText(mime)).toBe(
    "Format AVIF is not allowed by this upload profile.",
  );
  expect(errorText(storage)).toBe(
    "File size (25.0 MB) exceeds the storage source limit (20.0 MB).",
  );
  expect(errorText(barePixel)).toBe("Image exceeds the pixel limit.");
  expect(errorText(bareStorage)).toBe("File exceeds the storage source limit.");
});
