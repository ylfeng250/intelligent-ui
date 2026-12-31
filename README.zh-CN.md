<div align="center">

# KinetUI

**流式 Markdown / MDX 生成式 UI 协议与零 `eval` 沙箱 SDK** *（受 ChatGPT Intelligent UI 启发）*

A2UI 严格超集组件目录（18/18 原语 + 18 项扩展）· Standard Schema v1（Zod/Valibot/ArkType）· 前缀提交 `O(N)` 增量流式编译 · 响应式只读 `useQuery` · 一次性 `<button once>` / `<form lockOnSubmit>` · 零 `eval` 抗 DoS 沙箱 · Node 20+ · 零运行时依赖

<p>
  <a href="https://www.npmjs.com/package/kinetui"><img src="https://img.shields.io/npm/v/kinetui?color=cb3837" alt="npm version" /></a>
  <a href="https://github.com/ylfeng250/kinetui/actions/workflows/ci.yml"><img src="https://github.com/ylfeng250/kinetui/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://github.com/ylfeng250/kinetui/releases"><img src="https://img.shields.io/github/v/release/ylfeng250/kinetui?color=0f766e" alt="Release" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="MIT License" /></a>
  <img src="https://img.shields.io/badge/node-%3E%3D20-brightgreen.svg" alt="Node.js >= 20 LTS" />
  <img src="https://img.shields.io/badge/dependencies-0-teal.svg" alt="Zero Runtime Dependencies" />
</p>

<p>
  <a href="./README.md">English</a> · <strong>简体中文</strong> ·
  <a href="https://ylfeng250.github.io/kinetui/">官方文档站</a> ·
  <a href="https://kinetui.yelao.workers.dev">真模型在线体验</a> ·
  <a href="./docs/protocol-v1.md">Protocol v1.1 规范</a> ·
  <a href="./docs/syntax.zh-CN.md">语法规范</a> ·
  <a href="./docs/custom-components.zh-CN.md">默认主题与自定义组件</a> ·
  <a href="./docs/architecture.md">架构边界</a> ·
  <a href="./CHANGELOG.md">更新日志</a>
</p>

</div>

---

## 官方文档与在线体验

