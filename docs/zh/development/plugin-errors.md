# 错误、测试与打包升级

这一页讲清楚四件事：报错怎么抛、取消和资源怎么清理、怎么写本地单测，以及打包发布与版本升级。

## 1. 错误处理 {#pluginerror-字段}

先区分**业务结果**和**执行错误**：

- 图片不需要处理 → 返回 `pass`
- 格式不适用（如静态缩放遇到 GIF）→ 返回 `unsupported`
- 业务规则拦截（如违规审核、禁止上传某类型）→ 返回 `reject` 或 `block` / `delete`
- 网络超时、认证失败、磁盘读写错误等**无法完成操作** → 抛出 `PluginError`

### `PluginError`

```ts
import { PluginError } from "@picloom/plugin-sdk";

throw new PluginError("NETWORK", "Upload timed out", {
  retryable: true, // 临时故障可重试；默认 false
  cause: err, // 可选，仅用于调试
});
```

常用错误码（宿主会自动映射为 `PLUGIN_*` HTTP 错误码，不需要核心认识插件自定义码）：

| 错误码                             | 适用场景                               |
| ---------------------------------- | -------------------------------------- |
| `INVALID_CONFIG` / `INVALID_INPUT` | 持久配置无效 / 本次入参或定位无效      |
| `ACCESS_DENIED`                    | 密钥错误、认证或权限被拒               |
| `NOT_FOUND` / `CONFLICT`           | 对象不存在 / 状态冲突                  |
| `RESOURCE_LIMIT` / `RATE_LIMITED`  | 文件过大、配额超限 / 上游限流          |
| `UNSUPPORTED`                      | 不支持该操作或格式                     |
| `NETWORK` / `IO` / `SERVICE`       | 网络超时 / 本地 IO 失败 / 上游服务异常 |
| `INVALID_DATA` / `FAILED`          | 响应损坏或未分类失败                   |

- 设 `retryable: true` 表示临时故障，后台任务（写入、删除、保存后处理）会按重试策略自动重试；同步上传和访问请求不会因此变成后台任务。
- 超时或断连不一定代表远端没执行成功，需要防重时用宿主传入的 `operationId` 做幂等键。

---

## 2. 取消与实例释放 {#取消与资源释放}

### 响应取消信号

把 `context.signal` 传给网络请求，耗时步骤间检查 `signal.throwIfAborted()`；对于 Sharp 等带 `destroy()` 的资源，用 `withAbortSignal` 兜底清理：

```ts
signal.throwIfAborted();
const res = await fetch(url, { signal });
```

### 释放实例（`dispose`） {#并发调用与实例生命周期}

如果 `createInstance` 里创建了连接池、定时缓存等长期资源，在返回的运行对象上实现可选的 `dispose()`：

```ts
async createInstance({ config }) {
  const client = createClient(config);
  return {
    async write(input, ctx) { /* ... */ },
    async dispose() {
      await client.close();
    },
  };
}
```

宿主在停机、删除实例或配置重载时调用 `dispose()`（若旧实例还有正在执行的请求，会等它们结束后再调用）。通过 `services.package.createWorker()` 启动的 Worker 会由宿主自动终止。

---

## 3. 本地单测 {#本地单测}

`definePlugin({...})` 返回 `{ manifest, module }` 对象：路径和存储插件的钩子直接在 `plugin.module.createInstance` 上，处理插件按阶段挂在 `plugin.module.stages.<stage>.createInstance` 上。

不需要启动整个 Picloom 服务，直接用 `@picloom/plugin-sdk/testing` 就能测插件逻辑：

```ts
import { expect, test } from "bun:test";
import {
  createMemoryFile,
  createTestContext,
  createTestOutputStore,
  createTestRecord,
  createTestServices,
} from "@picloom/plugin-sdk/testing";
import resizePlugin from "../src/index";

test("resizes wide image", async () => {
  const services = createTestServices({ packageRoot: process.cwd() });
  const bytes = await services.images
    .sharp({
      create: { width: 2000, height: 1000, channels: 3, background: "#336699" },
    })
    .png()
    .toBuffer();

  const instance = await resizePlugin.module.stages.upload.createInstance({
    id: "test-step",
    config: { width: 1280 },
    services,
  });
  const outputs = createTestOutputStore();
  const res = await instance.process(
    {
      params: {},
      file: createMemoryFile(bytes, {
        mimeType: "image/png",
        width: 2000,
        height: 1000,
      }),
      record: createTestRecord({ id: "abc" }),
      limits: { maxDimension: 8192, maxPixels: 40_000_000 },
      writeOutput: outputs.writeOutput,
    },
    createTestContext(),
  );
  expect(res.status).toBe("replace");
  if (res.status === "replace") {
    const meta = await services.images
      .sharp(outputs.readOutput(res.output))
      .metadata();
    expect(meta.width).toBe(1280);
  }
});
```

