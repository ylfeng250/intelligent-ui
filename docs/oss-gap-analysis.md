# Intelligent UI SDK 与主流开源 Generative UI 方案差距分析

> **基线分支**：已同步远端最新 `origin/main`（commit `420d8f9`，已合入 PR #1 `feat/protocol-v1-security-hardening`）  
> **探究分支**：`research/sdk-gap-analysis`（基于 `origin/main` `420d8f9`）  
> **对标方案**：Google **A2UI**（`a2ui-project/a2ui`）、Vercel Labs **`json-render`**（`vercel-labs/json-render`）、Thesys **OpenUI**（`thesysdev/openui`），以及生态协议层 **AG-UI / CopilotKit / MCP Apps**。

---

## 一、先给结论：最新主干（`420d8f9`）已经补齐了什么？

在合入 PR #1 后，本 SDK 的**内核安全、协议完备性与 Markdown 兼容性**已经跨过了「玩具/原型」门槛，达到了与主流开源方案同台竞技的水准：

- **7 层零 `eval` 沙箱体系（[SECURITY.md](../SECURITY.md)、[safe-expr.ts](../src/runtime/safe-expr.ts)）**：纯 TypeScript AST 解释器彻底移除 `eval`/`new Function`（兼容严格 CSP 与 Cloudflare Workers）、25,000 步同步预算 Watchdog、`SAFE_CALLABLES` 白名单、原型链不可配置锁定、单 Worker 多 Surface 复用池（`WorkerMultiplexer`）、`strict-bindings` 媒体 URL 防外泄策略、密码/敏感字段自动脱敏、`<genui_state_snapshots>` 仅含 dirty 键且 XML 转义、`/iui-sandbox.html` 外置 AppBlock 隔离。**在安全工程纵深上，已不输甚至部分强于 OpenUI 与 `json-render`。**
- **协议 v1.0 与流式可靠性（[server.ts](../src/sdk/server.ts)、[client.ts](../src/sdk/client.ts)）**：`protocolVersion` / `catalogFingerprint`、`seq` 幂等与 `getEventsSince(lastSeq)` 断线重放、`toArchive`/`loadArchive` 版本化归档、流结束后仍可 `pushDataUpdate`/`updateBindings`、`asyncTimeoutMs` 超时兜底、不完整帧零膨胀传输、客户端能力协商（`detectClientCapabilities` + `capabilities`）。
- **动作闭环与基础无障碍（[runtime.ts](../src/runtime/runtime.ts)、[renderer.ts](../src/renderer/renderer.ts)）**：Proxy 动态自定义 `GenUI.*` 动作 + 用户手势门控 + `ActionEnvelope`/`ActionResultPayload` + `GenUI.isPending`/`status`/`result`/`error` + `confirm` 二次确认；Keyed Diff；完整 Markdown（代码块、引用、链接、GFM 表格、嵌套列表、行内样式）；`<modal>` 焦点捕获与 Esc、`<tabs>` 键盘导航、`<form>` 与基础控件校验属性及 `aria-invalid`/`aria-describedby`。

因此，当前真正拉不开身位、甚至明显落后的差距，已不再是「内核安不安全」，而是集中在 **渲染宿主融合、工程分发、Schema/类型生态、声明式数据查询、多端与多语言生态** 这六个方向。

---

## 二、全景对比矩阵（基于最新 `origin/main` `420d8f9`）

