# Intelligent UI

<p align="left">
  <strong>English</strong> | <a href="./README.zh-CN.md">简体中文</a>
</p>

> Open-source **Interactive Markdown / MDX UI Engine** inspired by ChatGPT's Intelligent UI: an A2UI-superset component catalog, schema-driven MDX prompt generator, streaming compiler, static validator + CLI, isolated Web Worker sandbox runtime, and framework-agnostic client SDK.

Live Demo: **[https://ui.hopev5.com](https://ui.hopev5.com)** (desktop & mobile responsive — includes flagship product SKU cards, 3-column shopping shelves, Kyoto ryokan booking cards, `<AppBlock>` interactive polyrhythm visualizer, and host thinking/tool-call integration demos).

Docs: **[Syntax & Component Reference](./docs/syntax.md)** · **[Architecture Boundary](./docs/architecture.md)**

---

## Architecture Boundary (Read First)

`intelligent-ui` is deliberately scoped as an **enhanced Markdown / MDX interactive rendering engine** (a drop-in upgrade for `<ReactMarkdown />`). It **never defines or locks you into an upstream Agent protocol**. See [`docs/architecture.md`](./docs/architecture.md) for full details.

- **The SDK owns exactly 5 things**:
  1. `intelligent-ui/catalog` — A strict superset of the Google A2UI Basic Catalog (all 18 A2UI primitives + `grid`, `table`, `chart`, `stat`, `progress`, `badge`, `switch`, `cite`, `AsyncImage`, and `AppBlock`), extensible via `extendCatalog`.
  2. `intelligent-ui/prompt` — `buildSystemPrompt()` compiles MDX/DIL prompt instructions straight from your catalog; `buildModelMessages()` preserves original assistant MDX verbatim (protecting Prompt Cache) and appends `genui_state_snapshots` only to the latest user turn.
  3. `intelligent-ui/validate` — `validateMdx()`, `autoFixMdx()`, and `formatValidationFeedback()` provide static syntax, catalog, enum, hook, and forbidden-identifier security checks plus LLM self-correction prompts (also exposed via the zero-dependency `intelligent-ui` CLI).
  4. `intelligent-ui/server` — `createStreamCompiler()` consumes **only** plain text deltas (`push(delta: string)`) and optional read-only data bindings (`setBinding(name, data)`), leaving your SSE/WebSocket/gRPC transport untouched.
  5. `intelligent-ui/client` — `createIntelligentUISurface()` executes UI code inside a locked-down Web Worker sandbox, performs flicker-free in-place DOM updates, and exposes only `onStateChange` and `onAction`.
- **Your Host App / Agent Framework stays in full control of**: thinking/reasoning blocks (`thinking`), tool-call cards (`tool_call` / `tool_result`), citations, authentication, and wire framing. Render thinking and tool cards with your own components in `message.parts[]`, and drop `<IntelligentUISurface />` where `<ReactMarkdown />` used to live. To bind authoritative tool results (prices, inventory, hotel rates) into the UI without hallucination, simply call `compiler.setBinding("product", toolResult)`.

*(Note: The thinking/tool trace bar in this repo's demo app lives strictly in the demo host layer [`src/app/agent-trace.ts`](./src/app/agent-trace.ts) as an integration example and is not part of the SDK.)*

---

## 1. Server Integration (Embed Inside Your Existing Agent Loop)

```ts
import {
  CATALOG,
  extendCatalog,
  buildSystemPrompt,
  buildModelMessages,
  createStreamCompiler,
} from "intelligent-ui/server";

// 1. Extend the built-in component catalog (single source of truth)
const catalog = extendCatalog(CATALOG, {
  CouponTag: {
    props: { code: { kind: "string" }, discount: { kind: "number" } },
    void: true,
    category: "typography",
    description: "Promotional coupon badge",
  },
});

// 2. Compile the MDX System Prompt directly from the catalog (zero prompt drift)
const systemPrompt = buildSystemPrompt({
  catalog,
  format: "mdx",
  dataBindings: { product },
  allowAppBlock: true,
});

// 3. Build model messages (keep historical assistant MDX intact for Prompt Cache;
//    attach interactive state snapshots only to the latest user turn)
const messages = buildModelMessages(
  [{ role: "system", content: systemPrompt }, ...history, { role: "user", content: userInput }],
  genuiStateSnapshots,
);

// 4. Feed ONLY text deltas into the stream compiler (your thinking/tool protocol stays intact)
const compiler = createStreamCompiler({
  format: "mdx",
  wireMode: "compile", // Recommended: ChatGPT-style server compilation ("mdx" zero-JS mode also supported)
  catalog,
  compileIntervalMs: 90,
});

for await (const chunk of myAgentStream) {
  if (chunk.type === "thinking" || chunk.type === "tool_call") {
    sendMyProtocol(chunk); // Host forwards as-is
  } else if (chunk.type === "tool_result") {
    compiler.setBinding(chunk.bindingKey, chunk.data); // Inject authoritative read-only data
    sendMyProtocol(chunk);
  } else if (chunk.type === "text_delta") {
    const uiPatch = compiler.push(chunk.delta); // Feed raw text delta only
    if (uiPatch) sendMyProtocol({ type: "ui_patch", patch: uiPatch });
  }
}
for (const tail of await compiler.finish()) {
  sendMyProtocol({ type: "ui_patch", patch: tail });
}
```

For simple text-only streams, use the convenience helper `toSseResponse(createIntelligentUIStream(textAsyncIterable, options))`. See [`examples/openai-server.ts`](./examples/openai-server.ts) for a complete runnable server example.

---

## 2. Client SDK Integration (Drop-In Markdown Replacement)

```ts
import {
  createIntelligentUIConversation,
  createHttpStateAdapter,
} from "intelligent-ui/client";

const conversation = createIntelligentUIConversation();

// Mount a Surface right where <ReactMarkdown /> sits in your message.parts[]
const surface = conversation.mount({
  container: document.querySelector("#assistant-text-part")!,
  messageId: "msg_001",
  stateAdapter: createHttpStateAdapter("/api/view-state"),
  components: {
    CouponTag({ el, props }) {
      el.textContent = `Coupon ${props.code} · Save $${props.discount}`;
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
// Feed ui_patch frames coming from your host transport:
surface.pushEvent(uiPatch);
```

See [`examples/react-client.tsx`](./examples/react-client.tsx) for a React wrapper example.

---

## 3. Static Validation, Auto-Fix & CLI

`intelligent-ui/validate` provides static verification and LLM self-repair helpers comparable to Vercel `json-render`'s `validateSpec`/`autoFixSpec` and Google A2UI's validation retry loop:

```ts
import { validateMdx, autoFixMdx, formatValidationFeedback } from "intelligent-ui/validate";

const { source } = autoFixMdx(llmOutput); // Strips accidental outer ```mdx fences & closes dangling tags
const result = validateMdx(source, { strict: false });

if (!result.ok) {
  // Feed concise, structured diagnostics straight back to the LLM for a retry turn
  const retryPrompt = formatValidationFeedback(result);
}
```

Built-in zero-dependency CLI (ideal for CI gates and prompt inspection):

```bash
# Validate an MDX file or stdin (exits 0 on pass, 1 on failure)
npx intelligent-ui validate ./response.mdx
cat response.mdx | npx intelligent-ui validate --stdin --fix --json

# Print the catalog-compiled System Prompt
npx intelligent-ui prompt --format mdx
```

**Checks included**: outer code fence detection, tag and `{#if}`/`{#each}` block balance, catalog component allowlist, prop name / literal type / design-token enum validation (`invalid_enum`), JS expression & compiled-program syntax checks, static forbidden-identifier security linting (`fetch`, `window`, `document`, `eval`, etc., including inside template-literal `${...}` expressions), duplicate `useState` keys, and conditional hook checks.

---

## 4. Wire Modes & Security Model

| Capability | Server-Compiled Mode (`wireMode: "compile"`, default) | Lightweight MDX Mode (`wireMode: "mdx"`) |
| --- | --- | --- |
| Wire payload | Compiled JS on structure changes + incremental `constants` on prose growth + `fallbackMarkdown` | Repaired MDX source + `appData` (0 B JS) |
| Cross-platform | Clients (Web / iOS / Android) need no MDX parser — they only apply 5 minimal UI ops | Client evaluates repaired MDX locally |
| Fault isolation | Compiler wraps expressions in `__dilSafe(...)`; a single broken node never blanks the page | Per-expression runtime `try/catch` isolation |

**Defense-in-depth security**:
- Strict catalog allowlist stripping unknown tags, props, and invalid literal types/enums
- Web Worker runtime locks down network/storage/timer globals and runs `Object.freeze` on core prototypes
- 800ms execution watchdog automatically rolls back or degrades gracefully to `fallbackMarkdown`
- `<AppBlock>` renders custom interactive HTML/SVG/Canvas inside a `sandbox="allow-scripts"` `srcdoc` iframe with no same-origin privileges and isolated `CSP: default-src 'none'`

---

## Local Development, Tests & Benchmarks

Requires **Node.js >= 22.18** (native TypeScript execution, zero runtime dependencies).

```bash
npm install
npm run dev       # Start local demo playground at http://127.0.0.1:5178
npm test          # Full unit test suite (compiler, runtime, streaming, persistence, validator & CLI, A2UI superset, SDK)
npm run boundary  # 19 boundary cases across 6 categories
npm run edge      # Edge-case & watchdog recovery suite
npm run build     # Build production bundle

# 12-brief live LLM benchmark aligned with A2UI / json-render / OpenUI metrics
DEEPSEEK_API_KEY=sk-xxx npm run eval
```

---

## Project Structure

```text
bin/
  intelligent-ui.mjs # Zero-dependency CLI (validate / prompt)
src/
  sdk/               # Public SDK exports (pure MDX engine, zero host Agent protocol coupling)
    catalog.ts       # defineCatalog / extendCatalog / DESIGN_TOKENS (strict A2UI superset)
    prompt.ts        # buildSystemPrompt / buildModelMessages
    validate.ts      # validateMdx / autoFixMdx / formatValidationFeedback
    server.ts        # createStreamCompiler / createIntelligentUIStream / toSseResponse
    client.ts        # createIntelligentUISurface / createIntelligentUIConversation
  compiler/          # Streaming partial repair, DIL/MDX parser, compiler (including AppBlock passthrough)
  runtime/           # Sandbox lockdown, React-like reconciler, MDX evaluator, Worker host & watchdog
  renderer/          # Flicker-free in-place DOM renderer, custom component hooks, AppBlock host, Markdown fallback
  app/               # Demo host app (includes DemoAgentTraceView showing host thinking/tool composition)
  mock/              # 32 showcase, boundary, and benchmark scenarios
scripts/
  eval-benchmark.ts  # 12-brief live LLM benchmark (pass@1, 24-char chunk streaming, blank-screen rate, interactivity)
docs/
  architecture.md    # SDK vs. Host Agent responsibility boundary
  syntax.md          # Complete MDX/DIL syntax, tokens, catalog & validation reference
  syntax.zh-CN.md    # Syntax reference (Chinese)
examples/
  openai-server.ts
  react-client.tsx
```

---

## License

[MIT](./LICENSE)
