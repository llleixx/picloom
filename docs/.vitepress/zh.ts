import type { LocaleSpecificConfig, DefaultTheme } from "vitepress";

const guide = [
  {
    text: "开始使用",
    items: [
      { text: "快速开始", link: "/zh/guide/quick-start" },
      { text: "理解 Picloom", link: "/zh/guide/concepts" },
    ],
  },
  {
    text: "配置与使用",
    items: [
      { text: "存储源与存储组", link: "/zh/guide/storage" },
      { text: "上传配置与公开路径", link: "/zh/guide/profiles" },
      { text: "处理链", link: "/zh/guide/pipelines" },
      { text: "图片管理", link: "/zh/guide/files" },
      { text: "用户、游客与令牌", link: "/zh/guide/access" },
      { text: "安装与使用插件", link: "/zh/guide/plugins" },
      { text: "安装与使用主题", link: "/zh/guide/themes" },
      { text: "外部集成", link: "/zh/guide/integrations" },
      { text: "常见场景", link: "/zh/guide/recipes" },
    ],
  },
];

const operations = [
  {
    text: "部署运维",
    items: [
      { text: "Docker 部署", link: "/zh/operations/deploy" },
      { text: "域名与反向代理", link: "/zh/operations/proxy" },
      { text: "数据、备份与升级", link: "/zh/operations/data" },
      { text: "容量与并发", link: "/zh/operations/resources" },
      { text: "故障排查", link: "/zh/operations/troubleshooting" },
    ],
  },
];

const development = [
  { text: "开发者指南", link: "/zh/development/" },
  {
    text: "插件开发",
    items: [
      { text: "快速开始", link: "/zh/development/plugin-tooling" },
      { text: "路径插件", link: "/zh/development/plugin-path" },
      { text: "存储插件", link: "/zh/development/plugin-storage" },
      {
        text: "处理插件",
        link: "/zh/development/plugin-api",
        collapsed: false,
        items: [
          { text: "上传处理", link: "/zh/development/processors/upload" },
          { text: "访问处理", link: "/zh/development/processors/access" },
          { text: "保存后处理", link: "/zh/development/processors/post-save" },
        ],
      },
      { text: "配置、密钥与宿主能力", link: "/zh/development/plugin-config" },
      { text: "错误、测试与打包升级", link: "/zh/development/plugin-errors" },
    ],
  },
  {
    text: "主题开发",
    items: [
      { text: "快速开始", link: "/zh/development/theme-tooling" },
      { text: "主题开发指南", link: "/zh/development/themes" },
    ],
  },
  {
    text: "参考",
    items: [
      { text: "配置表单与多语言", link: "/zh/development/schema" },
      { text: "发布到扩展市场", link: "/zh/development/marketplace" },
    ],
  },
  {
    text: "核心开发",
    items: [
      { text: "本地开发", link: "/zh/development/contributing" },
      { text: "扩展工具链维护", link: "/zh/development/tooling-maintenance" },
      { text: "架构与代码导航", link: "/zh/development/architecture" },
      { text: "文件、副本与任务状态机", link: "/zh/development/states" },
      { text: "数据访问与初始化", link: "/zh/development/persistence" },
      { text: "文档站维护", link: "/zh/development/docs" },
    ],
  },
];

const reference = [
  {
    text: "查阅",
    items: [
      { text: "设置与环境变量", link: "/zh/reference/settings" },
      { text: "MCP 工具索引", link: "/zh/reference/mcp-tools" },
      { text: "HTTP API", link: "/zh/reference/http-api" },
      { text: "API 操作索引", link: "/zh/reference/api-operations" },
      {
        text: "官方插件",
        link: "/zh/reference/plugins",
        collapsed: true,
        items: [
          { text: "日期路径", link: "/zh/reference/plugins/date-path" },
          { text: "随机路径", link: "/zh/reference/plugins/random-path" },
          { text: "模板路径", link: "/zh/reference/plugins/template-path" },
          { text: "本地存储", link: "/zh/reference/plugins/local" },
          { text: "S3 兼容存储", link: "/zh/reference/plugins/s3" },
          { text: "WebDAV 存储", link: "/zh/reference/plugins/webdav" },
          { text: "FTP 存储", link: "/zh/reference/plugins/ftp" },
          {
            text: "OpenList 存储",
            link: "https://github.com/llleixx/picloom-extensions/blob/main/plugins/openlist/README.zh-CN.md",
          },
          {
            text: "NodeImage 存储",
            link: "https://github.com/llleixx/picloom-extensions/blob/main/plugins/nodeimage/README.zh-CN.md",
          },
          {
            text: "Telegram 存储",
            link: "https://github.com/llleixx/picloom-extensions/blob/main/plugins/telegram-storage/README.zh-CN.md",
          },
          { text: "图片处理", link: "/zh/reference/plugins/sharp" },
          { text: "水印", link: "/zh/reference/plugins/watermark" },
          {
            text: "腾讯云图片审核",
            link: "https://github.com/llleixx/picloom-extensions/blob/main/plugins/tencent-moderation/README.zh-CN.md",
          },
          {
            text: "本地 NSFW 审核",
            link: "https://github.com/llleixx/picloom-extensions/blob/main/plugins/nsfw-moderation/README.zh-CN.md",
          },
          {
            text: "本地 NSFW 审核（增强版）",
            link: "https://github.com/llleixx/picloom-extensions/blob/main/plugins/nsfw-moderation-pro/README.zh-CN.md",
          },
          {
            text: "AI 视觉标签",
            link: "https://github.com/llleixx/picloom-extensions/blob/main/plugins/ai-vision-tagger/README.zh-CN.md",
          },
          {
            text: "隐私守护",
            link: "https://github.com/llleixx/picloom-extensions/blob/main/plugins/privacy-guard/README.zh-CN.md",
          },
          {
            text: "Telegram 通知",
            link: "/zh/reference/plugins/telegram-notification",
          },
        ],
      },
      { text: "术语", link: "/zh/reference/glossary" },
    ],
  },
];

export const zh: LocaleSpecificConfig<DefaultTheme.Config> = {
  description: "自托管图片管理服务，支持多存储、水印、图片处理和插件扩展。",
  themeConfig: {
    nav: [
      {
        text: "使用指南",
        link: "/zh/guide/quick-start",
        activeMatch: "/zh/guide/",
      },
      {
        text: "部署运维",
        link: "/zh/operations/deploy",
        activeMatch: "/zh/operations/",
      },
      {
        text: "开发者",
        link: "/zh/development/",
        activeMatch: "/zh/development/",
      },
      {
        text: "参考",
        link: "/zh/reference/settings",
        activeMatch: "/zh/reference/",
      },
    ],
    sidebar: {
      "/zh/guide/": guide,
      "/zh/operations/": operations,
      "/zh/development/": development,
      "/zh/reference/": reference,
    },
    outline: { label: "本页目录", level: [2, 3] },
    docFooter: { prev: "上一篇", next: "下一篇" },
    editLink: {
      pattern: "https://github.com/llleixx/picloom/edit/main/docs/:path",
      text: "在 GitHub 上编辑此页",
    },
    lastUpdated: { text: "最后更新" },
    sidebarMenuLabel: "目录",
    returnToTopLabel: "返回顶部",
    darkModeSwitchLabel: "切换主题",
    langMenuLabel: "语言",
    skipToContentLabel: "跳至正文",
  },
};
