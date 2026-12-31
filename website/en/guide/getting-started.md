# Getting Started

## Requirements

- **Node.js `>= 20.0.0`** (Node 20 LTS / 22 / 24, Cloudflare Workers, Deno, Bun, and modern browsers)
- **Zero runtime dependencies** (precompiled pure ESM `.js` + `.d.ts` exports)

## 1. Install

```bash
npm install kinetui
```

## 2. Server Integration (Drop Into Any Agent Loop)

`kinetui/server` consumes **only** raw text deltas and authoritative read-only bindings — your existing `thinking`, `tool_call`, and `tool_result` protocol remains untouched:

```ts
import {
  CATALOG,
  buildSystemPrompt,
  buildModelMessages,
  createStreamCompiler,
} from "kinetui/server";

const systemPrompt = buildSystemPrompt({
  catalog: CATALOG,
  format: "mdx",
  locale: "en",
  dataBindings: { product },
  allowAppBlock: true,
});

const messages = buildModelMessages(
  [{ role: "system", content: systemPrompt }, ...history, { role: "user", content: userInput }],
  genuiStateSnapshots,
);

const compiler = createStreamCompiler({
  format: "mdx",
  wireMode: "compile", // or "mdx" for zero-JS wire mode
  catalog: CATALOG,
});

for await (const chunk of myAgentStream) {
  if (chunk.type === "tool_result") {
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

## 3. Client Mounting (Replace `<ReactMarkdown />`)

```ts
import "kinetui/styles.css";
import {
  createIntelligentUIConversation,
  createLocalStorageStateAdapter,
} from "kinetui/client";

const conversation = createIntelligentUIConversation();
const surface = conversation.mount({
  container: document.querySelector("#assistant-part")!,
  messageId: "msg_001",
  stateAdapter: createLocalStorageStateAdapter("kinetui:"),
  onAction(action) {
    if (action.name === "copy") navigator.clipboard.writeText(action.payload);
    if (action.name === "issueNewTurn") {
      sendNextTurn(action.payload, conversation.getStateSnapshots());
    }
  },
});

await surface.hydrate();
surface.pushEvent(uiPatch);
```

## 4. Built-in CLI

```bash
npx kinetui validate ./response.mdx
cat response.mdx | npx kinetui validate --stdin --fix --json
npx kinetui prompt --format mdx
```
