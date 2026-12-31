# 快速开始

## 环境要求

- **Node.js `>= 20.0.0`**（支持 Node 20 LTS / 22 / 24，以及 Cloudflare Workers、Deno、Bun 与所有现代浏览器）
- **零运行时依赖**：安装包内直接提供纯 ESM `.js` 与 `.d.ts` 类型声明

## 1. 安装

```bash
npm install kinetui
```

## 2. 服务端接入（嵌入现有 Agent 流）

将 `kinetui/server` 嵌入你现有的 OpenAI / DeepSeek / Claude / Vercel AI SDK 流循环中——**你原有的 `thinking`、`tool_call`、`tool_result` 协议完全不用改**：

```ts
import {
  CATALOG,
  extendCatalog,
  buildSystemPrompt,
  buildModelMessages,
  createStreamCompiler,
} from "kinetui/server";

// 1. 可选：扩展业务组件目录
const catalog = extendCatalog(CATALOG, {
  CouponTag: {
    props: {
      code: { kind: "string", required: true },
      discount: { kind: "number", required: true },
    },
    void: true,
    category: "typography",
    description: "优惠码标签",
  },
});

// 2. 由目录自动编译 System Prompt（支持 zh / en 双语）
const systemPrompt = buildSystemPrompt({
  catalog,
  format: "mdx",
  locale: "zh",
  dataBindings: { product },
  allowAppBlock: true,
});

// 3. 构造多轮消息（保护 Prompt Cache，仅附加脏状态快照与绑定真值）
const messages = buildModelMessages(
  [{ role: "system", content: systemPrompt }, ...history, { role: "user", content: userInput }],
  genuiStateSnapshots,
);

// 4. 创建增量流式编译器（只喂文本 delta 和只读绑定）
const compiler = createStreamCompiler({
  format: "mdx",
  wireMode: "compile", // 推荐；也支持 "mdx" 零 JS 轻量直传模式
  catalog,
  compileIntervalMs: 80,
});

for await (const chunk of myAgentStream) {
  if (chunk.type === "tool_result") {
    // 把工具返回的权威价格/库存/图片注入运行时绑定，杜绝模型编造
    compiler.setBinding(chunk.bindingKey, chunk.data);
  } else if (chunk.type === "text_delta") {
    const patch = compiler.push(chunk.delta);
    if (patch) sendToClient({ type: "ui_patch", patch });
  }
}

for (const tail of await compiler.finish()) {
  sendToClient({ type: "ui_patch", patch: tail });
}
```

::: tip 极简文本流辅助函数
如果你只需要把一个 `AsyncIterable<string>` 直接转成标准 SSE `Response`，可以直接使用：
```ts
import { createIntelligentUIStream, toSseResponse } from "kinetui/server";

return toSseResponse(createIntelligentUIStream(textChunks, { format: "mdx", wireMode: "compile" }));
```
:::

## 3. 客户端挂载（原位替代 `<ReactMarkdown />`）

引入一行零依赖默认样式表 `kinetui/styles.css`，然后挂载 `Surface`：

```ts
import "kinetui/styles.css";
import {
  createIntelligentUIConversation,
  createLocalStorageStateAdapter,
  detectClientCapabilities,
} from "kinetui/client";

const conversation = createIntelligentUIConversation();

// 挂载到消息列表的文本气泡容器（容器建议带 class="dil-root"）
const surface = conversation.mount({
  container: document.querySelector("#assistant-part")!,
  messageId: "msg_001",
  catalog, // 使用 wireMode: "mdx" 时传入扩展目录
  stateAdapter: createLocalStorageStateAdapter("kinetui:"),
  onAction(action) {
    if (action.name === "copy") {
      navigator.clipboard.writeText(action.payload);
    } else if (action.name === "issueNewTurn") {
      sendNextTurn(action.payload, conversation.getStateSnapshots());
    }
  },
});

// 1. 恢复历史持久化状态（包括输入值、一次性按钮/表单锁定与已完成动作状态）
await surface.hydrate();

// 2. 收到服务端流式 ui_patch 时喂入即可
surface.pushEvent(uiPatch);
```

::: info 能力协商（ClientCapabilities）
发请求给服务端时，可以顺手带上 `capabilities: detectClientCapabilities()`，服务端传入 `buildSystemPrompt({ capabilities })` 后，会自动根据用户视口（移动端/桌面端）、语言（中/英）与主题生成更契合的布局提示词。
:::

## 4. 使用 CLI 验证 MDX 与调试 Prompt

安装包自带零依赖 `kinetui` CLI：

```bash
# 校验一份模型输出的 MDX 文件（CI 友好：通过退出 0，失败退出 1）
npx kinetui validate ./response.mdx

# 从标准输入校验并自动剥离外层 ```mdx 围栏
cat response.mdx | npx kinetui validate --stdin --fix --json

# 导出当前内置目录编译出的 System Prompt
npx kinetui prompt --format mdx
```

下一步：[架构边界与增量编译 →](/guide/architecture)
