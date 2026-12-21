# 主题开发指南

主题是一个浏览器端 ESM 模块，宿主把它挂载到首页（`/`）或登录页（`/login`）容器里，并通过 `ThemeContext` 提供全部状态与操作能力。主题不需要自己对接 HTTP API、分片上传、CSRF 或权限控制。

## 1. 声明主题（`defineTheme`） {#主题包}

所有主题信息都在 `src/index.ts` 里通过 `defineTheme({...})` 声明，构建时由 `@picloom/theme-tools` 自动提取成包根目录的 `theme.json`：

| 字段            | 必填 | 说明                                                                                                                                                                                                      |
| --------------- | ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`            | 是   | 稳定标识；小写字母开头，可含小写字母、数字、`.`、`_`、`-`，最长 100 字符；外部主题不能以 `builtin.` 开头，`picloom.` 保留给官方扩展                                                                       |
| `version`       | 是   | 标准 SemVer 版本（如 `1.0.0`），最长 64 字符                                                                                                                                                              |
| `apiVersion`    | 否   | 宿主协议版本，默认 `1`                                                                                                                                                                                    |
| `author`        | 否   | 作者名，最长 200 字符                                                                                                                                                                                     |
| `defaultLocale` | 是   | 主题文案与多语言配置的默认回退语言（规范 BCP 47，如 `en-US`）                                                                                                                                             |
| `messages`      | 是   | 主题界面与表单文案字典；`defaultLocale` 必须包含 `"package.name"`（名称），可选 `"package.description"`（简介）                                                                                           |
| `pages`         | 否   | 可写数组 `["home"]` 或对象 `{ home: { styles?: ["assets/home.css"] }, login: {} }`；省略时默认同时支持 `home` 和 `login`（单页附加样式文件放在源码 `public/assets/` 下，此处填去掉 `public/` 的相对路径） |
| `styles`        | 否   | 公共样式路径列表；`src/index.ts` 导入的 CSS 会自动打成 `style.css` 并加入清单                                                                                                                             |
| `preview`       | 否   | 后台主题卡片展示的预览图相对路径（如 `"assets/preview.webp"`，源文件放 `public/assets/` 下，支持 PNG / JPEG / WebP）                                                                                      |
| `configSchema`  | 否   | 后台配置表单，省略表示无配置项（配置为 `{}`）                                                                                                                                                             |
| `mount`         | 是   | 挂载入口 `(container: HTMLElement, ctx: ThemeContext) => ({ dispose() }) \| Promise<{ dispose() }>`                                                                                                       |

> 主题包 ZIP 上限 20 MiB（解压后 50 MiB、最多 512 个文件）。框架和依赖会打包进入口，包内静态资源位于 `/assets/themes/:id/:version/...` 且**公开可访问**，不要放任何私密文件。

## 2. 挂载与响应状态（Vue / 原生）

### Vue 3 推荐写法：`useTheme`

从 `@picloom/theme-sdk/vue` 导入 `useTheme(context)`，返回 `{ ctx, config, state, t, localized, formatLink }`——`state` 是 `ShallowRef<Snapshot>`，`t`、`localized`、`formatLink` 已自动绑定响应式语言与复制格式，组件卸载时自动清理订阅：

```vue
<script setup lang="ts">
import { computed } from "vue";
import { useTheme } from "@picloom/theme-sdk/vue";
import type { AppThemeContext } from "./index";

const props = defineProps<{ context: AppThemeContext }>();
const { state, config, t, localized, formatLink } = useTheme(props.context);

const title = computed(
  () => localized(config.heading) || state.value.site.name,
);
</script>

<template>
  <div :class="{ dark: state.dark }">
    <main v-if="state.page === 'home'">{{ title }}</main>
    <main v-else>{{ t("login.heading") }}</main>
  </div>
