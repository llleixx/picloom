# 模板路径

[English](https://github.com/llleixx/picloom/blob/main/src/builtins/path/template-path/README.md) | [简体中文](https://github.com/llleixx/picloom/blob/main/src/builtins/path/template-path/README.zh-CN.md)

## 用途

使用上传时间、清洗后的原始文件名、图片元数据与文件 ID 自定义公开路径及可选的底层存储路径。

`builtin.template-path` · `path`

## 配置

在 **配置 → 上传配置** 中选择 **模板路径**，填写公开路径模板与 IANA 时区；如需将对外链接与底层存储目录解耦，可在高级选项中填写存储路径模板。

| 字段 | 含义 | 必填 | 默认值 | 约束 |
| --- | --- | --- | --- | --- |
| `template` | 公开路径模板 | 是 | `{year}/{month}/{day}/{original_name[:40] \|\| 'image'}-{id[:8]}` | 非空相对路径模板，不含末尾文件扩展名 |
| `timezone` | 时间变量使用的时区 | 否 | `UTC` | 合法 IANA 时区（如 `UTC`、`Asia/Shanghai`），留空默认 `UTC` |
| `storageTemplate` | 存储路径模板（高级选项） | 否 | `""` | 留空时与公开路径一致；非空时可使用 `{logical_key}` |

## 变量与语法

### 变量列表

| 变量名 | 示例值 | 说明 |
| --- | --- | --- |
| `id` | `1234567812344abc8def123456789abc` | 去掉连字符的 32 位小写十六进制文件 ID |
| `uuid` | `12345678-1234-4abc-8def-123456789abc` | 完整 36 位标准 UUID |
| `year` | `2026` | 按 `timezone` 计算的 4 位年份 |
| `month` | `12` | 2 位月份（`01`–`12`） |
| `day` | `07` | 2 位日期（`01`–`31`） |
| `hour` | `19` | 2 位 24 小时制小时（`00`–`23`） |
| `minute` | `45` | 2 位分钟（`00`–`59`） |
| `second` | `09` | 2 位秒数（`00`–`59`） |
| `timestamp` | `1796643909` | 10 位秒级 Unix 时间戳 |
| `timestamp_ms` | `1796643909123` | 13 位毫秒级 Unix 时间戳 |
| `original_name` | `微信图片-1` | 剥离扩展名并安全清洗后的原文件主名；无有效原名时为 `""` |
| `ext` | `webp` | 最终图片格式扩展名（不含点），可用于按格式分目录 |
| `width` | `1920` | 最终图片像素宽度；无宽高元数据时为 `""` |
| `height` | `1080` | 最终图片像素高度；无宽高元数据时为 `""` |
| `logical_key` | `2026/12/07/微信图片-1-12345678` | 仅 `storageTemplate` 可用：当前已渲染的公开路径主体（不含 `.ext`） |

### 切片、修饰符与回退

在 `{...}` 内可组合码点切片、管道修饰符与空值回退：

- **切片 `[start:end]`**：`{id[:8]}` 取前 8 位，`{year[-2:]}` 取后 2 位，`{id[0:2]}/{id[2:4]}` 切出两级各 2 字符分片目录。切片按 Unicode 码点计算，不会截断中文或 Emoji；作用于 `original_name` 或 `slug` 结果后会自动去除首尾残留的 `.`、`-`、`_`。
- **修饰符 `| lower`、`| upper`、`| slug`**：`lower` 与 `upper` 转换大小写；`slug` 执行去变音符号与小写化，将非 `[a-z0-9]` 连续字符折叠为 `-` 并修剪首尾 `-`（纯中文文件名经 `slug` 后变为空串 `""`，随即触发 `||` 回退）。修饰符后同样可接切片，如 `{original_name | slug[:32]}`。
- **空值回退 `||`**：从左到右求值并取第一个非空字符串，右侧可写另一变量链或单／双引号字符串字面量（如 `{original_name[:40] || 'image'}`、`{original_name[:40] || id[:8]}`）。

## 使用示例

以 `2026-12-07` 上传 `微信图片 (1).png`、上传处理转为 WebP、文件 ID 为 `12345678-1234-4abc-8def-123456789abc` 为例：

| 场景 | `template` | `storageTemplate` | 生成结果 |
| --- | --- | --- | --- |
| 保留可读原名并防重名（默认） | `{year}/{month}/{day}/{original_name[:40] \|\| 'image'}-{id[:8]}` | *（留空）* | `2026/12/07/微信图片-1-12345678.webp` |
| 纯 ASCII 链接（纯中文自动回退） | `{year}/{month}/{original_name \| slug[:32] \|\| 'img'}-{id[:8]}` | *（留空）* | `2026/12/1-12345678.webp` |
| 对外短链 + 底层按格式与年月归档 | `{id[:12]}` | `{ext}/{year}/{month}/{logical_key}` | 公开：`123456781234.webp`<br>存储：`webp/2026/12/123456781234.webp` |
| 复刻随机路径两级存储分片 | `{id}` | `{id[0:2]}/{id[2:4]}/{logical_key}` | 公开：`12345678...9abc.webp`<br>存储：`12/34/12345678...9abc.webp` |

```json
{
  "template": "{year}/{month}/{day}/{original_name[:40] || 'image'}-{id[:8]}",
  "timezone": "Asia/Shanghai",
  "storageTemplate": ""
}
```

## 行为与限制

- **扩展名自动附加**：末尾 `.jpg`、`.png`、`.webp`、`.svg`、`.gif`、`.avif` 或 `.tiff` 根据上传处理后的最终图片 MIME 类型自动追加，请勿在 `template` 或 `storageTemplate` 末尾手写 `.{ext}` 或 `.jpg`。最终格式支持 JPEG、PNG、WebP、SVG、GIF、AVIF、TIFF（同时受上传配置允许格式限制）。
- **原始文件名清洗**：`original_name` 仅取最后一段文件名并剥离末尾扩展名，归一化为 Unicode NFC，将控制字符、空白字符、`\ / ? # : * " < > |` 以及括号引号 `()[]{}'` 替换为 `-`（避免 `screenshot (1).png` 在 Markdown `![](url)` 中因括号断链），并修剪首尾 `.`、`-`、`_`。
- **保存期校验**：保存配置时会编译模板，并分别以常规样本和空元数据样本（无原文件名、宽高为空）试运行校验；将可选变量单独作为目录层级时，需提供回退值（如 `{original_name || 'unnamed'}`）。
- **重名不覆盖**：公开路径已存在时返回 HTTP `409`，不会覆盖已有图片。剪贴板或截图工具上传的文件名常固定为 `image.png`，建议在模板中保留 `{id}` 或 `{uuid}` 片段避免冲突。
