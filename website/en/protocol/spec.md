# Protocol v1.1 & Security Model

KinetUI defines a compact, versioned wire protocol (`protocolVersion: "1.1"`) designed for incremental LLM streaming, reconnection replay, zero-latency local interactivity, and strict zero-`eval` execution.

---

## Wire Protocol v1.1

Every event emitted by `createStreamCompiler` carries a monotonically increasing sequence number (`seq`) and `protocolVersion: "1.1"`.

### Stream Event Types

| Event `type` | Purpose | Key Fields |
| --- | --- | --- |
| `program` | Compiled program update (structure changed) | `seq`, `program`, `fallbackMarkdown`, `diagnostics` |
| `const_patch` | Incremental constant update (text grew, structure unchanged) | `seq`, `consts`, `fallbackMarkdown` |
| `mdx_update` | Raw repaired MDX update (when `wireMode: "mdx"`) | `seq`, `source`, `fallbackMarkdown`, `diagnostics` |
| `data_update` | Out-of-band server binding push (`pushDataUpdate`) | `seq`, `key`, `value` |
| `async_resolve` | Resolved `AsyncImage` URL or error | `seq`, `id`, `url`, `error` |
| `done` | Stream finished cleanly | `seq`, `stats`, `diagnostics` |

### Tree Operations (`UIOp`)

Inside the client Web Worker sandbox, every render diffs against the previous virtual tree and emits only 5 minimal operations to the main thread:

1. `CREATE` — Create a typed node (`id`, `tag`, `key`, `props`)
2. `SET` — Patch changed props on an existing node (`id`, `props`)
3. `PLACE` — Mount or move a node under a parent (`id`, `parentId`, `index`)
4. `REMOVE` — Unmount a removed node (`id`)
5. `TEXT` — Update a text node (`id`, `value`)

### Action & Query Envelopes

- **`ActionEnvelope`** (Client → Host `onAction`):
  ```ts
  {
    name: string;
    payload: unknown;
    messageId: string;
    actionId: string;
    idempotencyKey?: string;
    userGesture: boolean;
    timestamp: number;
  }
  ```
- **`QueryRequestEnvelope`** (Client → Host `onQuery`):
  ```ts
  {
    queryId: string;
    name: string;
    params: unknown;
    messageId: string;
  }
  ```
  Out-of-order responses with stale `queryId` are automatically dropped by the runtime.

### Reconnection & Archiving

- Call `compiler.getEventsSince(lastSeq)` to replay missed frames after an SSE/WebSocket reconnect.
- Call `compiler.toArchive()` to produce a compact, versioned JSON snapshot, and replay it later via `surface.loadArchive(archive)` (optionally with `readOnly: true` for historical chat bubbles).

### Observability (`onTelemetry`)

Pass `onTelemetry` to `createStreamCompiler` to monitor per-chunk incremental compilation metrics:

```ts
const compiler = createStreamCompiler({
  format: "mdx",
  onTelemetry(event) {
    // { phase, seq, totalBytes, committedBytes, tailBytes, durationMs, diagnosticCount }
    metrics.record(event);
  },
});
```

---

## Seven-Layer Zero-`eval` Security Model

KinetUI is built for untrusted LLM outputs in multi-tenant production apps without relaxing Content Security Policy (`CSP`).

| Layer | Protection | Enforcement Mechanism |
| --- | --- | --- |
| **1. Zero `eval` / `new Function`** | Eliminates arbitrary JS execution and CSP `unsafe-eval` | Custom pure-TS AST expression evaluator (`safe-expr.ts`) |
| **2. Prototype & Global Isolation** | Blocks `__proto__`, `constructor`, `prototype`, `window`, `fetch`, `document` | Strict allowlist of globals + blocked property guard on every member lookup |
| **3. Anti-DoS Execution Quotas** | Prevents infinite loops, string/array bombs, stack overflow, and ReDoS | Step watchdog, `maxCallDepth: 64`, `maxStringLength: 100_000`, `maxArrayLength: 10_000`, nested-quantifier regex blocker, uncatchable security/watchdog errors |
| **4. Compiler `ResourceLimits`** | Prevents pathological AST nesting or huge payloads | Configurable `maxSourceLength`, `maxAstDepth`, `maxNodes` returning `resource_limit` diagnostics |
| **5. Web Worker Sandbox** | Keeps expression execution off the main UI thread | Shared multiplexed Web Worker (with `workerUrl` / `workerFactory` override) |
| **6. Media URL & XSS Policy** | Blocks `javascript:` links, pixel exfiltration, and inline HTML injection | `strict-bindings` media URL allowlist + DOM-API-only rendering (no `innerHTML` for MDX) |
| **7. Action & Query Governance** | Prevents spoofed host actions and prompt injection via state snapshots | User-gesture checks, `ActionCatalog` / `QueryCatalog` schema validation, `idempotencyKey`, password-field redaction & XML delimiter escaping in `buildModelMessages` |
