# 日期路径

[English](https://github.com/llleixx/picloom/blob/main/src/builtins/path/date-path/README.md) | [简体中文](https://github.com/llleixx/picloom/blob/main/src/builtins/path/date-path/README.zh-CN.md)

## 用途

按 UTC 上传日期与去掉连字符的文件 ID 生成图片路径。

`builtin.date-path` · `path`

## 配置

无配置项（`{}`）。

## 使用示例

在 **配置 → 上传配置** 中选择 **日期路径**。以 `2026-10-18` 上传的 JPEG、文件 ID `12345678-1234-1234-1234-123456789abc` 为例，生成路径为 `2026/10/18/12345678123412341234123456789abc.jpg`；公开路径前缀为 `/i/` 时，访问路径为 `/i/2026/10/18/12345678123412341234123456789abc.jpg`。

## 行为与限制

扩展名由上传处理后的最终图片 MIME 类型决定，不使用原始文件名。仅返回 `logicalKey`，存储路径与公开路径前缀内的路径一致。日期按 UTC 计算。