`@picloom/plugin-sdk/testing` 提供的辅助函数速查：

| 函数签名                                         | 说明                                                                                                                                             |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `createTestServices({ secrets?, packageRoot? })` | 创建内存版 `InstanceServices`（自带真实 `sharp`、包资源加载、日志数组 `logs` 及手动清理 Worker 的 `disposeWorkers()`）                           |
| `createTestContext(signal?, ownerId?)`           | 创建带 `signal`、`data`、`organization` 和 `logs` 收集数组的测试上下文（`ownerId` 传 `null` 可模拟访客）                                         |
| `createTestRecord(overrides?)`                   | 生成测试 `FileContext`，可按需覆盖 `{ id, createdAt, ownerId, origin, organization }`                                                            |
| `createMemoryFile(bytes, metadata?, signal?)`    | 用 `Uint8Array` 构造内存 `FileInput`（`mimeType` 未传时默认 `"image/png"`，显式传 `null` 可模拟未知 MIME，`byteSize` 自动取 `bytes.byteLength`） |
| `createTestOutputStore(signal?)`                 | 返回 `{ writeOutput, readOutput(token): Uint8Array }`，用于捕获并读取处理插件产出的图片字节（支持响应 `signal` 取消挂起流）                      |

---

## 4. 打包与分发 {#构建依赖}

独立模板已配置好类型检查、离线校验和打包脚本：

```sh
bun run typecheck  # TypeScript 静态类型检查
bun run check      # 离线校验清单与构建结构
bun run build      # 打包并输出 dist/<id>-<version>.zip
```

生成的 ZIP 结构如下（上限 200 MiB，解压后不超过 400 MiB）：

```text
plugin.json       # 构建时从 definePlugin 自动提取
index.js          # 合并了 JS 依赖的 ESM 入口
workers/*.js      # 可选，来自 src/workers/*.ts
assets/**         # 可选，来自项目 assets/
LICENSE* / THIRD_PARTY_NOTICES / licenses/**  # 可选，随包分发的许可证
```

- Picloom 安装插件时**不会**运行 `bun install`，所有第三方 JS 依赖都会随入口打包；Node 内置模块（`node:*`）由 Bun 原生提供，Sharp 复用 `services.images.sharp`。
- 构建时会加载入口提取清单，不要在模块顶层发网络请求或写文件。
- 公开发布并上架到后台插件市场见[发布到扩展市场](./marketplace.md)。

---

## 5. 版本升级与配置迁移 {#升级配置实例}

同 `id` 同 `version` 不能覆盖安装；发布改动时提升 `version`。安装新版本不会自动切走已有实例，管理员可以在后台手动选择新版本、预览迁移结果并确认升级。

### `migrateConfig` {#migrateconfig-转换旧配置}

只有当你调整了 `configSchema` 结构（同时提高 `configSchemaVersion`）时，才需要实现 `migrateConfig` 来把旧配置转换成新结构：

```ts
configSchemaVersion: 2,
async migrateConfig({ from, config }) {
  if (from.configSchemaVersion === 1) {
    const { width, ...rest } = config;
    return { ...rest, maxWidth: width ?? 1280 };
  }
  return config;
},
```

- `from` 包含 `{ pluginVersion, configSchemaVersion }`，`config` 包含旧的普通配置和已解密的敏感值。只要目标版本声明了 `migrateConfig`，生成升级预览时就会调用它，确认提交时则校验并保存管理员最终提交的配置。
- 宿主不会替返回值补默认值，新增必填字段请由 `migrateConfig` 填好，或留给管理员在升级预览页面补齐（预览阶段校验目标 `configSchema`，`validateConfig` 与不可变字段约束在确认提交时执行）。
- `migrateConfig` 抛错会统一中止升级并返回 `PLUGIN_MIGRATION_FAILED`，不会修改原实例；若希望向管理员指出具体需修正的字段，请返回转换后的对象交由目标 Schema 或 `validateConfig` 产出字段级提示。
- 如果没有实现 `migrateConfig`，宿主会直接用新 Schema 校验旧配置；结构兼容时升级预览一键通过。
