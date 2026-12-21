# 配置、密钥与宿主能力

这一页汇总写插件时最常用的四件事：声明配置与请求参数、读取加密密钥、调用宿主工具（Sharp / 文件 / 包资源 / Worker），以及操作日志、归类与 SDK 辅助函数。

## 1. 声明配置与请求参数

### 固定配置（`configSchema`）

用 JSON Schema 子集声明管理员在后台填写的配置，`definePlugin` 会自动把 `config` 类型推导进 `createInstance` 和 `validateConfig`：

```ts
configSchemaVersion: 1,
configSchema: {
  type: "object",
  properties: {
    width: {
      type: "integer",
      minimum: 1,
      default: 1280,
      "x-ui": { labelKey: "width.label" },
    },
  },
  required: ["width"],
},
```

- 没有配置项时可以省略 `configSchema`，但 `configSchemaVersion` 仍需填 `1`。
- `default` 只用来初始化后台新建表单；保存和 API 提交时不会偷偷补齐缺失字段，必填项请写进 `required`。
- 完整 Schema 关键字、控件提示和多语言写法见[配置表单与多语言](./schema.md)。

### 请求参数（`paramsSchema`） {#固定配置与请求参数}

上传（`upload`）和访问（`access`）阶段可以在 `configSchema` 旁边加 `paramsSchema`，让调用方按次传入参数（如 `?width=800` 或上传表单里的 `params={"width":800}`）：

```ts
paramsSchema: {
  type: "object",
  properties: {
    width: { type: "integer", minimum: 1, maximum: 8192 },
  },
},
```

后台新建处理链步骤时默认会勾选开放全部已声明参数，管理员可按需取消勾选；运行时通过 `input.params` 读取，优先级由插件自己定：

```ts
const width = params.width ?? config.width;
```

> 请求参数只支持一层可选的字符串、数值或布尔值；保存后阶段没有请求参数。

### 补充校验（`validateConfig`）

如果 Schema 表达不了跨字段关系（比如 `minWidth <= maxWidth`），加一个可选的 `validateConfig`：

```ts
async validateConfig(config) {
  return config.minWidth > config.maxWidth
    ? [{ path: "/maxWidth", message: "maxWidth must be >= minWidth" }]
    : [];
},
```

输入包含普通配置与敏感字段。返回空数组表示通过；`path` 是可选的 JSON Pointer（省略表示整份配置出错），`message` 是直接返回给调用方的错误文本。

---

## 2. 实例生命周期与密钥

后台保存一份配置后，宿主调用 `createInstance({ id, config, services })` 创建运行实例：

- `id: string` 是当前插件配置实例的唯一 ID（对应存储源 ID、路径实例 ID 或处理链步骤实例 ID）。
- 后台保存配置（包括仅替换敏感字段）会触发旧实例 `dispose()` 并重新调用 `createInstance`。
- 同一实例会并发处理多个请求，只适合放只读配置、可复用客户端或运行期内存缓存，**不要把单次请求的数据存到实例闭包里**。

### 读取密钥（`x-sensitive`） {#密钥与运行状态}

在 `configSchema` 中给密码、Token 字段加上 `"x-sensitive": true`，它们会加密单独存放，不会出现在 `config` 中（嵌套对象或敏感数组在密钥对象中保持相同的嵌套层级），运行时通过 `services.readSecrets()` 按需读取：

```ts
readSecrets(): Promise<Readonly<TSecrets>>;
```

```ts
// 按需读取解密后的只读凭据（未填写可选密钥时对应字段缺失，无敏感字段时为 {}）
const secrets = await services.readSecrets();
const token = secrets.token ?? "";
```

---

## 3. 宿主服务（`services`）

`createInstance` 收到的 `services` 提供以下能力：

| 成员                    | 签名 / 说明                                                                                                                                                             |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `services.images.sharp` | 宿主内置的 `sharp` 模块，直接复用，不要把原生 Sharp 打进插件 ZIP                                                                                                        |
| `services.log`          | `(level: "info" \| "warn" \| "error", event: string, fields?: LogFields) => void`（`LogFields` 值为 `string \| number \| boolean \| null`），输出带实例 ID 的结构化日志 |
| `services.readSecrets`  | `() => Promise<Readonly<TSecrets>>`，读取当前实例的加密凭据                                                                                                             |
| `services.package`      | 读取随包分发的只读文件或启动受管 Worker（签名见下）                                                                                                                     |

### 包内资源与 Worker（`services.package`）

