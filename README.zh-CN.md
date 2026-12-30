# Intelligent UI

<p align="left">
  <a href="./README.md">English</a> | <strong>简体中文</strong>
</p>

> Open-source **Interactive Markdown / MDX UI Engine** inspired by ChatGPT's Intelligent UI: A2UI-superset component catalog, schema-driven MDX prompt generator, streaming compiler, static validator + CLI, isolated sandbox runtime, and framework-agnostic client SDK.

在线体验：**[https://ui.hopev5.com](https://ui.hopev5.com)**（已适配桌面端与移动端，含旗舰耳机商品卡、3 列桌面好物货架、京都旅馆预订卡、AppBlock 复节奏可视化，以及宿主思考/工具卡片集成演示）

文档：**[语法与组件规范](./docs/syntax.zh-CN.md)** · **[架构边界说明](./docs/architecture.md)**

---

## 架构边界（重要）

本库定位非常纯粹：**一个「增强版 Markdown / MDX 交互渲染引擎」**（原位替代 `<ReactMarkdown />`），**绝不定义或绑死上游 Agent 协议**。详见 [`docs/architecture.md`](./docs/architecture.md)。

- **SDK 只负责 5 件事**：
  1. `intelligent-ui/catalog`：Google A2UI Basic Catalog 的严格超集（覆盖全部 18 个 A2UI 原语 + `grid` / `table` / `chart` / `stat` / `progress` / `badge` / `switch` / `cite` / `AsyncImage` / `AppBlock`），支持 `extendCatalog` 扩展；
  2. `intelligent-ui/prompt`：`buildSystemPrompt()` 由 Catalog 自动编译 MDX/DIL 提示词；`buildModelMessages()` 保证历史助手消息原文不动（保护 Prompt Cache），仅在最新用户轮附带 `genui_state_snapshots`；
  3. `intelligent-ui/validate`：`validateMdx()` / `autoFixMdx()` / `formatValidationFeedback()` 提供静态语法/Catalog/枚举/Hook/安全黑名单校验与 LLM 自修复反馈（并内置 `intelligent-ui` CLI）；
  4. `intelligent-ui/server`：`createStreamCompiler()` 只吃纯文本增量 `push(delta: string)` 与可选的只读数据绑定 `setBinding(name, data)`，不接管宿主的 SSE/WebSocket 协议；
  5. `intelligent-ui/client`：`createIntelligentUISurface()` 在沙箱 Worker 中运行并原地无闪烁渲染 DOM，只向外暴露 `onStateChange` 与 `onAction`。
- **宿主应用 / Agent 框架继续完全掌控**：思考过程（`thinking`）、工具调用卡片（`tool_call` / `tool_result`）、来源引用、鉴权与传输协议。在你的消息 `parts[]` 渲染列表里，思考和工具由宿主自己画，文本块原位放 `<IntelligentUISurface />` 即可；如需让 UI 引用工具返回的真实价格/库存，调用一次 `compiler.setBinding("product", toolResult)` 即可零耦合打通。

*(注：本仓库演示页中的思考过程与工具调用条位于演示宿主层 `src/app/agent-trace.ts`，仅作为集成范例，不属于 SDK。)*

---

## 一、服务端接入（嵌入你已有的 Agent 流循环）

```ts
import {
  CATALOG,
  extendCatalog,
  buildSystemPrompt,
  buildModelMessages,
  createStreamCompiler,
} from "intelligent-ui/server";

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

如果服务端只是纯文本流，也可以直接用便捷封装 `toSseResponse(createIntelligentUIStream(textAsyncIterable, options))`。完整示例见 [`examples/openai-server.ts`](./examples/openai-server.ts)。

---

## 二、前端 SDK 接入（原位替代 Markdown 渲染器）

```ts
import {
  createIntelligentUIConversation,
  createHttpStateAdapter,
} from "intelligent-ui/client";

const conversation = createIntelligentUIConversation();

// 在你的消息 parts[] 里，原来放 <ReactMarkdown /> 的位置挂载一个 Surface
const surface = conversation.mount({
  container: document.querySelector("#assistant-text-part")!,
  messageId: "msg_001",
  stateAdapter: createHttpStateAdapter("/api/view-state"),
  components: {
    CouponTag({ el, props }) {
      el.textContent = `优惠码 ${props.code} · 减 ¥${props.discount}`;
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

React 封装示例见 [`examples/react-client.tsx`](./examples/react-client.tsx)。

---

## 三、静态校验、自动修复与 CLI

提供类似 `json-render` `validateSpec`/`autoFixSpec` 与 Google A2UI 校验反馈闭环的静态工具链（`intelligent-ui/validate`）：

```ts
import { validateMdx, autoFixMdx, formatValidationFeedback } from "intelligent-ui/validate";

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
npx intelligent-ui validate ./response.mdx
cat response.mdx | npx intelligent-ui validate --stdin --fix --json

# 导出由 Catalog 编译生成的标准 System Prompt
npx intelligent-ui prompt --format mdx
```

校验维度包括：外层代码围栏检测、标签与 `{#if}`/`{#each}` 括号平衡、Catalog 组件白名单 / 属性名 / 字面量类型 / 设计令牌枚举值（`invalid_enum`）、JS 表达式与编译产物语法检查、`fetch`/`window`/`document`/`eval` 等禁用标识符静态扫描（支持模板字符串 `${...}` 内部穿透检测）、`useState` 重复 key 与条件分支内调用检查。

---

## 四、架构模式与安全边界

| 能力 | 服务端编译模式（`wireMode: "compile"`，默认推荐） | 轻量直传模式（`wireMode: "mdx"`） |
| --- | --- | --- |
| 线路载荷 | 结构变更发编译后 JS + 纯文本增长发增量 `constants` + `fallbackMarkdown` | 修补后的 MDX 文本 + `appData`（0 B JS） |
| 跨端复用 | 客户端（Web / iOS / Android）无需带 MDX 解析器，仅消费 5 条 UI Ops | 客户端需带 MDX 解析器 |
| 错误隔离 | 编译期自动包裹 `__dilSafe(...)`，单节点报错不影响整页 | 运行时表达式 `try/catch` 隔离 |

**安全机制**：目录白名单校验 + Worker 剥离网络/存储/定时器并 `Object.freeze` 核心原型链 + 800ms 看门狗与 `fallbackMarkdown` 自动降级 + `<AppBlock>` 无同源权限 `sandbox="allow-scripts"` `srcdoc` iframe（独立 `CSP: default-src 'none'`）。

---

## 本地运行与测试

```bash
npm install
npm run dev       # 启动本地演示站 http://127.0.0.1:5178
npm test          # 全部单元测试（编译器、运行时、流式、持久化、校验器与 CLI、A2UI 超集、SDK）
npm run boundary  # 6 大类 19 项边界用例套件
npm run edge      # 极端边缘与看门狗恢复测试
npm run build     # 构建生产产物
# 对齐 A2UI / json-render / OpenUI 维度的 12 题实测基准（需配置 DEEPSEEK_API_KEY）
DEEPSEEK_API_KEY=sk-xxx npm run eval
```

## 目录结构

```text
bin/
  intelligent-ui.mjs # 零依赖 CLI（validate / prompt）
src/
  sdk/            # 开源 SDK 导出层（纯粹的 MDX 引擎，不含宿主 Agent 协议）
    catalog.ts    # defineCatalog / extendCatalog / DESIGN_TOKENS（A2UI 严格超集）
    prompt.ts     # buildSystemPrompt / buildModelMessages
    validate.ts   # validateMdx / autoFixMdx / formatValidationFeedback
    server.ts     # createStreamCompiler / createIntelligentUIStream / toSseResponse
    client.ts     # createIntelligentUISurface / createIntelligentUIConversation
  compiler/       # 流式修补器、DIL/MDX 解析器、编译器（含 AppBlock 透传）
  runtime/        # 沙箱锁定、类 React 协调器、MDX 求值器、Worker 宿主与看门狗
  renderer/       # 原地更新 DOM 渲染器、自定义组件钩子、AppBlock 宿主、Markdown 降级
  app/            # 演示站宿主层（含 DemoAgentTraceView 演示如何组合思考/工具条）
  mock/           # 32 个演示 / 边界 / 性能场景
scripts/
  eval-benchmark.ts # 12 题真模型评测套件（pass@1 / 24 字符流式切片 / 白屏率 / 交互自检）
docs/
  architecture.md # SDK vs 宿主 Agent 职责边界说明
  syntax.md       # 完整 MDX/DIL 语法、设计令牌、组件目录与校验规范（英文）
  syntax.zh-CN.md # 完整 MDX/DIL 语法、设计令牌、组件目录与校验规范（中文）
examples/
  openai-server.ts
  react-client.tsx
```

---

## 开源协议

[MIT](./LICENSE)
