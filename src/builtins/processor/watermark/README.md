# Watermark

[English](https://github.com/llleixx/picloom/blob/main/src/builtins/processor/watermark/README.md) | [简体中文](https://github.com/llleixx/picloom/blob/main/src/builtins/processor/watermark/README.zh-CN.md)

## Purpose

Add text or image watermarks during upload, access or post-save processing.

`builtin.watermark` · `processor` · `upload`, `access`, `post_save`

For an existing image, open **Process image** in image details and choose **Watermark**. Set `watermarkText` to `Alice` and `watermarkOpacity` to `50`, then select **Generate preview**. Select **Confirm replacement** to publish the preview. For an image watermark, configure `type` and `imagePath` under **Configuration → Processing presets**. A preset can allow overrides for any of the parameters listed below.

## Configuration

| Field             | Meaning                     | Required         | Default          | Constraints                                                                                        |
| ----------------- | --------------------------- | ---------------- | ---------------- | -------------------------------------------------------------------------------------------------- |
| `type`            | Watermark type              | Yes              | `"text"`         | `text`, `image`                                                                                    |
| `text`            | Text                        | No               | —                | Up to 500 characters                                                                               |
| `font`            | Font                        | Text mode        | `"sans"`         | —                                                                                                  |
| `fontFile`        | Font file                   | No               | —                | Server font file path                                                                              |
| `color`           | Color                       | Text mode        | `"#ffffff"`      | `#RRGGBB`                                                                                          |
| `imagePath`       | Image path                  | Image mode       | —                | Non-empty server image path                                                                        |
| `sizeMode`        | Size mode                   | Yes              | `"relative"`     | `relative`, `fixed`                                                                                |
| `fontSizePercent` | Font size (% of short side) | Text + relative  | `3`              | ≥ 0.1; ≤ 50                                                                                        |
| `fontSize`        | Font size (px)              | Text + fixed     | `32`             | ≥ 1; ≤ 512                                                                                         |
| `widthPercent`    | Image width (% of width)    | Image + relative | `10`             | ≥ 1; ≤ 100                                                                                         |
| `imageWidth`      | Image width (px)            | Image + fixed    | `128`            | ≥ 1; ≤ 16384                                                                                       |
| `marginPercent`   | Margin (% of short side)    | Relative mode    | `2`              | ≥ 0; ≤ 49                                                                                          |
| `margin`          | Margin (px)                 | Fixed mode       | `16`             | ≥ 0; ≤ 4096                                                                                        |
| `position`        | Position                    | Yes              | `"bottom-right"` | `top-left`, `top`, `top-right`, `left`, `center`, `right`, `bottom-left`, `bottom`, `bottom-right` |
| `opacity`         | Opacity (%)                 | Yes              | `70`             | ≥ 0; ≤ 100                                                                                         |

Upload and access steps can enable the following request parameters (passed in upload `params` JSON or image URL query strings) to override step settings per request; types and constraints match the corresponding fields:

| Request parameter          | Overrides field   |
| -------------------------- | ----------------- |
| `watermarkText`            | `text`            |
| `watermarkColor`           | `color`           |
| `watermarkPosition`        | `position`        |
| `watermarkOpacity`         | `opacity`         |
| `watermarkSizeMode`        | `sizeMode`        |
| `watermarkFontSize`        | `fontSize`        |
| `watermarkFontSizePercent` | `fontSizePercent` |
| `watermarkImageWidth`      | `imageWidth`      |
| `watermarkWidthPercent`    | `widthPercent`    |
| `watermarkMargin`          | `margin`          |
| `watermarkMarginPercent`   | `marginPercent`   |

`type`, `font`, `fontFile` and `imagePath` can only be configured on a step or preset. If `watermarkSizeMode` switches modes, the merged configuration must include the size and margin fields required by that mode. Passing `watermarkOpacity=0` (when enabled) skips watermarking for that request.

## Usage example

Add a **Watermark** step to an upload pipeline in **Configuration → Pipelines** to watermark stored images, or to the global access pipeline to keep unwatermarked originals. Official Docker images bundle `Noto Sans SC` for Simplified Chinese text; non-Docker deployments need an installed CJK font or an explicit `fontFile`.

```json
{
  "type": "text",
  "font": "sans",
  "sizeMode": "relative",
  "fontSizePercent": 3,
  "marginPercent": 2,
  "fontSize": 32,
  "color": "#ffffff",
  "imageWidth": 128,
  "widthPercent": 10,
  "position": "bottom-right",
  "margin": 16,
  "opacity": 70,
  "text": "Picloom"
}
```

With `watermarkText` and `watermarkOpacity` enabled on the step, pass `params={"watermarkText":"Alice","watermarkOpacity":50}` on upload or append `?watermarkText=Alice&watermarkOpacity=50` to an image URL.

## Behavior and limitations

Supports static JPEG, PNG and WebP inputs; processed outputs preserve the input format, apply EXIF orientation automatically, encode JPEG/WebP at quality `90` (PNG lossless), and return `replace`. Processing returns `pass` when effective `opacity` is `0`, or in text mode when effective `text` is missing or whitespace-only (leave step `text` blank and enable `watermarkText` for on-demand URL watermarks).

In image mode, `imagePath` must point to a readable static PNG, JPEG or WebP on the server; base and watermark image decoding follow the site's `maxPixels` setting. Relative `fontSizePercent` and `marginPercent` scale against the base image's shorter side; `widthPercent` scales against the base image's width.

Automatic post-save pipelines use only the fixed step configuration. A `replace` result publishes a new image record under the existing public URL; unsupported input fails the background task and keeps the current image. See the [pipeline guide](https://llleixx.github.io/picloom/guide/pipelines.html) for publication and failure rules.