把模型、字体等静态文件放进项目 `assets/` 目录，把后台 Worker 源码放进 `src/workers/*.ts`（构建自动产出 `workers/*.js`），运行时通过包根目录相对路径访问：

```ts
interface PackageResources {
  resolveAsset(relativePath: string): Promise<string>; // 返回磁盘绝对路径
  readAsset(relativePath: string): Promise<Uint8Array>; // 读入内存字节
  openAsset(relativePath: string): Promise<ReadableStream<Uint8Array>>; // 打开只读流
  createWorker(entry: string): Worker; // 启动标准 Web Worker
}
```

```ts
const bytes = await services.package.readAsset("assets/banner.txt");
const worker = services.package.createWorker("workers/classifier.js");
```

通过 `createWorker` 启动的 Worker 由宿主自动跟踪，实例 `dispose()` 时会自动调用 `terminate()`。

---

## 4. 调用上下文、文件与归类

### 调用上下文（`context`） {#调用上下文}

每次方法调用都会收到独立的 `context`：

| 成员                   | 签名 / 说明                                                                                                                                                                                               |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `context.signal`       | `AbortSignal`，传给 `fetch`、流操作或 `withAbortSignal`，响应取消与超时                                                                                                                                   |
| `context.requestId`    | `string`，当前请求或后台任务的追踪 ID                                                                                                                                                                     |
| `context.log`          | `(level: "info" \| "warn" \| "error", event: string, fields?: LogFields) => void`（`LogFields` 值为 `string \| number \| boolean \| null`）                                                               |
| `context.data`         | 仅处理插件可用；同步方法 `get(ns: string): Json \| undefined`（未设置返回 `undefined`）与 `set(ns: string, value: Json): void`，在同一次处理链执行的步骤间共享临时 JSON，序列化总上限 256 KiB（超限抛错） |
| `context.organization` | 仅上传与保存后阶段可用；管理当前图片归属用户的标签与集合                                                                                                                                                  |

### 文件输入与输出 {#文件与输出}

宿主通过 `FileInput` 把图片交给插件，不需要关心临时文件存在哪里：

| 成员                       | 签名 / 说明                                                                                                                                                                                                                                 |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `file.metadata`            | `Readonly<{ mimeType: string \| null; byteSize: number \| null; width: number \| null; height: number \| null; animated?: boolean; alpha?: boolean }>`                                                                                      |
| `file.openRead()`          | `() => Promise<ReadableStream<Uint8Array>>`，适合大文件流式读取                                                                                                                                                                             |
| `file.readBytes(options?)` | `(options?: { maxBytes?: number; signal?: AbortSignal }) => Promise<Uint8Array>`；传入 `maxBytes` 超限时抛 `PluginError("RESOURCE_LIMIT")`，可选传入子超时 `signal`（省略 `maxBytes` 会缓冲整份当前输入，存量导入图片不受上传大小上限约束） |

处理插件需要输出替换图片时，调用 `await input.writeOutput(stream | Uint8Array)` 拿到不透明句柄 `OutputToken`（不要自行构造或读取属性），原样放进 `{ status: "replace", output }` 返回即可。

### 文件上下文与归类 {#文件上下文与归类}

上传、路径和保存后阶段通过 `input.record` 拿到文件快照：

```ts
interface FileContext {
  readonly id: string;
  readonly createdAt: number; // Unix 毫秒时间戳
  readonly origin: {
    readonly kind: "upload" | "import";
    readonly userId: string | null;
  };
  readonly ownerId: string | null; // 注册用户 ID；null 表示访客图片
  readonly organization: {
    readonly tags: readonly { readonly id: string; readonly name: string }[];
    readonly collections: readonly {
      readonly id: string;
      readonly name: string;
    }[];
  };
}
```

`context.organization` 完整签名如下（`limit` 默认 `50`、范围 `1–100`，`offset` 默认 `0`）：

```ts
interface OrganizationWriter {
  listTags(query?: {
    q?: string;
    limit?: number;
    offset?: number;
  }): Promise<{ items: { id: string; name: string }[]; total: number }>;
  listCollections(query?: {
    q?: string;
    limit?: number;
    offset?: number;
  }): Promise<{ items: { id: string; name: string }[]; total: number }>;
  ensureTag(input: { name: string }): Promise<{ id: string; name: string }>;
  ensureCollection(input: {
    name: string;
  }): Promise<{ id: string; name: string }>;
}
```