| 维度 | **Intelligent UI (`origin/main`)** | **Google A2UI** | **Vercel `json-render`** | **Thesys OpenUI** |
| --- | --- | --- | --- | --- |
| **输出格式** | 流式 MDX + `useState`（或 DIL） | JSONL 扁平邻接表（`surfaceUpdate` / `dataModelUpdate`） | JSONL + RFC 6902 JSON Patch 扁平 Spec | 紧凑行式 DSL（`openui-lang`） |
| **安全执行模型** | 零 `eval` AST 解释器 + 7 层纵深防御（强） | 纯声明式数据，零代码执行 | 纯声明式 Spec + 表达式白名单，零代码执行 | 闭集 AST 表达式求值器（`lang-core`），零 `eval` |
| **本地交互与状态** | `useState` + 派生表达式（表达力最强，LLM 先验最好） | Data Model + RFC 6901 JSON Pointer 双向绑定 | `$state` / `visible` / `repeat` 声明式状态 | `$var` 响应式变量 + `@Func` / `@Action` |
| **动作与数据查询** | 服务端 `setBinding` + `pushDataUpdate` + 用户手势闭环 `GenUI.*`（含 `isPending`/`status`/`result`/`error`）；**缺响应式只读 `Query`** | `userAction` 回传绑定上下文由 Agent 处理 | `ActionProvider` 路由到宿主定义动作 | 原生支持 UI 侧 **`Query`（依赖自动重拉）+ `Mutation`**，直连工具/MCP，0 轮 LLM |
| **表单校验** | 控件级原生属性（`required`/`pattern`/`minLength`）+ 手动传 `error`；**缺集中式声明校验与自动阻断动作** | 原生 `@checks` / `CheckRule` + `VALIDATION_FAILED` 重试闭环 | Catalog Zod Schema + 校验器 | 原生内联字段规则对象（`{ required, email, minLength, pattern }`）并自动阻断提交 |
| **Schema 与类型安全** | 自定义 5 种 `PropKind`（复杂字段全 `"any"`，无必填校验，无 TS 推导） | 版本化 JSON Schema + `supportedCatalogIds` 协商 | **Zod** 单一事实源，端到端 TS 推导 | **Zod** 单一事实源，自动生成提示词与校验 |
| **前端框架渲染** | 命令式 DOM 渲染器（`NativeRenderer`）+ 独立 CSS；React 自定义组件仍需**每节点 `createRoot`** | 官方 React / Lit / Angular / Flutter / SwiftUI / Compose 渲染器 | 原生 React / Vue / Svelte / Solid / RN + **`@json-render/shadcn`（36 组件）** + PDF/Email/Remotion/R3F | 原生 React / Vue / Svelte / Angular / Swift / Kotlin + **`@openuidev/channels`**（Slack/Teams/Discord/Telegram/WhatsApp） |
| **后端多语言 SDK** | 仅 TypeScript（且强制 `Node >= 22.18`） | TS + **Python** + A2A / AG-UI 集成 | TS + Vercel AI SDK 深度整合 | Node + **Python** + LangChain/LangGraph + A2UI 适配 |
| **打包与分发** | `package.json` 直接导出 `.ts` 源码，无 `dist/` 与 `.d.ts` | 标准构建产物 + 协议规范包 | Monorepo 编译产物（`@json-render/*`） | Monorepo 编译产物（`@openuidev/*`）+ CLI 脚手架 |
| **自然语言与 UI 混排** | **极强**（单流完整 Markdown + JSX 无缝混排） | 弱（Surface 与文本分离） | 中（偏结构化卡片/面板） | 中（需 DSL 包装文本） |
| **逃生舱** | **内置 `<AppBlock>` 独立沙箱 iframe** | 依赖自定义组件注册 | 依赖自定义组件注册 | 依赖自定义组件注册 |

---

## 三、最新主干上的核心差距拆解（按优先级排序）

### 1. [P0] 框架原生渲染与设计系统生态（当前最大的产品采用鸿沟）

查看 [renderer.ts](../src/renderer/renderer.ts)（1,600+ 行命令式 `document.createElement`）与 [custom-component.tsx](../examples/custom-component.tsx)：
- **脱离宿主框架组件树**：SDK 自己维护整套 DOM 与 `.dil-*` 样式。React / Next.js / Vue / Svelte 团队接入自定义组件时，仍需像 [custom-component.tsx:66-85](../examples/custom-component.tsx) 那样**为每个节点单独 `createRoot(ctx.el)`**：
  - 每个自定义组件成为孤立 React Island，**无法共享宿主 React Context**（ThemeProvider、Router、Auth、i18n、React Query、Toast/Dialog Portal、Tailwind 暗黑上下文）；
  - 无法直接把团队现有的 **shadcn/ui、Ant Design、MUI、Element Plus** 作为整棵生成树的原生渲染组件库；
  - **不支持 SSR / React Server Components**（完全依赖客户端 Worker + 命令式 DOM）。
- **对比开源方案**：
  - `json-render` 直接在宿主 React/Vue/Svelte/Solid/React Native 树内原生渲染，并提供 `@json-render/shadcn`（36 个现成 Radix+Tailwind 组件）以及 PDF / Email / Remotion / React Three Fiber 渲染目标；
  - OpenUI 提供 `react-lang` / `vue-lang` / `svelte-lang` / `angular-lang` / `swift-lang` / `kotlin-lang` 及 `@openuidev/channels`（Slack/Teams/Discord/Telegram/WhatsApp）；
  - A2UI 官方维护 React / Lit / Angular / Flutter / SwiftUI / Jetpack Compose 渲染器。
- **架构切入点**：本 SDK 已经把沙箱输出收敛成 5 种 `UIOp`（`CREATE/SET/PLACE/REMOVE/TEXT`）。完全可以在不改编译器和沙箱的前提下，新增 `@intelligent-ui/react`（维护内存 Host Tree + `useSyncExternalStore`，直接渲染真实 React 元素进宿主 React Tree），彻底消灭 `createRoot` 孤岛并原生接入 shadcn/ui。

