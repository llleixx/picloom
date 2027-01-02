import type { LocaleSpecificConfig, DefaultTheme } from "vitepress";

const guide = [
  {
    text: "Getting Started",
    items: [
      { text: "Quick Start", link: "/guide/quick-start" },
      { text: "Understanding Picloom", link: "/guide/concepts" },
    ],
  },
  {
    text: "Configuration & Usage",
    items: [
      { text: "Storage Sources & Groups", link: "/guide/storage" },
      { text: "Upload Profiles & Public Paths", link: "/guide/profiles" },
      { text: "Pipelines", link: "/guide/pipelines" },
      { text: "Image Management", link: "/guide/files" },
      { text: "Users, Guests & Tokens", link: "/guide/access" },
      { text: "Install & Use Plugins", link: "/guide/plugins" },
      { text: "Install & Use Themes", link: "/guide/themes" },
      { text: "External Integrations", link: "/guide/integrations" },
      { text: "Common Recipes", link: "/guide/recipes" },
    ],
  },
];

const operations = [
  {
    text: "Operations",
    items: [
      { text: "Docker Deployment", link: "/operations/deploy" },
      { text: "Domains & Reverse Proxy", link: "/operations/proxy" },
      { text: "Data, Backups & Upgrades", link: "/operations/data" },
      { text: "Capacity & Concurrency", link: "/operations/resources" },
      { text: "Troubleshooting", link: "/operations/troubleshooting" },
    ],
  },
];

const development = [
  { text: "Developer Guide", link: "/development/" },
  {
    text: "Plugin Development",
    items: [
      { text: "Quick Start", link: "/development/plugin-tooling" },
      { text: "Path Plugins", link: "/development/plugin-path" },
      { text: "Storage Plugins", link: "/development/plugin-storage" },
      {
        text: "Processor Plugins",
        link: "/development/plugin-api",
        collapsed: false,
        items: [
          {
            text: "Upload Processing",
            link: "/development/processors/upload",
          },
          {
            text: "Access Processing",
            link: "/development/processors/access",
          },
          {
            text: "Post-Save Processing",
            link: "/development/processors/post-save",
          },
        ],
      },
      {
        text: "Config, Secrets & Host Services",
        link: "/development/plugin-config",
      },
      {
        text: "Errors, Testing & Packaging",
        link: "/development/plugin-errors",
      },
    ],
  },
  {
    text: "Theme Development",
    items: [
      { text: "Quick Start", link: "/development/theme-tooling" },
      { text: "Theme Development Guide", link: "/development/themes" },
    ],
  },
  {
    text: "Reference",
    items: [
      { text: "Config Schema & Localization", link: "/development/schema" },
      { text: "Publishing to Marketplace", link: "/development/marketplace" },
    ],
  },
  {
    text: "Core Development",
    items: [
      { text: "Local Development", link: "/development/contributing" },
      {
        text: "Extension Tooling Maintenance",
        link: "/development/tooling-maintenance",
      },
      {
        text: "Architecture & Codebase",
        link: "/development/architecture",
      },
      {
        text: "File, Replica & Task State Machines",
        link: "/development/states",
      },
      {
        text: "Data Access & Initialization",
        link: "/development/persistence",
      },
      { text: "Documentation Maintenance", link: "/development/docs" },
    ],
  },
];

const reference = [
  {
    text: "Reference",
    items: [
      {
        text: "Settings & Environment Variables",
        link: "/reference/settings",
      },
      { text: "MCP tools", link: "/reference/mcp-tools" },
      { text: "HTTP API", link: "/reference/http-api" },
      { text: "API operations", link: "/reference/api-operations" },
      {
        text: "Official Plugins",
        link: "/reference/plugins",
        collapsed: true,
        items: [
          { text: "Date Path", link: "/reference/plugins/date-path" },
          { text: "Random Path", link: "/reference/plugins/random-path" },
          { text: "Template Path", link: "/reference/plugins/template-path" },
          { text: "Local Storage", link: "/reference/plugins/local" },
          { text: "S3-Compatible Storage", link: "/reference/plugins/s3" },
          { text: "WebDAV Storage", link: "/reference/plugins/webdav" },
          { text: "FTP Storage", link: "/reference/plugins/ftp" },
          {
            text: "OpenList Storage",
            link: "https://github.com/llleixx/picloom-extensions/blob/main/plugins/openlist/README.md",
          },
          {
            text: "NodeImage Storage",
            link: "https://github.com/llleixx/picloom-extensions/blob/main/plugins/nodeimage/README.md",
          },
          {
            text: "Telegram Storage",
            link: "https://github.com/llleixx/picloom-extensions/blob/main/plugins/telegram-storage/README.md",
          },
          { text: "Image Processing", link: "/reference/plugins/sharp" },
          { text: "Watermark", link: "/reference/plugins/watermark" },
          {
            text: "Tencent Cloud Moderation",
            link: "https://github.com/llleixx/picloom-extensions/blob/main/plugins/tencent-moderation/README.md",
          },
          {
            text: "Local NSFW Moderation",
            link: "https://github.com/llleixx/picloom-extensions/blob/main/plugins/nsfw-moderation/README.md",
          },
          {
            text: "Local NSFW Moderation Pro",
            link: "https://github.com/llleixx/picloom-extensions/blob/main/plugins/nsfw-moderation-pro/README.md",
          },
          {
            text: "AI Vision Tagger",
            link: "https://github.com/llleixx/picloom-extensions/blob/main/plugins/ai-vision-tagger/README.md",
          },
          {
            text: "Privacy Guard",
            link: "https://github.com/llleixx/picloom-extensions/blob/main/plugins/privacy-guard/README.md",
          },
          {
            text: "Telegram Notification",
            link: "/reference/plugins/telegram-notification",
          },
        ],
      },
      { text: "Glossary", link: "/reference/glossary" },
    ],
  },
];

export const en: LocaleSpecificConfig<DefaultTheme.Config> = {
  themeConfig: {
    nav: [
      {
        text: "Guide",
        link: "/guide/quick-start",
        activeMatch: "/guide/",
      },
      {
        text: "Operations",
        link: "/operations/deploy",
        activeMatch: "/operations/",
      },
      {
        text: "Developers",
        link: "/development/",
        activeMatch: "/development/",
      },
      {
        text: "Reference",
        link: "/reference/settings",
        activeMatch: "/reference/",
      },
    ],
    sidebar: {
      "/guide/": guide,
      "/operations/": operations,
      "/development/": development,
      "/reference/": reference,
    },
    outline: { label: "On this page", level: [2, 3] },
    docFooter: { prev: "Previous page", next: "Next page" },
    editLink: {
      pattern: "https://github.com/llleixx/picloom/edit/main/docs/:path",
      text: "Edit this page on GitHub",
    },
    lastUpdated: { text: "Last updated" },
    sidebarMenuLabel: "Menu",
    returnToTopLabel: "Return to top",
    darkModeSwitchLabel: "Appearance",
    langMenuLabel: "Change language",
    skipToContentLabel: "Skip to content",
  },
};
