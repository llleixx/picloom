import { withMermaid } from "vitepress-plugin-mermaid";
import { en } from "./en";
import { zh } from "./zh";

const base = (process.env.DOCS_BASE || "/").replace(/\/?$/, "/");

export default withMermaid({
  title: "Picloom",
  description:
    "Self-hosted image hosting service with multi-storage, watermarks, image processing, and plugin extensions.",
  base,
  head: [
    [
      "link",
      { rel: "icon", type: "image/svg+xml", href: `${base}picloom.svg` },
    ],
  ],
  lastUpdated: true,
  // Local development notes are not public documentation.
  srcExclude: ["dev/**"],
  rewrites: {
    "en/:rest*": ":rest*",
  },
  locales: {
    root: { label: "English", lang: "en-US", ...en },
    zh: { label: "简体中文", lang: "zh-CN", link: "/zh/", ...zh },
  },
  themeConfig: {
    logo: "/picloom.svg",
    socialLinks: [
      { icon: "github", link: "https://github.com/llleixx/picloom" },
    ],
    search: {
      provider: "local",
      options: {
        locales: {
          zh: {
            translations: {
              button: { buttonText: "搜索文档", buttonAriaLabel: "搜索文档" },
              modal: {
                displayDetails: "显示详情",
                resetButtonTitle: "清除搜索",
                backButtonTitle: "返回",
                noResultsText: "未找到相关内容",
                footer: {
                  selectText: "选择",
                  navigateText: "切换",
                  closeText: "关闭",
                },
              },
            },
          },
        },
      },
    },
  },
});