</template>
```

### 原生或其他框架

直接用 `ctx.subscribe(listener)` 订阅状态变化（注册时会立即同步触发一次），并在 `dispose()` 中清理监听器和 DOM：

```ts
mount(container, ctx) {
  const stop = ctx.subscribe((state) => {
    container.textContent = state.site.name;
  });
  return {
    dispose() {
      stop();
      container.replaceChildren();
    },
  };
}
```

## 3. `Snapshot` 完整字段参考

`state.value`（即 `ctx.getSnapshot()`）包含渲染首页与登录页所需的全部实时状态：

| 字段                       | 类型                                                                       | 说明                                                                                                                                                                                                                                                                                                          |
| -------------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `page`                     | `"home" \| "login"`                                                        | 当前正在渲染的页面，单组件主题用它切换首页与登录视图                                                                                                                                                                                                                                                          |
| `site`                     | `{ name, description, logoUrl, faviconUrl }`                               | 站点品牌信息（均为 `string`，未设置时为 `""`）                                                                                                                                                                                                                                                                |
| `user`                     | `{ name: string } \| null`                                                 | 当前已登录用户；访客为 `null`                                                                                                                                                                                                                                                                                 |
| `locale` / `defaultLocale` | `string`                                                                   | 当前生效语言代码与站点默认语言代码                                                                                                                                                                                                                                                                            |
| `locales`                  | `readonly string[]`                                                        | 当前允许切换的语言代码列表（如 `["en-US", "zh-CN"]`）                                                                                                                                                                                                                                                         |
| `languages`                | `readonly { tag: string; name: string; direction: string }[]`              | 语言下拉菜单元数据（含本地化显示名 `name` 和文字方向 `direction`）                                                                                                                                                                                                                                            |
| `mode` / `dark`            | `"light" \| "dark" \| "auto"` / `boolean`                                  | `mode` 是用户选择的外观偏好；`dark` 是已结合系统深浅色解析出的最终布尔值，样式切换直接用 `state.dark`                                                                                                                                                                                                         |
| `loading` / `error`        | `boolean` / `string`                                                       | 初始状态拉取中标记，以及宿主已翻译好的全局加载错误（无错为 `""`）                                                                                                                                                                                                                                             |
| `profiles`                 | `readonly Profile[]`                                                       | 上传配置列表，每项为 `{ id, name, enabled, available, maxUploadBytes: number, allowedMimeTypes: string[], reason: string \| null }`（`reason` 为不可用时宿主已翻译的原因）                                                                                                                                    |
| `selectedProfileId`        | `string`                                                                   | 当前选中的上传配置 ID；无可用配置时为 `""`                                                                                                                                                                                                                                                                    |
| `uploads`                  | `readonly Upload[]`                                                        | 上传队列，每项为 `{ id, name, size: number, profileName, sourceUrl?, status, progress, resumable?, error?, result?: { id: string; url: string } }`（远程 URL 上传项 `size` 固定为 `0`），`status` 为 `"queued" \| "uploading" \| "processing" \| "success" \| "failed" \| "cancelled"`，`progress` 为 `0–100` |
| `organization`             | `{ tagIds: readonly string[]; collectionIds: readonly string[] }`          | 当前为下一批上传选中的标签与集合 ID（访客始终为空数组）                                                                                                                                                                                                                                                       |
| `login`                    | `{ busy: boolean; error: string; expired: boolean; unavailable: boolean }` | 登录表单状态：`error` 为已翻译的错误提示，`expired` 为会话过期提示                                                                                                                                                                                                                                            |
| `copy`                     | `{ format: string; auto: boolean; formats: readonly string[] }`            | 链接复制偏好；`formats` 固定为 `["URL", "Markdown", "HTML", "BBCode"]`                                                                                                                                                                                                                                        |
| `notice`                   | `string`                                                                   | 宿主发出的临时提示文本（4 秒后自动清空，无提示时为 `""`）                                                                                                                                                                                                                                                     |

## 4. `ThemeContext` 方法与 SDK 辅助函数

### 站点、语言与导航

- `ctx.config`：当前挂载的主题配置对象（一次挂载期间固定）
- `ctx.t(key, params?)`：读取主题 `messages` 文案并替换 `{name}` 参数
- `ctx.localized(value)`：按回退规则读取 `x-localized` 配置字段文本
- `ctx.asset(path: string): string`：将包内相对路径（如 `"assets/bg.webp"`）转为完整可访问 URL
- `ctx.setLocale(locale: string): void`：切换到 `state.locales` 允许的语言（预览模式下仅改内存状态，不写 `localStorage`）
- `ctx.setMode(mode: "light" | "dark" | "auto"): void`：切换外观模式
- `ctx.navigate(page: "home" | "login" | "app"): void`：在首页、登录页或管理后台（`/app/images`）之间跳转
- `ctx.refresh(): Promise<void>`：重新拉取站点设置、会话与上传配置

### 上传队列与粘贴辅助

- `ctx.selectProfile(id: string): void`：切换当前可用的上传配置
- `ctx.uploads.add(files: File[]): void`：将本地文件数组加入队列（`<input type="file">` 的 `FileList` 请先 `Array.from(files)`）
- `ctx.uploads.addUrls(urls: string[]): void`：将 `http(s)://` 远程图片 URL 数组加入队列
- `ctx.uploads.cancel(id): Promise<void>` / `resume(id): void` / `dismiss(id): Promise<void>`：取消、续传（`resumable === true` 时）或从队列移除记录
- 进度到 `100` 后可能处于 `status === "processing"`（服务端处理与落盘），最终成功以 `status === "success"` 且存在 `result.url` 为准。

