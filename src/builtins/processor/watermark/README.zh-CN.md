# 水印

[English](https://github.com/llleixx/picloom/blob/main/src/builtins/processor/watermark/README.md) | [简体中文](https://github.com/llleixx/picloom/blob/main/src/builtins/processor/watermark/README.zh-CN.md)

## 用途

在上传、访问或保存后阶段添加文字或图片水印。

`builtin.watermark` · `processor` · `upload`, `access`, `post_save`

处理已有图片时，在图片详情中打开 **处理图片**，选择 **水印**，填写 `watermarkText=Alice`、`watermarkOpacity=50`，点击 **生成预览**。检查结果后点击 **确认替换**。如需图片水印，请在 **配置 → 处理预设** 中设置 `type` 与 `imagePath`，并选择下方允许按次修改的参数。

## 配置

| 字段              | 含义               | 必填           | 默认值           | 约束                                                                                               |
| ----------------- | ------------------ | -------------- | ---------------- | -------------------------------------------------------------------------------------------------- |
| `type`            | 水印类型           | 是             | `"text"`         | `text`, `image`                                                                                    |
| `text`            | 文字               | 否             | —                | 最多 500 字符                                                                                      |
| `font`            | 字体               | 文字模式       | `"sans"`         | —                                                                                                  |
| `fontFile`        | 字体文件           | 否             | —                | 服务端字体文件路径                                                                                 |
| `color`           | 颜色               | 文字模式       | `"#ffffff"`      | `#RRGGBB`                                                                                          |
| `imagePath`       | 图片路径           | 图片模式       | —                | 非空服务端图片路径                                                                                 |
| `sizeMode`        | 尺寸模式           | 是             | `"relative"`     | `relative`, `fixed`                                                                                |
| `fontSizePercent` | 字号（短边百分比） | 文字且相对尺寸 | `3`              | ≥ 0.1；≤ 50                                                                                        |
| `fontSize`        | 字号（px）         | 文字且固定尺寸 | `32`             | ≥ 1；≤ 512                                                                                         |
| `widthPercent`    | 图片宽度（%）      | 图片且相对尺寸 | `10`             | ≥ 1；≤ 100                                                                                         |
| `imageWidth`      | 图片宽度（px）     | 图片且固定尺寸 | `128`            | ≥ 1；≤ 16384                                                                                       |
| `marginPercent`   | 边距（短边百分比） | 相对尺寸       | `2`              | ≥ 0；≤ 49                                                                                          |
| `margin`          | 边距（px）         | 固定尺寸       | `16`             | ≥ 0；≤ 4096                                                                                        |
| `position`        | 位置               | 是             | `"bottom-right"` | `top-left`, `top`, `top-right`, `left`, `center`, `right`, `bottom-left`, `bottom`, `bottom-right` |
| `opacity`         | 不透明度（%）      | 是             | `70`             | ≥ 0；≤ 100                                                                                         |

上传和访问步骤可勾选开放以下请求参数（在上传 `params` JSON 或图片 URL 查询参数中传入），按次覆盖步骤配置，类型和约束与对应配置字段一致：

| 请求参数                   | 覆盖字段          |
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

`type`、`font`、`fontFile` 和 `imagePath` 仅可在步骤或预设配置中设置。通过 `watermarkSizeMode` 切换尺寸模式时，合并后的配置必须包含目标模式所需的字号／图片宽度与边距。开放 `watermarkOpacity` 后，传入 `0` 可在单次请求中跳过水印。

## 使用示例

在 **配置 → 处理链** 中为上传处理链添加 **水印** 步骤可直接保存带水印图片，加入全局访问处理链则可保留无水印原图。官方 Docker 镜像已内置简体中文字体（`Noto Sans SC`）；宿主机直接运行时，中文水印需系统已安装中文字体或通过 `fontFile` 指定字体文件。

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

在步骤中开放 `watermarkText` 和 `watermarkOpacity` 后，上传时可传 `params={"watermarkText":"Alice","watermarkOpacity":50}`，访问链接可追加 `?watermarkText=Alice&watermarkOpacity=50`。

## 行为与限制

仅支持静态 JPEG、PNG、WebP 原图；处理后保持原格式、自动按 EXIF 方向旋转，JPEG/WebP 按质量 `90` 编码（PNG 无损），返回 `replace`。生效的 `opacity` 为 `0`，或文字模式下生效的 `text` 缺省／仅含空白时直接返回 `pass`（可将步骤 `text` 留空并开放 `watermarkText`，按需通过 URL 参数加水印）。

图片模式下，`imagePath` 须指向服务端可读的静态 PNG、JPEG 或 WebP 文件；原图与水印图片解码均受站点 `maxPixels` 设置约束。相对尺寸模式下，`fontSizePercent` 与 `marginPercent` 按原图短边计算，`widthPercent` 按原图宽度计算。

自动保存后处理链仅使用步骤固定配置，不接受请求参数；替换成功会发布新图片记录并保留原公开链接，不支持的输入会使后台任务失败并保留当前原图。发布与失败规则见[处理链](https://llleixx.github.io/picloom/zh/guide/pipelines.html)。
