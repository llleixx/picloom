---
layout: home
hero:
  name: Picloom
  text: 以插件编织你的自托管图床
  tagline: 自由组合存储、路径与图片处理插件，以主题定制主页与登录页面，让每一套上传配置契合你的使用方式。
  image:
    src: /picloom.svg
    alt: Picloom
  actions:
    - theme: brand
      text: 快速开始
      link: /guide/quick-start
    - theme: alt
      text: 理解 Picloom
      link: /guide/concepts
features:
  - title: 存储与分享
    details: 连接本地目录、S3 等存储，配置副本，统一管理公开链接。
    link: /guide/storage
    linkText: 配置存储
  - title: 图片处理
    details: 上传时缩放、加水印，访问时生成不同尺寸，保存后在后台处理、审核与通知。
    link: /guide/pipelines
    linkText: 配置处理链
  - title: 插件扩展
    details: 安装外部插件，或开发自定义插件扩展路径、存储与处理能力。
    link: /development/plugin-tooling
    linkText: 开发插件
---

## 文档入口

| 任务 | 入口 |
| --- | --- |
| 配置多副本、缩略图、水印或自动审核 | [常见场景](./guide/recipes.md) |
| 安装外部插件或定制首页与登录页主题 | [安装与使用插件](./guide/plugins.md) · [安装与使用主题](./guide/themes.md) |
| 接入截图工具或脚本上传 | [外部集成](./guide/integrations.md) · [HTTP API](./reference/http-api.md) |
| 部署服务、配置域名反代与数据备份 | [Docker 部署](./operations/deploy.md) · [域名与反向代理](./operations/proxy.md) · [数据、备份与升级](./operations/data.md) |
| 查阅运行设置或参与核心开发 | [设置与环境变量](./reference/settings.md) · [本地开发](./development/contributing.md) |
