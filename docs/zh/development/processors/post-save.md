# 保存后处理

保存后处理在图片发布之后由后台异步执行，适合内容审核（屏蔽/删除）、Webhook 通知、异步转码替换或自动归类。

> 因为是异步执行，上传成功时保存后处理尚未跑完，图片在审核完成前可能已经被访问。

## 完整示例

下面的示例检查图片宽度，超过阈值时返回 `block` 建议屏蔽，并把实际宽度和阈值记录到 `details` 中，供后台图片详情展示：

<<< ../../../../examples/post-save/src/index.ts

安装后，在后台创建保存后处理链并添加 **宽度审核示例**，绑定到上传配置即可验证。

## 接口说明

```ts
process(
  input: PostSaveProcessInput,
  context: PostSaveContext,
): Promise<PostSaveResult>;
```

### 输入

| 字段                  | 说明                                                                                                                                                                                              |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `operationId`         | 本步骤的操作标识，任务重试时保持不变，可用于外部通知去重                                                                                                                                          |
| `record`              | 文件身份、归属和当前归类                                                                                                                                                                          |
| `publicPath` / `url`  | 公开路径与完整链接（未配站点域名时 `url` 可能为相对路径）                                                                                                                                         |
| `file`                | 当前图片（可能已被前序步骤替换），需要读字节时用 `file` 而非请求 `url`                                                                                                                            |
| `currentDisposition`  | 前序步骤累计的处置结果：`"pass" \| "block" \| "delete"`                                                                                                                                           |
| `previousResults`     | `readonly Readonly<PostSaveStepResult>[]`，本次尝试中已完成步骤的结果，每项含 `stepId`、`pluginId`、`pluginVersion`、`completedAt`（毫秒时间戳）、`status` 以及可选的 `organization?`、`details?` |
| `limits`              | `{ maxDimension: number; maxPixels: number }`，单边像素与总像素上限                                                                                                                               |
| `writeOutput(source)` | `(source: ReadableStream<Uint8Array> \| Uint8Array) => Promise<OutputToken>`，写入替换图片并异步返回 `OutputToken`                                                                                |

`context` 提供 `signal`、`requestId`、`log`、步骤间临时共享的 `data`，以及注册用户图片的 `organization` 服务。

### 返回值

```ts
type PostSaveResult = {
  readonly organization?: OrganizationUpdate;
  readonly details?: Config;
} & (
  | { readonly status: "pass" | "block" | "delete" }
  | { readonly status: "replace"; readonly output: OutputToken }
);
```

| `status`  | 宿主行为                                                                           |
| --------- | ---------------------------------------------------------------------------------- |
| `pass`    | 保持当前图片与累计处置，继续下一步                                                 |
| `replace` | 把新内容交给后续步骤；整条处理链成功且最终未被删除时，发布替换内容并保留原公开链接 |
| `block`   | 累计“屏蔽”决定，继续下一步                                                         |
| `delete`  | 累计“删除”决定，继续下一步                                                         |

- **处置优先级**：按 `delete > block > pass` 累计。前面步骤决定 `block` 或 `delete` 后，后面步骤返回 `pass` 或 `replace` 不会撤销它。
- **`details` 摘要**：任意 JSON 对象，会展示在图片详情里并传给后续步骤（整条处理链的结果摘要上限 64 KiB），不要放密钥或图片字节。
- **失败与重试**：保存后阶段没有 `unsupported` 返回状态；遇到不支持的输入请抛出 `new PluginError("UNSUPPORTED", ...)`（默认 `retryable: false`，该任务会直接停止自动重试，已发布的原图保持可用）。若后续步骤抛错失败，中间步骤的 `replace` 不会发布，但前面已经产生的 `block`/`delete` 仍会生效。后台重试会从处理链第一步重跑，外部通知请用 `operationId` 去重。
