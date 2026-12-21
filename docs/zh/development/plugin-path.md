# 路径插件

路径插件在**上传处理（`upload`）完成之后**执行，负责根据最终图片的元数据生成相对路径（例如 `2026/10/18/abc.jpg`）。公开前缀（如 `/photos/`）由后台上传配置统一拼接，存储目录由存储插件管理，路径插件只需要返回字符串键即可。

## 完整示例

下面的 33 行代码实现了一个按 UTC 日期和文件 ID 命名的路径插件，可以直接复制到 `src/index.ts` 使用（分发前替换 `id` 和 `version`）：

<<< ../../../examples/path/src/index.ts

安装后，在后台新建上传配置并选择 **日期路径示例**、公开前缀设为 `/photos/`，上传一张图片就能看到按当天 UTC 日期生成的链接。

## 接口说明

`createInstance` 返回的对象只需要实现一个 `generate` 方法：

```ts
generate(
  input: {
    readonly record: FileContext;
    readonly metadata: Readonly<Metadata>;
    readonly originalName?: string;
  },
  context: Context,
): Promise<{ logicalKey: string; storageKey?: string }>;
```

### 输入

| 字段           | 说明                                                                                                                                                                                      |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `record`       | 文件 ID（`record.id`）、创建时间（`createdAt` 毫秒时间戳）、上传来源、归属和归类，详见[文件上下文](./plugin-config.md#文件上下文与归类)                                                   |
| `metadata`     | 上传处理后的最终图片元数据：`mimeType: string \| null`、`byteSize: number \| null`、`width: number \| null`、`height: number \| null`，以及可选的 `animated?: boolean`、`alpha?: boolean` |
| `originalName` | 可选的原文件名。若要拼进路径，请先清理特殊字符，不要原样使用                                                                                                                              |
| `context`      | 含取消信号 `signal: AbortSignal`、`requestId: string` 和 `log(level, event, fields?)`                                                                                                     |

### 返回值

| 字段         | 必填 | 说明                                                     |
| ------------ | ---- | -------------------------------------------------------- |
| `logicalKey` | 是   | 相对公开路径，宿主会拼在上传配置的公开前缀后面           |
| `storageKey` | 否   | 传给存储插件的对象键；**省略时默认与 `logicalKey` 相同** |

大多数场景只返回 `logicalKey` 就够了。如果你希望对外链接和底层存储路径分开，可以同时返回两者：

```ts
return {
  logicalKey: "2026/10/18/abc.jpg", // 对外链接：/photos/2026/10/18/abc.jpg
  storageKey: "objects/abc.jpg", // 存储键：objects/abc.jpg
};
```

## 路径约束与注意事项

- **合法相对路径**：不能以 `/` 开头，不能包含空段（`//`）、`.`、`..`、反斜杠、控制字符或 `?`、`#`、`:`，最长 2048 字符。可用 `@picloom/plugin-sdk` 导出的 `logicalKey(key: string): string` 校验（合法时原样返回 `key`，非法时抛 `PluginError("INVALID_INPUT")`）。
- **不要自己拼域名或 URL 编码**：返回原始相对路径即可，宿主会统一编码和拼接前缀。
- **保持唯一性**：通常在文件名里带上 `record.id` 就能避免冲突；不同文件不要共用同一个 `storageKey`。
- **只影响后续上传**：修改配置或升级路径插件不会改写已有图片的链接。
- **失败处理**：遇到不支持的格式或无法生成路径时抛出 [`PluginError`](./plugin-errors.md#pluginerror)，本次上传会直接中止。