- **访客图片限制**：当 `record.ownerId === null` 时，`context.organization` 对象虽然存在，但调用任何方法或返回非空归类都会直接抛错拒绝——请先判断 `if (record.ownerId)`。
- **保留原归类并追加**：返回 `organization.tagIds` 会设置为最终标签列表，想在已有标签基础上**追加**时请合并已有 ID：

```ts
if (record.ownerId) {
  const tag = await context.organization.ensureTag({ name: "Landscape" });
  const tagIds = [...record.organization.tags.map((t) => t.id), tag.id];
  return { status: "pass", organization: { tagIds } };
}
```

---

## 5. SDK 辅助子路径 {#sdk-辅助子路径}

| 导入路径                          | 函数签名                                                                                                                                                                                                            | 用途                                                                                                                                                      |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@picloom/plugin-sdk`（及 `/fs`） | `logicalKey(key: string): string`                                                                                                                                                                                   | 校验相对路径键，合法返回原串，非法抛 `PluginError("INVALID_INPUT")`                                                                                       |
| `@picloom/plugin-sdk`（及 `/fs`） | `withAbortSignal<T extends { destroy(): unknown }, R>(resource: T, signal: AbortSignal \| undefined, op: () => Promise<R>): Promise<R>`                                                                             | 在 `signal` 取消或 `op` 抛错时自动调用 `resource.destroy()`（常用于包装 Sharp 实例）                                                                      |
| `@picloom/plugin-sdk`（及 `/fs`） | `retainStream(stream: ReadableStream<Uint8Array>, release: () => void \| Promise<void>, signal?: AbortSignal): ReadableStream<Uint8Array>`                                                                          | 包装返回流，在读取完成、出错或取消时执行 `release` 清理句柄                                                                                               |
| `@picloom/plugin-sdk/fs`          | `contained(root: string, key: string): string`                                                                                                                                                                      | 纯路径计算，确保 `key` 解析后仍在 `root` 目录内，返回绝对路径                                                                                             |
| `@picloom/plugin-sdk/fs`          | `safePath(root: string, key: string, createParents = false): Promise<string>`                                                                                                                                       | 校验路径不越界、不含符号链接；`createParents` 为 `true` 时顺带创建父目录                                                                                  |
| `@picloom/plugin-sdk/fs`          | `writeStream(path: string, stream: ReadableStream<Uint8Array>, limit: number, signal?: AbortSignal): Promise<number>`                                                                                               | 以独占新建模式（`wx`）把流落盘并 `fsync`，超 `limit` 字节抛 `RESOURCE_LIMIT`，返回写入字节数                                                              |
| `@picloom/plugin-sdk/fs`          | `remove(path: string): Promise<void>`                                                                                                                                                                               | 删除文件，文件不存在（`ENOENT`）时静默忽略                                                                                                                |
| `@picloom/plugin-sdk/http`        | `timeoutSignal(signal: AbortSignal, timeoutMs: number): AbortSignal`                                                                                                                                                | 合并请求取消信号与毫秒超时信号                                                                                                                            |
| `@picloom/plugin-sdk/http`        | `safeHttpUrl(raw: unknown, options?: { httpsOnly?: boolean; redactTokens?: readonly string[] }): string`                                                                                                            | 校验 HTTP(S) URL 不含账密且未泄露指定敏感子串，非法抛 `INVALID_DATA`                                                                                      |
| `@picloom/plugin-sdk/http`        | `withMultipart<T>(file: FileInput, fieldName: string, filename: string, fields: Record<string, string>, signal: AbortSignal, send: (body: ReadableStream<Uint8Array>, headers: Headers) => Promise<T>): Promise<T>` | 不缓冲整张图片，流式拼装带 `Content-Length` 的 `multipart/form-data` 请求体并校验实际传输字节数                                                           |
| `@picloom/plugin-sdk/scan`        | `scanScope(scope?: string): string`                                                                                                                                                                                 | 去除首尾空白与 `/`，非空时校验为合法相对路径段                                                                                                            |
| `@picloom/plugin-sdk/scan`        | `encodeCursor(scope: string, state: unknown): string`                                                                                                                                                               | 将扫描范围与自定义分页状态编码为 `base64url` 游标（上限 `32,768` 字符，超限抛 `INVALID_INPUT`）                                                           |
| `@picloom/plugin-sdk/scan`        | `decodeCursor<T>(cursor: string \| undefined, scope: string): T \| null`                                                                                                                                            | 校验游标长度（`<= 32,768`）、格式版本与 `scope` 一致性（首页 `cursor === undefined` 返回 `null`，不匹配抛 `INVALID_INPUT`；`state` 内部结构仍由插件校验） |
