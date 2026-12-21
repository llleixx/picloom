# 图片处理

[English](https://github.com/llleixx/picloom/blob/main/src/builtins/processor/sharp/README.md) | [简体中文](https://github.com/llleixx/picloom/blob/main/src/builtins/processor/sharp/README.zh-CN.md)

## 用途

在上传、访问或保存后阶段调整图片尺寸、格式和质量。

`builtin.sharp` · `processor` · `upload`, `access`, `post_save`

## 配置

上传和保存后步骤可设置下表全部字段；访问步骤固定配置为 `{}`。上传和访问步骤均支持勾选开放 `w`、`h`、`fit`、`q`、`format` 请求参数，约束与下表一致。

| 字段     | 含义       | 必填 | 默认值 | 约束                                 |
| -------- | ---------- | ---- | ------ | ------------------------------------ |
| `w`      | 宽度（px） | 否   | —      | ≥ 1                                  |
| `h`      | 高度（px） | 否   | —      | ≥ 1                                  |
| `fit`    | 适配方式   | 否   | —      | `inside`, `cover`, `contain`, `fill` |
| `q`      | 质量       | 否   | —      | ≥ 1；≤ 100                           |
| `format` | 输出格式   | 否   | —      | `jpeg`, `png`, `webp`                |

## 使用示例

在 **配置 → 处理链** 中添加 **图片处理** 步骤。上传处理链使用下方配置时，上传 JPEG 会保存为宽度不超过 1280 像素的 WebP；访问处理链添加 `{}` 配置的步骤并开放 `w` 参数后，可在图片链接后追加 `?w=320` 获取缩略结果。

```json
{
  "w": 1280,
  "format": "webp",
  "q": 80
}
```

## 行为与限制

仅支持静态 JPEG、PNG、WebP；带透明通道的图片转为 JPEG 返回 `unsupported`。输入解码以及目标 `w`、`h` 与 `w × h` 均受站点设置的 `maxDimension`（输出尺寸上限）与 `maxPixels`（图片像素上限）约束。执行变换时会自动按 EXIF 方向旋转图片并返回 `replace`；未提供任何变换配置或请求参数时直接返回 `pass`，不重新编码。

上传阶段传入的请求参数覆盖同名步骤配置；访问阶段仅通过请求参数指定变换。`fit` 要求至少指定 `w` 或 `h`，省略时默认为 `inside`。省略 `format` 保留原格式；JPEG/WebP 省略 `q` 时默认使用 `80`，PNG 指定 `q` 时启用调色板量化编码。

### 尺寸适配示例

以 1600 × 900 原图配合 `w=640&h=480` 为例：

| `fit`     | 行为                           | 结果                    |
| --------- | ------------------------------ | ----------------------- |
| `inside`  | 等比限制在框内，不裁剪         | 640 × 360               |
| `cover`   | 等比填满目标尺寸，裁去超出边缘 | 640 × 480               |
| `contain` | 等比限制在框内，空白处留边     | 640 × 480               |
| `fill`    | 拉伸到目标尺寸                 | 640 × 480（宽高比改变） |

仅按单边等比缩放时只传 `w` 或 `h` 即可，例如 `<图片URL>?w=640&format=webp`。

保存后处理链仅使用步骤固定配置，不接受请求参数；替换成功会发布新图片记录并保留原公开链接，不支持的输入会使后台任务失败并保留当前原图。发布与失败规则见[处理链](https://llleixx.github.io/picloom/zh/guide/pipelines.html)。
