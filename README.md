<div align="center">

# KinetUI

**Streaming Markdown / MDX Generative UI Protocol & Zero-`eval` Sandbox SDK** *(inspired by ChatGPT's Intelligent UI)*

A2UI-superset catalog (18/18 primitives + 18 extensions) · Standard Schema v1 (Zod/Valibot/ArkType) · Prefix-committed `O(N)` stream compiler · Reactive `useQuery` · One-shot `<button once>` / `<form lockOnSubmit>` · Zero-`eval` anti-DoS Web Worker runtime · Node 20+ · Zero runtime dependencies

<p>
  <a href="https://www.npmjs.com/package/kinetui"><img src="https://img.shields.io/npm/v/kinetui?color=cb3837" alt="npm version" /></a>
  <a href="https://github.com/ylfeng250/kinetui/actions/workflows/ci.yml"><img src="https://github.com/ylfeng250/kinetui/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://github.com/ylfeng250/kinetui/releases"><img src="https://img.shields.io/github/v/release/ylfeng250/kinetui?color=0f766e" alt="Release" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="MIT License" /></a>
  <img src="https://img.shields.io/badge/node-%3E%3D20-brightgreen.svg" alt="Node.js >= 20 LTS" />
  <img src="https://img.shields.io/badge/dependencies-0-teal.svg" alt="Zero Runtime Dependencies" />
</p>

<p>
  <strong>English</strong> · <a href="./README.zh-CN.md">简体中文</a> ·
  <a href="https://ylfeng250.github.io/kinetui/en/">Docs Site</a> ·
  <a href="https://kinetui.yelao.workers.dev">Live AI Playground</a> ·
  <a href="./docs/protocol-v1.md">Protocol v1.1 Spec</a> ·
  <a href="./docs/syntax.md">Syntax Reference</a> ·
  <a href="./docs/custom-components.md">Theming & Custom Components</a> ·
  <a href="./docs/architecture.md">Architecture</a> ·
  <a href="./CHANGELOG.md">Changelog</a>
</p>

</div>

---

## Live Demos & Docs

- **Official Documentation Site**: **[https://ylfeng250.github.io/kinetui/en/](https://ylfeng250.github.io/kinetui/en/)** ([简体中文](https://ylfeng250.github.io/kinetui/)) — Full bilingual VitePress guide covering Quick Start, Architecture, State & Action Locking, Reactive `useQuery`, Custom Components, Protocol v1.1 Spec, Security Model, and Complete API Reference.
- **Real LLM Playground on Cloudflare Workers (Zero-Key Free Qwen + BYOK)**: **[https://kinetui.yelao.workers.dev](https://kinetui.yelao.workers.dev)** — Try immediately with free Cloudflare Workers AI (`Qwen` with thinking toggle, no API key required), or plug in your own DeepSeek, OpenAI, OpenRouter, SiliconFlow, Groq, or any OpenAI-compatible key (stored only in `localStorage`). Source in [`examples/next-cloudflare-playground/`](./examples/next-cloudflare-playground/).

<table>
  <tr>
    <td width="72%" align="center">
      <img src="./docs/images/desktop-preview.png" alt="KinetUI Desktop Playground" />
      <br /><sub>Default Light Theme — Flagship SKU product card & live MDX inspector</sub>
    </td>
    <td width="28%" align="center">
      <img src="./docs/images/mobile-preview.png" alt="KinetUI Dark Mobile Responsive View" />
      <br /><sub>Dark Mode · Mobile Custom Components</sub>
    </td>
  </tr>
  <tr>
    <td colspan="2" align="center">
      <img src="./docs/images/workers-playground.png" alt="Cloudflare Workers Live AI Playground" />
      <br /><sub>Next.js + Cloudflare Workers Live AI Playground (Free Zero-Key Qwen via Workers AI + BYOK OpenAI-Compatible API)</sub>
    </td>
  </tr>
</table>

---

## How It Works

```mermaid
flowchart LR
  LLM["LLM Token Stream<br/>(Markdown + MDX + useState)"] -->|text deltas| SC["kinetui/server<br/>repairPartial + compileDil"]
  Tools["Host Tool Results"] -->|setBinding| SC
  SC -->|"JS + incremental constants<br/>+ fallbackMarkdown"| Wire["Host Transport<br/>(SSE / WS / gRPC)"]
  Wire -->|"ui_patch"| Worker["Web Worker Sandbox<br/>Lockdown + 800ms Watchdog"]
  Worker -->|"5 UI Ops<br/>CREATE/SET/APPEND/REMOVE/TEXT"| DOM["In-Place DOM Renderer<br/>Zero-Flicker Patching"]
  DOM -->|"onStateChange / onAction"| Host["Host App<br/>State Store + Next Turn"]
```

### Architecture Boundary (Read First)

`kinetui` is deliberately scoped as an **enhanced Markdown / MDX interactive rendering engine** — a drop-in upgrade for `<ReactMarkdown />`. It **never defines or locks you into an upstream Agent protocol**. See [`docs/architecture.md`](./docs/architecture.md).

- **The SDK owns 5 focused modules**:
  1. `kinetui/catalog` — Covers all 18 Google A2UI Basic Catalog UI primitives plus `grid`, `table`, `chart`, `stat`, `progress`, `badge`, `switch`, `form`, `codeblock`, `blockquote`, `link`, `cite`, `AsyncImage`, and `AppBlock`, with structured `PropSchema` (`array`/`object`/`union`/`required`), zero-dependency **Standard Schema v1** (`fromStandardSchema` for Zod/Valibot/ArkType), `ActionCatalog` & `QueryCatalog`, and `extendCatalog` extensibility.
  2. `kinetui/prompt` — `buildSystemPrompt()` compiles bilingual (`en` / `zh`) MDX/DIL instructions, action/query schemas, and negotiated `ClientCapabilities` (`viewport`, `locale`, `theme`, `supportedComponents`) straight from your catalog; `buildModelMessages()` keeps historical assistant MDX verbatim (protecting Prompt Cache), exports only dirty non-sensitive state (redacting passwords, stripping internal lock keys, escaping XML tags), and retains historical tool bindings via `<genui_binding_facts>`.
  3. `kinetui/validate` — `validateMdx()`, `autoFixMdx()`, and `formatValidationFeedback()` provide zero-`eval` AST syntax, catalog, required-prop, enum, hook, resource-limit, and capability security checks (100% Cloudflare Workers compatible, also exposed via the `kinetui` CLI).
  4. `kinetui/server` — `createStreamCompiler()` uses a prefix-committed incremental compiler (`O(N)` on long streams, ~38x faster on 31 KB streams) consuming **only** raw text deltas (`push(delta)`) and read-only bindings (`setBinding` / `pushDataUpdate`), emitting compact delta frames with protocol version `v1.1`, sequence numbers (`getEventsSince` resumability), `onTelemetry` hooks, bounded async timeouts, and `toArchive()` persistence envelopes.
  5. `kinetui/client` — `createIntelligentUISurface()` multiplexes surfaces onto a shared, zero-`eval` anti-DoS Web Worker sandbox, performs keyed flicker-free DOM reconciliation, supports reactive read-only `useQuery` (0 LLM calls), declarative `GenUI.validate`, one-shot `<button once>` & `<form lockOnSubmit>` (with true `<fieldset disabled>` and persisted completion/idempotency across reloads), `SurfaceOptions.readOnly` / `setReadOnly()`, and `strict-bindings` media URL policies.
- **Your Host App / Agent Framework stays in full control of**: thinking/reasoning blocks (`thinking`), tool-call cards (`tool_call` / `tool_result`), citations, authentication, and wire framing. Render thinking and tool cards with your own components in `message.parts[]`, and drop `<IntelligentUISurface />` where `<ReactMarkdown />` used to live.

*(Note: The thinking/tool trace bar in this repository's demo playground lives strictly in [`src/app/agent-trace.ts`](./src/app/agent-trace.ts) as an integration example and is not part of the SDK.)*

---

## Comparison with Other Generative UI Approaches

| Dimension | **KinetUI (`kinetui`)** | Google A2UI | Vercel `json-render` | Thesys OpenUI |
| --- | --- | --- | --- | --- |
| Authoring format | **Streaming MDX + `useState`** (or DIL) | JSONL flat adjacency list | JSON / JSON Patch spec | Compact DSL (`openui-lang`) |
| Natural prose + UI interleaving | **Native Markdown + JSX in one stream** | Separate surface messages | Component tree | DSL tree |
| Local reactive state (0 LLM calls) | **Built-in `useState` + derived JS** | JSON Pointer data model | State bindings | Limited interactive state |
| Catalog coverage | **18/18 A2UI Basic Catalog primitives + 18 extras** | 18 Basic Catalog primitives | User-defined Zod catalog | Built-in React library |
| Static validator & CLI | **`validateMdx` / `autoFixMdx` / CLI** | Schema validation retries | `validateSpec` / `autoFixSpec` | Parser validation |
| Custom visual escape hatch | **`<AppBlock>` isolated `srcdoc` iframe** | Custom component registry | Custom component registry | Custom component registry |
| Runtime dependencies | **0** | Framework adapters | React + Zod | React + runtime |

---

## Benchmark Snapshot (12-Brief Live LLM Eval)

Evaluated with [`scripts/eval-benchmark.ts`](./scripts/eval-benchmark.ts) across 12 canonical, complex, and restraint briefs (`contact-form`, `dashboard`, `simple-table`, `chart-with-data`, `pricing-calc`, `product-card`, `hotel-booking`, `order-checkout`, `kanban-checklist`, `settings-panel`, `weather-compare`, `plain-qa-restraint`) on `deepseek-flash` (`thinking: disabled`):

| Metric | Result |
| --- | --- |
| **Strict `pass@1`** (schema + compile + render + interactive) | **100% (12 / 12)** |
| **Blank screen rate** | **0% (0 / 12)** |
| **Average completion tokens** | **663 tokens** (`simple-table`: 450, `contact-form`: 639, `dashboard`: 653) |
| **Average server compile latency** | **0.16 ms / chunk** |
| **Mid-stream 24-char chunk crashes** | **0** (with streaming `const`/`let`/`var` line guard) |

Run the suite yourself against any OpenAI-compatible endpoint:

```bash
DEEPSEEK_API_KEY=sk-xxx npm run eval
```

---

## Quick Start

```bash
npm install kinetui
```

### 1. Server Integration (Embed Inside Your Existing Agent Loop)

```ts
import {
  CATALOG,
  extendCatalog,
  buildSystemPrompt,
  buildModelMessages,
  createStreamCompiler,
} from "kinetui/server";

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

For simple text-only streams, use `toSseResponse(createIntelligentUIStream(textAsyncIterable, options))`. See [`examples/openai-server.ts`](./examples/openai-server.ts) for a full runnable example.

### 2. Client SDK Integration & Default Theme (Drop-In Markdown Replacement)

Import the zero-dependency default theme stylesheet once (`kinetui/styles.css` — supports Light/Dark mode via `data-iui-theme="dark"`, accent presets via `data-iui-accent`, and `--iui-*` CSS tokens):

```ts
import "kinetui/styles.css";
import {
  createIntelligentUIConversation,
  createHttpStateAdapter,
} from "kinetui/client";

const conversation = createIntelligentUIConversation();

// Mount a Surface right where <ReactMarkdown /> sits in your message.parts[]
const surface = conversation.mount({
  container: document.querySelector("#assistant-text-part")!,
  messageId: "msg_001",
  catalog, // Pass extended catalog if using wireMode: "mdx"
  stateAdapter: createHttpStateAdapter("/api/view-state"),
  components: {
    // Full mount / update / unmount lifecycle (+ childrenSlot for container components)
    CouponTag: {
      mount(ctx) {
        const btn = document.createElement("button");
        btn.className = "dil-btn";
        btn.addEventListener("click", () => ctx.emit(ctx.props.onToggle, []));
        ctx.el.append(btn);
      },
      update(ctx) {
        ctx.el.querySelector("button")!.textContent =
          `Coupon ${ctx.props.code} · Save $${ctx.props.discount}`;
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
// Feed ui_patch frames coming from your host transport:
surface.pushEvent(uiPatch);
```

See [`docs/custom-components.md`](./docs/custom-components.md) and [`examples/custom-component.tsx`](./examples/custom-component.tsx) for theming, React/ECharts bridges, `childrenSlot`, and overriding built-in components. React wrapper example: [`examples/react-client.tsx`](./examples/react-client.tsx).

### 3. Static Validation, Auto-Fix & CLI

```ts
import { validateMdx, autoFixMdx, formatValidationFeedback } from "kinetui/validate";

const { source } = autoFixMdx(llmOutput); // Strips outer ```mdx fences & closes dangling tags
const result = validateMdx(source, { strict: false });

if (!result.ok) {
  // Feed structured diagnostics straight back to the LLM for a self-repair retry
  const retryPrompt = formatValidationFeedback(result);
}
```

Built-in zero-dependency CLI (ready for CI gates and local prompt inspection):

```bash
# Validate an MDX file or stdin (exits 0 on pass, 1 on failure)
npx kinetui validate ./response.mdx
cat response.mdx | npx kinetui validate --stdin --fix --json

# Print the catalog-compiled System Prompt
npx kinetui prompt --format mdx
```

See the full **[Syntax & Validation Reference](./docs/syntax.md)** for every component, design token, and diagnostic code.

---

## Wire Modes & Defense-in-Depth Security

| Capability | Server-Compiled Mode (`wireMode: "compile"`, default) | Lightweight MDX Mode (`wireMode: "mdx"`) |
| --- | --- | --- |
| Wire payload | Compiled program on structure changes + incremental `constants` delta + `fallbackMarkdown` (0 B on incomplete chunks) | Repaired MDX source + `appData` (0 B JS) |
| Cross-platform | UI layer applies 5 minimal UI Ops (`CREATE`/`SET`/`PLACE`/`REMOVE`/`TEXT`); reactive state runs in the zero-`eval` AST interpreter | Client parses repaired MDX + runs zero-`eval` AST interpreter locally |
| Fault isolation | Per-statement & per-expression `__dilSafe(...)` + 25k-step budget; one broken node never blanks the card | Per-statement & per-expression AST isolation + 25k-step budget |

Seven independent security layers protect host pages: catalog allowlist, compile-time AST security linting, zero-`eval` `safe-expr` interpreter (**no `'unsafe-eval'` CSP required**), prototype-locked multiplexed Web Worker + 800ms watchdog with high-fidelity `fallbackMarkdown`, user-gesture action gates, `strict-bindings` media URL egress control & password state redaction, and isolated `/iui-sandbox.html` `<AppBlock>` frames. Full threat model in [`SECURITY.md`](./SECURITY.md).

---

## Local Development & Verification

Compatible with **Node.js >= 20 LTS** (zero runtime dependencies; Node >= 22.18 runs TypeScript natively while Node 20 runs via the built-in incremental TS compiler runner).

```bash
npm install
npm run dev           # Local demo playground at http://127.0.0.1:5178
npm run typecheck     # Strict TypeScript check (tsc --noEmit)
npm run build:sdk     # Compile pure ESM + .d.ts SDK into dist-sdk/
npm test              # 70 unit & CLI tests (native TS)
npm run test:compiled # 70 unit & CLI tests (Node 20 compiled JS path)
npm run boundary      # 19 boundary cases across 6 categories
npm run edge          # Edge-case & watchdog recovery checks
npm run build         # Production bundle (SDK + demo app)
```

---

## Project Structure

```text
bin/
  kinetui.mjs        # Zero-dependency CLI (validate / prompt)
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
  app/               # Demo playground host app (includes DemoAgentTraceView)
  mock/              # 32 showcase, boundary, and benchmark scenarios
scripts/
  eval-benchmark.ts  # 12-brief live LLM benchmark suite
docs/
  protocol-v1.md         # Formal Wire & Runtime Protocol v1.1 specification
  architecture.md        # SDK vs. Host Agent responsibility boundary
  syntax.md              # Complete MDX/DIL syntax, tokens, catalog & validation reference
  syntax.zh-CN.md        # Syntax reference (Chinese)
  custom-components.md   # Default theme stylesheet & custom component integration guide
  custom-components.zh-CN.md
  images/                # Desktop & mobile preview screenshots
examples/
  openai-server.ts
  react-client.tsx
  custom-component.tsx            # Shared catalog + Vanilla DOM + React createRoot bridge + override
  next-cloudflare-playground/     # Full Next.js + Cloudflare Workers BYOK OpenAI-compatible demo
```

---

## Contributing & License

- Contributions are welcome — please read [`CONTRIBUTING.md`](./CONTRIBUTING.md) first.
- Security disclosures: [`SECURITY.md`](./SECURITY.md).
- Release history: [`CHANGELOG.md`](./CHANGELOG.md).
- Licensed under the [MIT License](./LICENSE).