---

### 2. [P0] 打包分发、Node/Bundler 兼容性与零配置接入（当前最大的工程 DX 门槛）

查看 [package.json](../package.json) 与 [host.ts:81](../src/runtime/host.ts)：
- `package.json` 的 `exports` 仍直接指向 `./src/sdk/*.ts`，**没有编译产物（ESM/CJS `.js` + `.d.ts`）**；
- `engines.node` 强锁 `>=22.18.0`（依赖 Node 原生 TS type stripping），大量 Node 20 LTS 生产项目无法直接安装运行；
- [host.ts:81](../src/runtime/host.ts) 硬编码 `new Worker(new URL("./worker.ts", import.meta.url), { type: "module" })`，在不同打包器（Webpack 5、Turbopack、标准 Next.js 未配 `transpilePackages`、纯 ESM 浏览器）下兼容性脆弱；
- AppBlock 隔离沙箱要求宿主手动复制/托管 `public/iui-sandbox.html` 并配置独立 HTTP CSP header，缺少一键插件或内置零配置方案。

---

### 3. [P1] Schema 表达力、端到端类型安全与集中式表单校验

查看 [types.ts:16-36](../src/shared/types.ts) 与 [catalog.ts](../src/shared/catalog.ts)：
- **弱 Schema 与无类型推导**：
  - `PropKind` 仍只有 `"string" | "number" | "boolean" | "function" | "any"` 五种原子类型；
  - `table.columns`、`table.rows`、`tabs.items`、`choices.options`、`select.options`、`chart.labels`、`chart.values` 等全部退化为 `kind: "any"`；
  - `PropSchema.optional` 仍未在 `compile.ts` / `validate.ts` 中做必填属性校验，也没有嵌套对象/数组/联合类型校验，更无法从 Catalog 定义推导出组件 Props 和自定义 Action Payload 的 TS 类型。
  - **对比**：`json-render` 与 OpenUI 以 **Zod（或 Standard Schema）** 为单一事实源，一份定义自动产出 TS 类型、运行时深度校验、JSON Schema 与 System Prompt 文档。
- **表单校验仍偏底层**：
  - PR #1 已给 `<input>`/`<select>`/`<choices>`/`<datetime>` 补齐了 `required`/`pattern`/`minLength`/`error`/`helperText` 与 `aria-invalid`，但**缺少集中式声明校验与提交拦截**（例如 OpenUI 的字段级规则对象自动管理校验错误并阻断 `@Run` 提交，或 A2UI 的 `@checks` + `VALIDATION_FAILED` 闭环）。在 MDX 里若 LLM 使用普通 `<button onClick={() => GenUI.submit(...)}>` 而非原生 `<form onSubmit>`，仍需手写大量校验样板代码。

---

### 4. [P1] UI 侧声明式响应式查询（`Query`）原语

- PR #1 已通过 `GenUI.<action>` + `GenUI.isPending/status/result/error` + `userGesture` 门控做好了**用户点击触发的写入/Mutation 闭环**；
- 但对比 OpenUI 的 **`Query("list_tickets", { status: $tab, sort: $sort }, fallback)`**，本 SDK 仍缺少**声明式只读数据拉取原语**：
  - 当用户在生成出的面板里切换筛选器、排序、分页或时间区间时，无法自动触发宿主 API / MCP 只读工具重拉数据，并自动处理依赖级联、并发竞态取消、缓存与骨架/fallback 展示（0 轮 LLM 调用）；
  - 因为 `GenUI.*` 受 `userGesture` 门控保护，这类场景目前只能让宿主在 `onAction` 里手工拼接调用再回推 `surface.updateBindings(...)`。

---

### 5. [P1] 内置视觉组件丰富度、Prompt 国际化与生态薄适配器

1. **内置可视化与图标偏基础**：
   - `<chart>` 仍仅支持 CSS 横向条形图（`type: ["bar"]`），缺少折线图、面积图、饼图、多系列对比与交互 Tooltip；
   - `<icon>`（[renderer.ts:1616](../src/renderer/renderer.ts)）仍使用跨系统外观不一致的 Unicode Emoji（`🛒`、`🚚`、`📦`），缺少统一风格的轻量 SVG 图标集。
2. **System Prompt 硬编码中文**：
   - [prompt.ts](../src/sdk/prompt.ts) 虽然支持通过 `capabilities.locale` 给模型附加一行语言提示，但整套协议规范、组件说明、校验反馈与 Few-shot 示例全部硬编码为中文，缺少 `locale: "en" | "zh"`（或模板化英文默认 Prompt），影响海外采用及英文主导模型的指令遵循率。