- **官方文档站点**：**[https://ylfeng250.github.io/kinetui/](https://ylfeng250.github.io/kinetui/)**（[English](https://ylfeng250.github.io/kinetui/en/)）— 完整的中英文 VitePress 文档，覆盖快速开始、架构边界、状态与防重复锁定、响应式 `useQuery`、自定义组件、Protocol v1.1 规范、七层安全模型与完整 SDK API 参考。
- **Cloudflare Workers 真模型工作台（免 Key 免费体验 + BYOK）**：**[https://kinetui.yelao.workers.dev](https://kinetui.yelao.workers.dev)** — 内置 Cloudflare Workers AI 免费 Qwen 模型（无需填写密钥即可体验，支持开关思考过程），也支持随时切换 DeepSeek / OpenAI / OpenRouter / 硅基流动 / Groq 或任意 OpenAI-Like 接口（密钥仅存浏览器 `localStorage`）。完整源码见 [`examples/next-cloudflare-playground/`](./examples/next-cloudflare-playground/)。

<table>
  <tr>
    <td width="72%" align="center">
      <img src="./docs/images/desktop-preview.png" alt="KinetUI 浅色默认主题演示站" />
      <br /><sub>全新默认浅色主题 — 旗舰耳机 SKU 商品卡与实时 MDX 检查器</sub>
    </td>
    <td width="28%" align="center">
      <img src="./docs/images/mobile-preview.png" alt="KinetUI 深色移动端自适应视图" />
      <br /><sub>深色模式 · 移动端自定义组件</sub>
    </td>
  </tr>
  <tr>
    <td colspan="2" align="center">
      <img src="./docs/images/workers-playground.png" alt="Cloudflare Workers 真模型在线工作台" />
      <br /><sub>Next.js + Cloudflare Workers 真模型工作台（免 Key 直连 Workers AI Qwen 免费体验 + 支持 DeepSeek / OpenAI 等 BYOK）</sub>
    </td>
  </tr>
</table>

---

## 架构总览

```mermaid
flowchart LR
  LLM["大模型文本流<br/>(Markdown + MDX + useState)"] -->|文本增量 delta| SC["kinetui/server<br/>repairPartial + compileDil"]
  Tools["宿主工具返回真值"] -->|setBinding| SC
  SC -->|"编译 JS + 增量 constants<br/>+ fallbackMarkdown"| Wire["宿主传输协议<br/>(SSE / WS / gRPC)"]
  Wire -->|"ui_patch"| Worker["Web Worker 隔离沙箱<br/>原型冻结 + 800ms 看门狗"]
  Worker -->|"5 条最小 UI Ops<br/>CREATE/SET/APPEND/REMOVE/TEXT"| DOM["原地更新 DOM 渲染器<br/>零闪烁补丁"]
  DOM -->|"onStateChange / onAction"| Host["宿主应用<br/>状态旁路持久化 + 下一轮对话"]
```

### 架构边界（重要）

本库定位非常纯粹：**一个「增强版 Markdown / MDX 交互渲染引擎」**（原位替代 `<ReactMarkdown />`），**绝不定义或绑死上游 Agent 协议**。详见 [`docs/architecture.md`](./docs/architecture.md)。

- **SDK 只负责 5 件事**：
  1. `kinetui/catalog`：覆盖 Google A2UI Basic Catalog 全部 18 个 UI 原语 + `grid` / `table` / `chart` / `stat` / `progress` / `badge` / `switch` / `form` / `codeblock` / `blockquote` / `link` / `cite` / `AsyncImage` / `AppBlock`，支持结构化 `PropSchema`（`array`/`object`/`union`/`required`）、零依赖 **Standard Schema v1**（`fromStandardSchema` 兼容 Zod/Valibot/ArkType）、`ActionCatalog` / `QueryCatalog` 与 `extendCatalog` 扩展；
  2. `kinetui/prompt`：`buildSystemPrompt()` 支持中英双语（`locale: "zh" | "en"`），由 Catalog、动作/查询目录与客户端能力协商（`ClientCapabilities`）自动编译提示词；`buildModelMessages()` 保持历史助手消息原文不动（保护 Prompt Cache），仅导出用户修改过的脏状态（自动剔除密码敏感字段与内部锁键、转义 XML 分隔符），并通过 `<genui_binding_facts>` 保留多轮绑定真值；
  3. `kinetui/validate`：`validateMdx()` / `autoFixMdx()` / `formatValidationFeedback()` 基于零 `eval` 的 AST 解析器提供语法、目录、必填项、枚举、Hook、资源配额与安全能力扫描（原生兼容 Cloudflare Workers，内置 `kinetui` CLI）；
  4. `kinetui/server`：`createStreamCompiler()` 内置前缀提交式增量编译器（消除长流 `O(N^2)`，31 KB 长流提速 ~38x），消费纯文本增量 `push(delta)` 与只读绑定 `setBinding` / 流后实时更新 `pushDataUpdate`，输出带 Protocol `v1.1` 版本、单调序号（支持 `getEventsSince` 断线续传）、`onTelemetry` 观测钩子、异步超时保护与 `toArchive()` 标准存档的紧凑增量帧；
  5. `kinetui/client`：`createIntelligentUISurface()` 多路复用共享零 `eval` 抗 DoS Web Worker 沙箱，支持带 `key` 的原地 DOM 协调、响应式只读 `useQuery`（筛选/分页 0 轮模型调用）、声明式 `GenUI.validate`、一次性 `<button once>` / `<form lockOnSubmit>`（原生 `<fieldset disabled>` 真禁用 + 刷新持久化与真幂等）、Surface 级 `readOnly` / `setReadOnly()` 与 `strict-bindings` 媒体 URL 防外传策略。
- **宿主应用 / Agent 框架继续完全掌控**：思考过程（`thinking`）、工具调用卡片（`tool_call` / `tool_result`）、来源引用、鉴权与传输协议。在你的消息 `parts[]` 渲染列表里，思考和工具由宿主自己画，文本块原位放 `<IntelligentUISurface />` 即可；如需让 UI 引用工具返回的真实价格/库存，调用一次 `compiler.setBinding("product", toolResult)` 即可零耦合打通。

*(注：本仓库演示页中的思考过程与工具调用条位于演示宿主层 [`src/app/agent-trace.ts`](./src/app/agent-trace.ts)，仅作为集成范例，不属于 SDK。)*

---

## 与主流生成式 UI 方案对比

| 维度 | **KinetUI (`kinetui`)** | Google A2UI | Vercel `json-render` | Thesys OpenUI |
| --- | --- | --- | --- | --- |
| 描述格式 | **流式 MDX + `useState`**（兼容 DIL） | JSONL 扁平邻接表 | JSON / JSON Patch | 紧凑 DSL（`openui-lang`） |
| 正文与 UI 混排 | **同一流内原生 Markdown + JSX 混排** | 独立 Surface 消息 | 组件树 | DSL 树 |
| 本地响应式状态（0 模型调用） | **原生 `useState` + 派生表达式** | JSON Pointer 数据模型 | 状态绑定 | 有限交互状态 |
| 组件目录覆盖 | **18/18 A2UI 基础目录原语 + 18 扩展组件** | 18 个 Basic Catalog 原语 | 自定义 Zod 目录 | 内置 React 组件库 |
| 静态校验与 CLI | **`validateMdx` / `autoFixMdx` / CLI** | Schema 校验重试 | `validateSpec` / `autoFixSpec` | 解析器校验 |
| 自定义可视化逃生舱 | **`<AppBlock>` 隔离 `srcdoc` iframe** | 自定义组件注册 | 自定义组件注册 | 自定义组件注册 |
| 运行时依赖 | **0 依赖** | 框架适配器 | React + Zod | React + 运行时 |

---

## 实测基准（12 题真模型评测）

使用 [`scripts/eval-benchmark.ts`](./scripts/eval-benchmark.ts) 在 `deepseek-flash`（关闭思考）下运行 12 道覆盖经典表单、仪表盘、电商商品卡、酒店预订、核对清单与纯问答克制的评测集：

| 指标 | 实测结果 |
| --- | --- |
| **严格 `pass@1`**（目录校验 + 编译 + 渲染 + 本地交互） | **100%（12 / 12）** |
| **白屏率** | **0%（0 / 12）** |
| **平均输出 Token** | **663 tokens**（`simple-table`: 450、`contact-form`: 639、`dashboard`: 653） |
| **服务端单次编译耗时** | **0.16 ms / chunk** |
| **24 字符流式切片中间帧报错** | **0**（开启流式未换行 `const`/`let`/`var` 半行保护后） |

本地复现评测（兼容任意 OpenAI 格式接口）：

```bash
DEEPSEEK_API_KEY=sk-xxx npm run eval
```

---

## 快速接入

```bash
npm install kinetui
```

### 一、服务端接入（嵌入你已有的 Agent 流循环）

```ts
import {
  CATALOG,
  extendCatalog,
  buildSystemPrompt,
  buildModelMessages,
  createStreamCompiler,
} from "kinetui/server";

// 1. 按需扩展业务组件目录（单一事实来源）
const catalog = extendCatalog(CATALOG, {
  CouponTag: {
    props: { code: { kind: "string" }, discount: { kind: "number" } },
    void: true,
    category: "typography",
    description: "业务优惠码标签",
  },
});

// 2. 自动生成 MDX System Prompt（零手动维护漂移）
const systemPrompt = buildSystemPrompt({
  catalog,
  format: "mdx",
  dataBindings: { product },
  allowAppBlock: true,
});

// 3. 构造模型消息（历史消息保持原始 MDX 命中 Prompt Cache，状态快照仅附在最新用户轮）
const messages = buildModelMessages(
  [{ role: "system", content: systemPrompt }, ...history, { role: "user", content: userInput }],
  genuiStateSnapshots,
);

// 4. 在你原有的 Agent 流里按需调用轻量编译器（不改变你原有的 thinking/tool 协议）
const compiler = createStreamCompiler({
  format: "mdx",
  wireMode: "compile", // 推荐：ChatGPT 官宣服务端编译模式（也支持 "mdx" 零 JS 轻量模式）
  catalog,
  compileIntervalMs: 90,
});

for await (const chunk of myAgentStream) {
  if (chunk.type === "thinking" || chunk.type === "tool_call") {
    sendMyProtocol(chunk); // 宿主原样透传
  } else if (chunk.type === "tool_result") {
    compiler.setBinding(chunk.bindingKey, chunk.data); // 仅把真值喂给绑定表
    sendMyProtocol(chunk);
  } else if (chunk.type === "text_delta") {
    const uiPatch = compiler.push(chunk.delta); // 只把文本增量喂给 SDK
    if (uiPatch) sendMyProtocol({ type: "ui_patch", patch: uiPatch });
  }
}
for (const tail of await compiler.finish()) {
  sendMyProtocol({ type: "ui_patch", patch: tail });
}
```

纯文本流可直接用 `toSseResponse(createIntelligentUIStream(textAsyncIterable, options))`。完整示例见 [`examples/openai-server.ts`](./examples/openai-server.ts)。

### 二、前端 SDK 接入与默认主题（原位替代 Markdown 渲染器）

只需一行引入零依赖默认样式表 `kinetui/styles.css`（原生支持 `data-iui-theme="dark"` 深色模式、`data-iui-accent` 主色预设及 `--iui-*` 变量定制）：

```ts
import "kinetui/styles.css";
import {
  createIntelligentUIConversation,
  createHttpStateAdapter,
} from "kinetui/client";

const conversation = createIntelligentUIConversation();

// 在你的消息 parts[] 里，原来放 <ReactMarkdown /> 的位置挂载一个 Surface
const surface = conversation.mount({
  container: document.querySelector("#assistant-text-part")!,
  messageId: "msg_001",
  catalog, // 使用 wireMode: "mdx" 时传入扩展目录
  stateAdapter: createHttpStateAdapter("/api/view-state"),
  components: {
    // 完整 mount / update / unmount 生命周期（容器组件可返回 childrenSlot）
    CouponTag: {
      mount(ctx) {
        const btn = document.createElement("button");
        btn.className = "dil-btn";
        btn.addEventListener("click", () => ctx.emit(ctx.props.onToggle, []));
        ctx.el.append(btn);
      },
      update(ctx) {
        ctx.el.querySelector("button")!.textContent =
          `优惠码 ${ctx.props.code} · 减 ¥${ctx.props.discount}`;
      },
    },
  },
  onAction(action) {
    if (action.name === "copy") navigator.clipboard.writeText(action.payload);
    if (action.name === "issueNewTurn") {
      sendNextTurn(action.payload, conversation.getStateSnapshots());
    }
  },
});

await surface.hydrate();
// 收到宿主通道里的 ui_patch 时直接喂入：
surface.pushEvent(uiPatch);
```

完整主题定制、React/ECharts 桥接、`childrenSlot` 与内置组件覆写方案见 **[默认主题与自定义组件指南](./docs/custom-components.zh-CN.md)** 与 [`examples/custom-component.tsx`](./examples/custom-component.tsx)；React 封装示例见 [`examples/react-client.tsx`](./examples/react-client.tsx)。

### 三、静态校验、自动修复与 CLI

```ts
import { validateMdx, autoFixMdx, formatValidationFeedback } from "kinetui/validate";

const { source } = autoFixMdx(llmOutput); // 自动剥离外层 ```mdx 围栏并补全未闭合标签
const result = validateMdx(source, { strict: false });

if (!result.ok) {
  // 直接喂回给 LLM 执行 1 次自修复重试
  const retryPrompt = formatValidationFeedback(result);
}
```

内置零依赖 CLI（适合接入 CI 门禁或本地 Prompt 调试）：

```bash
# 校验 MDX 文件或标准输入（通过退出码 0，失败退出码 1）
npx kinetui validate ./response.mdx
cat response.mdx | npx kinetui validate --stdin --fix --json

# 导出由 Catalog 编译生成的标准 System Prompt
npx kinetui prompt --format mdx
```

完整语法、设计令牌、组件目录与 12 项诊断码详见 **[语法与组件规范](./docs/syntax.zh-CN.md)**。

---

## 架构模式与五层安全防线

| 能力 | 服务端编译模式（`wireMode: "compile"`，默认推荐） | 轻量直传模式（`wireMode: "mdx"`） |
| --- | --- | --- |
| 线路载荷 | 结构变更发安全程序 + 增量 `constants` 差量 + `fallbackMarkdown`（未完成帧 0 冗余快照） | 修补后的 MDX 文本 + 按需 `appData`（0 B JS） |
| 跨端架构 | 视图层仅消费 5 条最小 UI Ops（`CREATE`/`SET`/`PLACE`/`REMOVE`/`TEXT`），状态逻辑由零 `eval` AST 解释器驱动 | 客户端本地解析修补后 MDX 并由零 `eval` AST 解释器求值 |
| 错误隔离 | 语句与表达式双层 `__dilSafe(...)` + 2.5 万步预算，单点报错不拖垮整卡 | 语句与表达式 AST 级隔离 + 2.5 万步预算 |

七层纵深安全防御：Catalog 白名单剥离 + 流式编译期 AST 安全扫描 + 零 `eval` 受限解释器（**无需开放 CSP `'unsafe-eval'`**）+ 共享复用 Worker 原型链只读封锁与 800ms 看门狗高保真降级 + 宿主动作用户手势门控 + `strict-bindings` 媒体 URL 防外传与密码状态脱敏 + `<AppBlock>` `/iui-sandbox.html` 独立沙箱 CSP。详见 [`SECURITY.md`](./SECURITY.md)。

---

## 本地运行与验证

兼容 **Node.js >= 20 LTS**（零运行时依赖；Node >= 22.18 直接原生执行 TS，Node 20 通过内置增量编译运行器自动执行）。

```bash
npm install
npm run dev           # 启动本地演示站 http://127.0.0.1:5178
npm run typecheck     # 严格 TypeScript 类型检查（tsc --noEmit）
npm run build:sdk     # 编译纯 ESM + .d.ts 产物到 dist-sdk/
npm test              # 70 项单元测试与 CLI 测试（原生 TS）
npm run test:compiled # 70 项单元测试（Node 20 编译态路径）
npm run boundary      # 6 大类 19 项边界用例套件
npm run edge          # 极端边缘与看门狗恢复测试
npm run build         # 构建生产产物（SDK + 演示站）
```

---

## 参与贡献与开源协议

- 欢迎提交 Issue 与 PR，请先阅读 [`CONTRIBUTING.md`](./CONTRIBUTING.md)。
- 安全漏洞报告：[`SECURITY.md`](./SECURITY.md)。
- 版本变更记录：[`CHANGELOG.md`](./CHANGELOG.md)。
- 开源协议：[MIT](./LICENSE)。