`@picloom/theme-sdk` 根入口内置了 3 个纯浏览器辅助函数，处理拖拽/粘贴和文件大小展示时可直接导入：

```ts
// 判断事件目标是否为 input / textarea / select / contentEditable，避免拦截正常打字粘贴
isEditableElement(target: EventTarget | null): boolean;

// 从 paste 事件的 e.clipboardData 提取图片文件或纯文本中的 HTTP(S) 链接（有文件时优先返回 files）
extractClipboardUploads(data: DataTransfer | null | undefined): { files: File[]; urls: string[] };

// 将字节数格式化为紧凑人类可读文本（如 "840 B"、"1.5 MB"）
formatBytes(bytes: number): string;
```

### 登录与链接复制

- `ctx.login(username: string, password: string): Promise<void>`：提交登录请求。**登录成功后宿主会自动刷新会话并跳转到返回目标页**（`?return=...` 或管理后台），主题无需手动调用 `ctx.navigate`；登录失败不会抛异常，错误信息直接更新到 `state.login.error`。
- `ctx.logout(): Promise<void>`：在当前页面退出登录，清空 `state.user` 与 `state.organization` 并重新拉取当前可用的上传方案；失败不会抛异常，网络或服务端错误会写入 `state.notice`。
- `ctx.links.format(url: string): string`：按当前 `state.copy.format` 格式化链接（Vue 中直接用 `useTheme` 返回的 `formatLink(url)`）
- `ctx.links.copy(url: string): Promise<void>` / `ctx.links.copyAll(): Promise<void>`：按当前格式复制单条或全部已成功链接到剪贴板，**成功或剪贴板不可用均由宿主自动写入 `state.notice`（不抛异常）**，主题直接渲染 `state.notice` 即可，无需重复弹提示
- `ctx.links.setPreferences(format: string, auto: boolean): void`：设置链接格式（区分大小写：`"URL" | "Markdown" | "HTML" | "BBCode"`，也可直接遍历 `state.copy.formats`）与上传成功后自动复制开关

### 上传归类（仅已登录用户）

- `ctx.organization.list(kind: "tags" | "collections", query?: { q?: string; limit?: number; offset?: number }): Promise<{ items: { id: string; name: string }[]; total: number }>`：搜索与分页读取当前用户的分类（`limit` 默认 `50`，范围 `1–100`）；失败时直接 reject 抛出 `message` 已本地化的 `Error`
- `ctx.organization.create(kind: "tags" | "collections", name: string): Promise<{ id: string; name: string }>`：新建标签或集合；重名或校验失败时直接 reject 抛出 `message` 已本地化的 `Error`（不写 `state.notice`）
- `ctx.organization.select(selection: { tagIds: readonly string[]; collectionIds: readonly string[] }): void`：更新 `state.organization`；每张图片在入队瞬间快照当时的归类选择（访客状态 `state.user === null` 时隐藏归类控件即可）

## 5. 配置表单与多语言文本 {#配置与多语言文本}

在 `configSchema` 中给字符串字段加 `"x-localized": true`，管理员就可以在后台用“编辑翻译”弹窗为不同语言填写文案：

```ts
configSchema: {
  type: "object",
  properties: {
    heading: {
      type: "string",
      "x-localized": true,
      minLength: 1,
      default: { "en-US": "Welcome", "zh-CN": "欢迎" },
      "x-ui": { labelKey: "heading.label" },
    },
  },
},
```

- **值格式**：保存为 `{ [bcp47Locale]: string }` 字典；长度、正则、`enum` 和组合约束会作用于每条译文。未声明 `maxLength` 的主题字符串默认上限 10000 字符。
- **回退顺序**：`localized(val)` / `ctx.localized(val)` 依次按「当前语言 → 基础语言（如 `zh`）→ 主题 `defaultLocale` → 首个非空译文 → `""`」取值。
- **校验与生效**：保存配置、预览和应用执行同一套完整校验。点击“应用到网站”时宿主会对当前配置拍一份快照，后续继续修改配置不会影响线上页面，直到再次点击应用。
- **语言解耦**：访客可选语言由站点设置决定，与主题包解耦；主题不需要声明 `supportedLocales`。
- **安全边界**：主题配置是公开数据，不支持 `x-sensitive` 和 `x-immutable`；`x-ui.widget: "password"` 只是前端遮罩，不能用来存密钥。

完整 Schema 规则见[配置表单与多语言](./schema.md)，参考真实主题实现可以看官方 [Horizon 主题](https://github.com/llleixx/picloom-extensions/blob/main/themes/horizon/README.md)。
