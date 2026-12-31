# Complete SDK API Reference

KinetUI exposes clean subpath exports (pure ESM + TypeScript `.d.ts`, compatible with Node 20 / 22 / 24 LTS, Cloudflare Workers, Deno, Bun, and modern browsers).

## Subpath Exports

| Import Path | Target Environment | Primary Exports |
| --- | --- | --- |
| `kinetui` | Universal | Re-exports core server, prompt, validate, and catalog APIs |
| `kinetui/server` | Node / Edge / Workers | `createStreamCompiler`, `buildSystemPrompt`, `buildModelMessages`, `compileDil`, `prepareMdx`, `IncrementalCompiler` |
| `kinetui/client` | Browser | `createIntelligentUISurface`, `createLocalStorageStateAdapter`, `createMemoryStateAdapter` |
| `kinetui/catalog` | Universal | `CATALOG`, `defineComponent`, `extendCatalog`, `defineAction`, `defineActionCatalog`, `defineQuery`, `defineQueryCatalog`, `fromStandardSchema`, `DESIGN_TOKENS` |
| `kinetui/prompt` | Node / Edge / Workers | `buildSystemPrompt`, `buildModelMessages`, `serializeStateSnapshot` |
| `kinetui/validate` | Universal | `validateMdx`, `autoFixMdx`, `formatValidationFeedback` |
| `kinetui/styles.css` | Browser | Zero-dependency default light/dark theme stylesheet |

---

## `kinetui/server`

### `createStreamCompiler(options?)`

Creates an incremental (`O(N)` prefix-committed) streaming compiler for a single assistant message.

```ts
const compiler = createStreamCompiler({
  format: "mdx",            // "mdx" | "dil" (default: "mdx")
  wireMode: "compile",      // "compile" | "mdx" (default: "compile")
  catalog: CATALOG,         // ComponentCatalog
  limits: {
    maxSourceLength: 200_000,
    maxAstDepth: 64,
    maxNodes: 2_000,
  },
  asyncTimeoutMs: 10_000,
  resolveAsyncImage: async (req) => ({ url: "..." }),
  onTelemetry: (event) => {},
});
```

**Methods:**
- `setBinding(key: string, value: unknown): void` — Register read-only server data before/during streaming.
- `push(delta: string): StreamEvent | null` — Ingest an LLM text chunk; emits a `program`, `const_patch`, or `mdx_update` frame only when visible output changes.
- `finish(): Promise<StreamEvent[]>` — Flush remaining tail, resolve pending `AsyncImage` promises, and emit final `done` frame.
- `pushDataUpdate(key: string, value: unknown): StreamEvent` — Push live post-stream data updates (e.g. stock price or order status) without another LLM turn.
- `getEventsSince(seq: number): StreamEvent[]` — Replay missed frames for stream reconnection.
- `getStats()` — Inspect `committedBytes`, `tailBytes`, `committedBlocks`, and total emitted frames.
- `toArchive(): SurfaceArchive` — Export a compact, versioned archive for database persistence.

### `buildSystemPrompt(options)`

Generates a concise, token-efficient system prompt compiled directly from your `Catalog`, `ActionCatalog`, `QueryCatalog`, and `ClientCapabilities`.

```ts
const prompt = buildSystemPrompt({
  catalog: APP_CATALOG,
  actionCatalog: ACTIONS,
  queryCatalog: QUERIES,
  format: "mdx",
  locale: "en", // "en" | "zh" (also auto-inferred from capabilities.locale)
  capabilities: {
    viewport: "desktop",
    theme: "light",
    locale: "en-US",
  },
  dataBindings: { product },
});
```

### `buildModelMessages(messages, snapshots?)`

Prepares multi-turn chat history while **preserving prior assistant MDX verbatim** (keeping LLM Prompt Cache hits intact) and appending only user-modified dirty state deltas (with automatic password redaction and XML boundary escaping).

---

## `kinetui/client`

### `createIntelligentUISurface(options)`

Mounts a reactive KinetUI surface into a DOM container.

```ts
const surface = createIntelligentUISurface({
  container: el,
  messageId: "msg_123",
  catalog: APP_CATALOG,
  actions: ACTIONS,
  queries: QUERIES,
  customComponents: { CouponTicket: couponRenderer },
  stateAdapter: createLocalStorageStateAdapter("kinetui:"),
  mediaPolicy: "strict-bindings", // "strict-bindings" | "https-only" | "allow-all"
  readOnly: false,
  workerUrl: undefined,           // Optional bundler override for worker.js
  workerFactory: undefined,       // Optional custom Worker factory
  onAction: async (action) => {
    // action: { name, payload, messageId, actionId, idempotencyKey, userGesture }
    return { ok: true };
  },
  onQuery: async (query) => {
    // query: { queryId, name, params, messageId }
    return await fetchRows(query.params);
  },
  onStateChange: (snapshot) => {},
  onError: (err) => {},
});
```

**Methods:**
- `hydrate(): Promise<void>` — Restore persisted `useState` values and `GenUI` action lock records from `stateAdapter`.
- `pushEvent(event: StreamEvent): void` — Apply an incremental server frame.
- `loadArchive(archive: SurfaceArchive): void` — Replay a saved archive directly.
- `setReadOnly(flag: boolean): void` — Toggle surface-level read-only locking dynamically (disables all interactive controls).
- `getStateSnapshot()` — Read the current dirty state delta to pass into `buildModelMessages`.
- `destroy(): void` — Clean up DOM listeners, custom components, and release the Worker session.

---

## `kinetui/catalog`

### Structured `PropSchema` & `fromStandardSchema`

`PropSchema` supports `string`, `number`, `boolean`, `enum`, `array` (`items`), `object` (`shape`), `union` (`oneOf`), `event`, `required`, `min`/`max`, `minLength`/`maxLength`, `pattern`, and custom `validate`.

Zero-dependency **Standard Schema v1** interoperability works out of the box with Zod (v3.24+/v4), Valibot, and ArkType:

```ts
import { z } from "zod";
import { defineAction, defineActionCatalog, fromStandardSchema } from "kinetui/catalog";

const SubmitOrder = defineAction({
  name: "submitOrder",
  description: "Place a customer order",
  payloadSchema: fromStandardSchema(
    z.object({
      sku: z.string().min(1),
      qty: z.number().int().min(1).max(10),
    }),
  ),
});

export const ACTIONS = defineActionCatalog([SubmitOrder]);
```

Queries follow the exact same pattern via `defineQuery` and `defineQueryCatalog`.
