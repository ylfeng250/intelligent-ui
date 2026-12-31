---
layout: home

hero:
  name: "KinetUI"
  text: "流式 Markdown / MDX 生成式 UI 协议与零 eval 沙箱 SDK"
  tagline: 原位替代 <ReactMarkdown />，让任意大模型在对话流中实时长出可交互、可校验、可锁定、零延迟本地响应的原生界面。零运行时依赖，兼容 Node 20 LTS 与 Cloudflare Workers。
  image:
    src: /logo.svg
    alt: KinetUI
  actions:
    - theme: brand
      text: 快速开始 →
      link: /guide/getting-started
    - theme: alt
      text: 在线真模型体验（免 Key）
      link: https://kinetui.yelao.workers.dev
    - theme: alt
      text: Protocol v1.1 规范
      link: /protocol/spec
    - theme: alt
      text: GitHub
      link: https://github.com/ylfeng250/kinetui

features:
  - icon: ⚡
    title: 前缀提交 O(N) 增量流式编译
    details: 顶层已闭合块永久提交复用，不再随流变长 O(N²) 重解析，31 KB 长流实测提速 38.2 倍；起始标签写完即隐式闭合，边流边交互零白屏。
  - icon: 🛡️
    title: 七层纵深零 eval 沙箱
    details: 纯 TypeScript AST 解释器执行，彻底告别 eval / new Function，无需放开 CSP unsafe-eval；内置步数、字符串、数组、递归与 ReDoS 抗 DoS 配额。
  - icon: 🔒
    title: 声明式防重复提交与只读锁定
    details: 内置 <button once>、<form lockOnSubmit>（原生 fieldset 真禁用）、GenUI.validate 表单校验、持久化幂等键与 Surface 级 readOnly，刷新页面仍保持锁定。
  - icon: 🔄
    title: 本地状态 + 响应式 useQuery
    details: useState 滑块、切 SKU、开关全部在客户端 Worker 本地完成（0 次模型调用）；useQuery 随筛选/分页条件自动拉数并防竞态乱序。
  - icon: 🧩
    title: A2UI 严格超集 + Standard Schema v1
    details: 覆盖 Google A2UI 全部 18 原语 + 18 项扩展组件；支持结构化 PropSchema 与零依赖 Zod / Valibot / ArkType 适配器，单一事实来源同步编译 Prompt。
  - icon: 🎨
    title: 零依赖默认主题 & 逃生舱
    details: 一行引入 kinetui/styles.css 即得浅色/深色主题与无障碍控件；支持自定义组件完整生命周期及隔离 <AppBlock> iframe 逃生舱。
---

## 三步嵌入你现有的 AI 对话应用

::: code-group

```bash [1. 安装]
npm install kinetui
```

```ts [2. 服务端流式编译]
import {
  CATALOG,
  buildSystemPrompt,
  buildModelMessages,
  createStreamCompiler,
} from "kinetui/server";

const systemPrompt = buildSystemPrompt({ catalog: CATALOG, format: "mdx", dataBindings: { product } });
const messages = buildModelMessages(
  [{ role: "system", content: systemPrompt }, ...history, { role: "user", content: userInput }],
  genuiStateSnapshots,
);

const compiler = createStreamCompiler({ format: "mdx", wireMode: "compile", catalog: CATALOG });
compiler.setBinding("product", product);

for await (const delta of llmTextStream) {
  const patch = compiler.push(delta);
  if (patch) sendSse({ type: "ui_patch", patch });
}
for (const tail of await compiler.finish()) {
  sendSse({ type: "ui_patch", patch: tail });
}
```

```ts [3. 客户端挂载渲染]
import "kinetui/styles.css";
import { createIntelligentUISurface, createLocalStorageStateAdapter } from "kinetui/client";

const surface = createIntelligentUISurface({
  container: document.querySelector("#assistant-card")!,
  messageId: "msg_001",
  stateAdapter: createLocalStorageStateAdapter("kinetui:"),
  onAction(action) {
    if (action.name === "copy") navigator.clipboard.writeText(action.payload);
  },
});

await surface.hydrate();
surface.pushEvent(uiPatch);
```

:::

## 实际渲染效果

<div class="showcase-grid">
  <div class="showcase-card">
    <img src="/images/desktop-preview.png" alt="KinetUI 浅色默认主题演示站" />
    <div class="showcase-caption">默认浅色主题：旗舰耳机 SKU 商品卡、实时状态快照与 MDX 检查器</div>
  </div>
  <div class="showcase-card">
    <img src="/images/mobile-preview.png" alt="KinetUI 深色移动端自适应视图" />
    <div class="showcase-caption">深色主题与移动端响应式布局：自定义业务组件与原生控件无缝融合</div>
  </div>
  <div class="showcase-card wide">
    <img src="/images/workers-playground.png" alt="Cloudflare Workers 在线真模型工作台" />
    <div class="showcase-caption">Cloudflare Workers 真模型工作台（免 Key 直连 Qwen 免费体验，支持随时切 DeepSeek / OpenAI / OpenRouter BYOK）</div>
  </div>
</div>

## 实测基准（12 题真模型评测）

| 指标 | 实测结果 |
| --- | --- |
| **严格 `pass@1`**（目录校验 + 编译 + 渲染 + 交互） | **100%（12 / 12）** |
| **白屏率** | **0%（0 / 12）** |
| **平均输出 Token** | **663 tokens** |
| **增量编译加速比（31 KB 长流）** | **38.2x**（25.1 ms vs 956.9 ms） |
| **运行时依赖** | **0**（纯 ESM + `.d.ts`，兼容 Node 20 / 22 / 24 & Workers） |
