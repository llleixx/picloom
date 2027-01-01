# Image Processing

[English](https://github.com/llleixx/picloom/blob/main/src/builtins/processor/sharp/README.md) | [简体中文](https://github.com/llleixx/picloom/blob/main/src/builtins/processor/sharp/README.zh-CN.md)

## Purpose

Resize images and adjust format and quality during upload, access or post-save processing.

`builtin.sharp` · `processor` · `upload`, `access`, `post_save`

For an existing image, open **Process image** in image details and choose **Image Processing**. Enter `w=1280`, `format=webp` and `q=80`, then select **Generate preview**. Select **Confirm replacement** to publish the preview at the existing URL. A processing preset can supply defaults and limit which of the five fields can be changed per run.

## Configuration

Upload and post-save steps accept all fields below; access steps use `{}` as fixed configuration. Upload and access steps can expose `w`, `h`, `fit`, `q` and `format` as request parameters with the same constraints when enabled on the pipeline step.

| Field    | Meaning       | Required | Default | Constraints                          |
| -------- | ------------- | -------- | ------- | ------------------------------------ |
| `w`      | Width (px)    | No       | —       | ≥ 1                                  |
| `h`      | Height (px)   | No       | —       | ≥ 1                                  |
| `fit`    | Fit           | No       | —       | `inside`, `cover`, `contain`, `fill` |
| `q`      | Quality       | No       | —       | ≥ 1; ≤ 100                           |
| `format` | Output format | No       | —       | `jpeg`, `png`, `webp`                |

## Usage example

Add an **Image Processing** step in **Configuration → Pipelines**. For an upload pipeline step using the configuration below, uploading a JPEG saves a WebP no wider than 1280 pixels. For the global access pipeline, add a step with `{}` configuration, enable `w`, and append `?w=320` to an image URL.

```json
{
  "w": 1280,
  "format": "webp",
  "q": 80
}
```

## Behavior and limitations

Supports static JPEG, PNG and WebP only; converting an image with an alpha channel to JPEG returns `unsupported`. Input decoding as well as requested `w`, `h` and `w × h` are bounded by the site's `maxDimension` and `maxPixels` settings. When processed, images are automatically oriented according to EXIF metadata and return `replace`; when no transform fields or parameters are present, the step returns `pass` without re-encoding.

Upload request parameters override matching fixed step fields; access transforms come solely from request parameters. `fit` requires at least one of `w` or `h` and defaults to `inside`. Omitting `format` keeps the input format; omitting `q` defaults to `80` for JPEG/WebP, while setting `q` on PNG enables palette quantization.

### Resize examples

For a 1600 × 900 source image with `w=640&h=480`:

| `fit`     | Behavior                                                    | Result                           |
| --------- | ----------------------------------------------------------- | -------------------------------- |
| `inside`  | Scale proportionally within bounds without cropping         | 640 × 360                        |
| `cover`   | Scale proportionally to fill, cropping excess edges         | 640 × 480                        |
| `contain` | Scale proportionally within bounds, padding remaining space | 640 × 480                        |
| `fill`    | Stretch to exact dimensions                                 | 640 × 480 (aspect ratio changed) |

Pass only `w` or `h` for single-axis proportional resizing, for example `<imageURL>?w=640&format=webp`.

Automatic post-save pipelines use only the fixed step configuration. A `replace` result publishes a new image record under the existing public URL; unsupported input fails the background task and keeps the current image. See the [pipeline guide](https://llleixx.github.io/picloom/guide/pipelines.html) for publication and failure rules.
