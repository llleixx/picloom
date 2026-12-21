# 随机路径

[English](https://github.com/llleixx/picloom/blob/main/src/builtins/path/random-path/README.md) | [简体中文](https://github.com/llleixx/picloom/blob/main/src/builtins/path/random-path/README.zh-CN.md)

## 用途

默认路径插件，从随机文件 ID 稳定生成 32 位文件名。

`builtin.random-path` · `path`

## 配置

| 字段             | 含义         | 必填 | 默认值 | 约束          |
| ---------------- | ------------ | ---- | ------ | ------------- |
| `directoryDepth` | 分片目录层数 | 是   | `2`    | `0`, `1`, `2` |

## 使用示例

在 **配置 → 上传配置** 中选择 **随机路径** 并设置分片层数。以文件 ID `12345678-1234-1234-1234-123456789abc` 和 PNG 内容为例，公开逻辑路径为 `12345678123412341234123456789abc.png`，存储路径为 `12/34/12345678123412341234123456789abc.png`。

```json
{
  "directoryDepth": 2
}
```

## 行为与限制

按文件名每两位划分一层目录（`0` 表示不分层）；分层仅作用于存储路径，公开链接保持平铺，不包含日期或原始文件名。最终格式支持 JPEG、PNG、WebP、SVG、GIF、AVIF、TIFF（同时受上传配置允许格式限制）。

重新导入按该规则分片的存储目录时，可将导入的「公开路径去除层数」设为原分片层数（如设为 `2` 将 `ab/cd/abcdef.jpg` 映射为 `abcdef.jpg`），在不移动文件的前提下保留平铺公开链接。
