# 主题快速开始

Picloom 主题用来替换公开的**首页**和**登录页**（管理后台始终保持默认界面）。用独立模板创建项目后，本地带热更新预览，打成 ZIP 上传到后台就能启用。

## 准备环境

- **Bun 1.5.0+**
- **一台 Picloom 测试实例**及 Owner 账号，用于最终安装验证。

## 1. 创建项目并启动预览

```sh
bun create @picloom/theme@0.2.2 ./my-theme
cd my-theme
bun install
bun run dev
```

打开 `http://127.0.0.1:5173/`（端口占用可用 `bun run dev --port 5174`）。右下角的模拟面板可以随时切换首页/登录页、语言、明暗模式、登录态和各种上传场景（加载中、上传中、成功、失败等），**所有上传和登录都是本地模拟，不连接真实后端**。

生成的项目结构非常干净，不需要手写 `theme.json` 或 `vite.config.ts`：

```text
my-theme/
├── src/index.ts        # defineTheme({...})：清单、配置 Schema 与挂载入口
├── src/Page.vue        # 首页与登录页组件
├── src/style.css       # 主题样式
├── public/assets/      # 静态图片等资源，通过 ctx.asset() 引用
├── dev/config.json     # 首次启动预览时自动生成的本地测试配置
└── package.json        # dev / preview / build / check 脚本
```

> 如果需要自定义 Vite 路径别名或组件打包插件，可以在根目录新增 `vite.config.ts`，`@picloom/theme-tools` 会自动把它和默认配置合并（`src/index.ts` 提取清单时运行于 Bun 并支持路径别名，自定义 Vite 插件作用于组件与样式打包）。

## 2. 修改主题信息与配置项

打开 `src/index.ts`，在 `defineTheme({...})` 中改好 `id`、`version` 和显示名称：

```ts
import { createApp } from "vue";
import { defineTheme, type ThemeContextOf } from "@picloom/theme-sdk";
import Page from "./Page.vue";
import "./style.css";

const theme = defineTheme({
  id: "example.my-theme",
  version: "0.1.0",
  defaultLocale: "en-US",
  messages: {
    "en-US": {
      "package.name": "My theme",
      "heading.label": "Hero heading",
      "login.heading": "Sign in",
    },
    "zh-CN": {
      "package.name": "我的主题",
      "heading.label": "首页标题",
      "login.heading": "登录",
    },
  },
  configSchema: {
    type: "object",
    properties: {
      heading: {
        type: "string",
        "x-localized": true,
        "x-ui": { labelKey: "heading.label" },
        default: { "en-US": "Welcome", "zh-CN": "欢迎" },
      },
    },
  },
  mount(container, context) {
    const app = createApp(Page, { context });
    app.mount(container);
    return { dispose: () => app.unmount() };
  },
});

export type AppThemeContext = ThemeContextOf<typeof theme>;
export default theme;
```

- 在 Vue 组件里用 `defineProps<{ context: AppThemeContext }>()` 配合 `const { state, config, t, localized } = useTheme(props.context)`（来自 `@picloom/theme-sdk/vue`）即可保留完整的 `config` 与 `t()` 类型推导；读取多语言配置标题用 `localized(config.heading)`，切语言时会自动刷新。
- 开发与打包提取清单时会在 Bun 中加载 `src/index.ts`，访问 `document`、`window` 等浏览器对象的初始化逻辑请放进 `mount()` 内部。
- 静态图片放进 `public/assets/bg.webp`，组件里通过 `ctx.asset("assets/bg.webp")` 获取地址；若在 `public/assets/` 下的附加 CSS 文件里引用同目录图片，请用相对路径 `url("./bg.webp")`（避免写绝对根路径 `/assets/...` 导致安装到线上子路径后 404）。
- 修改 `dev/config.json` 会立刻校验并刷新预览；新增配置项后如果 `dev/config.json` 已存在，直接编辑它填入符合 Schema 的测试值即可。

## 3. 构建、验证并安装

```sh
bun run typecheck
bun run check      # 在临时目录执行离线校验，不破坏已构建产物
bun run build      # 生成 dist/<id>-<version>.zip
bun run preview    # 用构建好的真实产物再预览一次
```

安装到 Picloom：

1. 以 Owner 登录后台，进入 **主题** 页面上传 ZIP 并确认安装。
2. 点击 **配置** 填写表单并保存，点 **预览首页 / 登录页** 检查效果，确认无误后点击 **应用到网站**。
3. 打开公开首页上传一张真实图片，再打开登录页验证登录流程。

下次发布更新时提高 `defineTheme` 中的 `version`（同 ID 同版本不能覆盖安装）。完整接口见[主题开发指南](./themes.md)，公开发布上架见[发布到扩展市场](./marketplace.md)。
