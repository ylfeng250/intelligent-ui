import { defineConfig } from "vitepress";

export default defineConfig({
  base: "/kinetui/",
  title: "KinetUI",
  description: "流式 Markdown / MDX 生成式 UI 协议与零 eval 沙箱 SDK",
  lastUpdated: true,
  cleanUrls: true,
  head: [
    ["link", { rel: "icon", type: "image/svg+xml", href: "/kinetui/logo.svg" }],
    ["meta", { name: "theme-color", content: "#0d9488" }],
  ],
  themeConfig: {
    i18nRouting: false,
    logo: "/logo.svg",
    siteTitle: "KinetUI",
    search: {
      provider: "local",
    },
    socialLinks: [
      { icon: "github", link: "https://github.com/ylfeng250/kinetui" },
      { icon: "npm", link: "https://www.npmjs.com/package/kinetui" },
    ],
    editLink: {
      pattern: "https://github.com/ylfeng250/kinetui/edit/main/website/:path",
      text: "在 GitHub 上编辑此页",
    },
    footer: {
      message: "基于 MIT 协议开源 · 零运行时依赖 · 兼容 Node 20 LTS+",
      copyright: "Copyright © 2026 KinetUI Contributors",
    },
  },
  locales: {
    root: {
      label: "简体中文",
      lang: "zh-CN",
      themeConfig: {
        nav: [
          { text: "指南", link: "/guide/getting-started", activeMatch: "/guide/" },
          { text: "语法与组件", link: "/syntax/mdx", activeMatch: "/syntax/" },
          { text: "协议与安全", link: "/protocol/spec", activeMatch: "/protocol/" },
          { text: "API 参考", link: "/api/overview", activeMatch: "/api/" },
          { text: "在线体验", link: "https://kinetui.yelao.workers.dev" },
          {
            text: "v0.6.1",
            items: [
              { text: "npm 包主页", link: "https://www.npmjs.com/package/kinetui" },
              { text: "GitHub Releases", link: "https://github.com/ylfeng250/kinetui/releases" },
              { text: "更新日志 (Changelog)", link: "https://github.com/ylfeng250/kinetui/blob/main/CHANGELOG.md" },
            ],
          },
        ],
        sidebar: {
          "/guide/": [
            {
              text: "入门",
              items: [
                { text: "什么是 KinetUI", link: "/guide/what-is-kinetui" },
                { text: "快速开始", link: "/guide/getting-started" },
                { text: "架构边界与增量编译", link: "/guide/architecture" },
              ],
            },
            {
              text: "核心能力",
              items: [
                { text: "状态、动作闭环与防重复锁定", link: "/guide/state-and-actions" },
                { text: "响应式查询与表单校验", link: "/guide/queries-and-validation" },
                { text: "默认主题与自定义组件", link: "/guide/theming-and-custom-components" },
                { text: "生产部署与 Workers 实践", link: "/guide/deployment" },
              ],
            },
          ],
          "/syntax/": [
            {
              text: "语法与组件目录",
              items: [
                { text: "MDX / DIL 语法规范", link: "/syntax/mdx" },
                { text: "内置组件目录（36 组件）", link: "/syntax/components" },
                { text: "静态校验与 CLI 工具", link: "/syntax/cli-and-validation" },
              ],
            },
          ],
          "/protocol/": [
            {
              text: "协议与安全",
              items: [
                { text: "Protocol v1.1 规范", link: "/protocol/spec" },
                { text: "七层纵深安全模型", link: "/protocol/security" },
              ],
            },
          ],
          "/api/": [
            {
              text: "SDK API 参考",
              items: [
                { text: "导出模块总览", link: "/api/overview" },
                { text: "服务端与编译器（server / prompt / validate）", link: "/api/server" },
                { text: "客户端与渲染器（client）", link: "/api/client" },
                { text: "组件与 Schema（catalog）", link: "/api/catalog-and-schema" },
              ],
            },
          ],
        },
        outline: {
          label: "本页目录",
          level: [2, 3],
        },
        docFooter: {
          prev: "上一页",
          next: "下一页",
        },
        lastUpdated: {
          text: "最后更新于",
        },
        returnToTopLabel: "返回顶部",
        sidebarMenuLabel: "菜单",
        darkModeSwitchLabel: "主题",
      },
    },
    en: {
      label: "English",
      lang: "en-US",
      title: "KinetUI",
      description: "Streaming Markdown / MDX Generative UI Protocol & Zero-eval Sandbox SDK",
      themeConfig: {
        nav: [
          { text: "Guide", link: "/en/guide/getting-started", activeMatch: "/en/guide/" },
          { text: "Syntax & Catalog", link: "/en/syntax/reference", activeMatch: "/en/syntax/" },
          { text: "Protocol & Security", link: "/en/protocol/spec", activeMatch: "/en/protocol/" },
          { text: "API", link: "/en/api/reference", activeMatch: "/en/api/" },
          { text: "Live Playground", link: "https://kinetui.yelao.workers.dev" },
          {
            text: "v0.6.1",
            items: [
              { text: "npm Package", link: "https://www.npmjs.com/package/kinetui" },
              { text: "Releases", link: "https://github.com/ylfeng250/kinetui/releases" },
              { text: "Changelog", link: "https://github.com/ylfeng250/kinetui/blob/main/CHANGELOG.md" },
            ],
          },
        ],
        sidebar: {
          "/en/": [
            {
              text: "Guide",
              items: [
                { text: "Getting Started", link: "/en/guide/getting-started" },
                { text: "Architecture & Incremental Streaming", link: "/en/guide/architecture" },
                { text: "State, Locking & Reactive Queries", link: "/en/guide/state-and-locking" },
                { text: "Theming & Custom Components", link: "/en/guide/custom-components" },
              ],
            },
            {
              text: "Reference",
              items: [
                { text: "MDX / DIL Syntax & Catalog", link: "/en/syntax/reference" },
                { text: "Protocol v1.1 & Security Model", link: "/en/protocol/spec" },
                { text: "Complete SDK API Reference", link: "/en/api/reference" },
              ],
            },
          ],
        },
        editLink: {
          pattern: "https://github.com/ylfeng250/kinetui/edit/main/website/:path",
          text: "Edit this page on GitHub",
        },
        footer: {
          message: "Released under the MIT License · Zero Runtime Dependencies · Node 20 LTS+",
          copyright: "Copyright © 2026 KinetUI Contributors",
        },
      },
    },
  },
});