3. **缺少主流生态薄适配包**：
   - 保持核心不绑架 Agent 协议（[architecture.md](../docs/architecture.md)）是非常好的边界克制，但真实接入时开发者仍希望有开箱即用的可选薄适配包：
     - `@intelligent-ui/react`（`<IntelligentUI />` 原生渲染 + Hook）
     - `@intelligent-ui/ai-sdk`（一键接入 Vercel AI SDK `streamText` / `useChat`）
     - `@intelligent-ui/a2ui`（A2UI Catalog/消息互通适配）与 AG-UI / MCP Apps 接入示例

---

### 6. [P2] 多语言后端、跨端落地与跨方案公开 Benchmark

1. **缺少 Python 服务端 SDK**：大量生产 Agent 栈基于 Python（FastAPI、LangGraph、Google ADK、PydanticAI）。A2UI 与 OpenUI 均有 Python 支持，而本 SDK 目前仅限 Node TS。
2. **跨端原生渲染尚未真正落地**：文档说明 iOS/Android 可消费 5 种 `UIOp`，但尚未提供 SwiftUI / Jetpack Compose / Flutter / React Native 渲染包，也尚未验证移动端如何托管 `safe-expr` 本地交互运行时（JSI/QuickJS 或跨语言移植）。
3. **流式增量编译与同题评测说服力**：
   - `createStreamCompiler` 每次 `push` 仍从头重解析和重编译完整 `fullSource`（整条流 `O(N^2)`），长回复下不如 OpenUI 行式增量解析和 `json-render` JSONL Patch 高效；
   - 当前评测（[eval-benchmark.ts](../scripts/eval-benchmark.ts)）仅跑在单模型（`deepseek-flash`）12 条用例上，缺少跨模型矩阵（GPT / Claude / Gemini / DeepSeek / Qwen）以及与 A2UI / `json-render` / OpenUI Lang 的**同题头对头对比**（Token 消耗、TTFI 首次可交互时间、pass@1、错误率）。

---

## 四、不可丢掉的核心护城河

相比 A2UI / `json-render` / OpenUI，本 SDK 在以下几点已经具备明显差异化优势，后续演进应强化而非妥协：

1. **单流完整 Markdown + 交互 JSX + `useState` 混排**：最贴近 ChatGPT 原生对话体验，LLM 预训练先验极强。
2. **7 层零 `eval` 沙箱 + 媒体防外泄（`strict-bindings`）+ 敏感态脱敏**：在兼顾本地图灵轻交互的同时，安全纵深已处于开源第一梯队。
3. **`setBinding` 权威真值 + Prompt Cache 保护（`buildModelMessages` + `<genui_binding_facts>` + dirty-only `<genui_state_snapshots>`）**：多轮追问不丢工具事实、不破坏前序缓存前缀。
4. **流式 `<AsyncImage>` 并发搜图回填 + `<AppBlock>` 沙箱逃生舱**：解决配图幻觉与复杂交互可视化（Canvas/SVG/Web Audio）两类刚需。
5. **零运行时依赖与清晰的宿主协议边界**：不强行绑架宿主的 thinking / tool call / transport 协议。

---

## 五、基于最新主干的推荐演进路线

### 第一优先级（P0 — 打通主流前端团队接入）
1. **标准构建与打包管线**：引入 `tsup`/`unbuild` 输出 ESM/CJS + `.d.ts` + 可内联/可配置的 Worker 产物，兼容 Node 20 LTS、Next.js、Webpack、Vite、Cloudflare Workers。
2. **官方 React 原生渲染器（`@intelligent-ui/react`）+ shadcn/ui 适配器**：基于现有 5 种 `UIOp` 直接渲染进宿主 React Tree，支持 Context 继承、自定义 React 组件零 `createRoot` 接入，以及一键换肤 shadcn/ui。

### 第二优先级（P1 — 拉平与 OpenUI / `json-render` 的产品力）
3. **Standard Schema / Zod 可选适配**：让 `defineComponent` / `defineCatalog` 支持深层结构校验、必填检查与端到端 TS 类型推导（保持核心 0 强依赖）。
4. **UI 侧声明式只读 `useQuery` 原语 & 表单校验闭环**：补足列表筛选/分页/联查的 0-LLM 闭环能力与统一表单校验提交拦截。
5. **Prompt 国际化（`locale: "en" | "zh"`）+ SVG 图标 + 常用图表（bar/line/pie）+ Vercel AI SDK 薄适配**。

### 第三优先级（P2 — 扩大开源影响力）
6. **跨模型 × 跨方案公开同题 Benchmark**（Intelligent UI vs A2UI vs `json-render` vs OpenUI Lang）。
7. **Python 服务端 SDK（Compiler + Prompt + Validator）** 与 React Native / Flutter 渲染验证。
