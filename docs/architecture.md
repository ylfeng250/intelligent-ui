# Architecture Boundary & Integration Guide

## Core Principle: Enhanced Markdown/MDX Engine, NOT an Agent Protocol

`kinetui` is deliberately scoped as an **interactive Markdown / MDX UI engine** — the drop-in upgrade for `<ReactMarkdown />` or `Streamdown` when you want an LLM to output interactive, locally-stateful components inside chat responses.

It intentionally **does NOT define or own**:
- Thinking / reasoning block formats (`thinking`, `reasoning_content`, etc.)
- Tool call / tool execution / approval protocols (OpenAI function calling, Anthropic `tool_use`, MCP, LangGraph, AG-UI, Vercel AI SDK `UIMessage.parts`)
- Citations, billing, auth, or your top-level HTTP/SSE/WebSocket message envelope

Every production Agent stack already has its own transport and message schema. Forcing adapters for thinking/tool events inside a UI rendering SDK couples layers that should remain independent.

---

## Responsibility Split

| Layer | Owned By | Responsibilities |
| --- | --- | --- |
| **Agent & Transport** | **Host App** | Runs LLM & tools, streams thinking/tool/citation frames in its own protocol, persists chat history |
| **Catalog & Prompt** | **`kinetui/catalog` & `prompt`** | Single source of truth for A2UI-superset UI components, `ActionCatalog`, and `QueryCatalog` (with Standard Schema v1 support); compiles schemas + read-only `dataBindings` into bilingual MDX System Prompts; keeps historical assistant text verbatim (`buildModelMessages`) |
| **Text Stream Compiler** | **`kinetui/server` (`createStreamCompiler`)** | Prefix-committed incremental compiler consuming **only** raw Markdown/MDX `delta: string` chunks + optional `setBinding(name, data)` calls; emits compiled JS + incremental `constants` (or repaired MDX) + `fallbackMarkdown` |
| **Interactive Surface** | **`kinetui/client` (`createIntelligentUISurface`)** | Runs compiled UI inside an isolated zero-`eval` Web Worker sandbox, applies flicker-free native DOM updates, supports reactive `useQuery`, one-shot `<button once>` / `<form lockOnSubmit>`, `readOnly` surfaces, and emits `onStateChange` / `onAction` / `onQuery` back to the host |

---

## How Host Apps Combine Thinking + Tools + KinetUI

### 1. Server Side: Feed ONLY Text Deltas to `createStreamCompiler`

Keep your existing Agent loop and transport untouched:
- Forward `thinking`, `tool_call`, `tool_result`, `citation` in **your own** wire format;
- When a tool finishes and you want the UI card to reference its authoritative JSON (prices, inventory, flight times) without LLM hallucination, call `compiler.setBinding("product", toolResult)`;
- When text deltas arrive, pass them to `compiler.push(delta)` and attach the returned UI patch to your own event envelope.

### 2. Client Side: Replace `<ReactMarkdown>` in `message.parts[]`

```text
Assistant Message (Host Protocol)
 ├── part[0]: thinking        ──► Host's <ThinkingBlock />
 ├── part[1]: tool_call/data  ──► Host's <ToolCallCard />
 ├── part[2]: text / mdx      ──► <IntelligentUISurface />  (replaces <ReactMarkdown />)
 └── part[3]: sources         ──► Host's <SourcesBar />
```

### 3. Demo App vs. SDK

In this repository, `src/app/agent-trace.ts` and the `mdx-agent-travel` fixture in `src/mock/scenarios.ts` live strictly in the **Demo Host Layer** (`src/app/` and `src/mock/`) to illustrate how a host chat app composes its own thinking/tool cards with the pure SDK. None of those host-specific event types exist in `src/sdk/`.
