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

test("detailed upload failure reasons format limits reactively across languages", () => {
  const pixel = decodeError(
    {
      error: {
        code: "INVALID_IMAGE",
        message: "Image exceeds pixel limit",
        reason: "PIXEL_LIMIT",
        details: { limit: 40_000_000 },
      },
    },
    415,
  );
  const dimension = decodeError(
    {
      error: {
        code: "INVALID_PARAMS",
        message: "Output exceeds dimension limit",
        reason: "DIMENSION_LIMIT",
        details: { width: 1200, height: 10000, limit: 8192 },
      },
    },
    400,
  );
  const mime = decodeError(
    {
      error: {
        code: "UNSUPPORTED",
        message: "Upload type not allowed",
        reason: "MIME_NOT_ALLOWED",
        details: { mimeType: "image/avif" },
      },
    },
    415,
  );
  const storage = decodeError(
    {
      error: {
        code: "TOO_LARGE",
        message: "Upload exceeds storage plugin file size limit",
        reason: "STORAGE_FILE_LIMIT",
        details: { size: 25 * 1024 ** 2, limit: 20 * 1024 ** 2 },
      },
    },
    413,
  );

  setLocale("zh-CN");
  expect(errorText(pixel)).toBe("图片超过像素上限（40 MP）。");
  expect(errorText(dimension)).toContain("8,192 px");
  expect(errorText(mime)).toBe("当前上传配置不允许该格式（AVIF）。");
  expect(errorText(storage)).toBe(
    "文件大小（25.0 MB）超过存储源单文件上限（20.0 MB）。",
  );

  setLocale("en-US");
  expect(errorText(pixel)).toBe("Image exceeds the pixel limit (40 MP).");
  expect(errorText(dimension)).toContain("8,192 px");
  expect(errorText(mime)).toBe(
    "Format AVIF is not allowed by this upload profile.",
  );
  expect(errorText(storage)).toBe(
    "File size (25.0 MB) exceeds the storage source limit (20.0 MB).",
  );
});
