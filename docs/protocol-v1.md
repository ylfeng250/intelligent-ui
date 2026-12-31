# Intelligent UI Wire & Runtime Protocol Specification (v1.1)

> **Status**: Protocol `v1.1` (`PROTOCOL_VERSION = "1.1"`, `CATALOG_VERSION = "1.1.0"`)  
> **Scope**: Transport-agnostic UI streaming, capability negotiation, closed-loop actions, reactive read-only queries, declarative form validation, archiving, and sandbox security invariants.

---

## 1. Design Boundaries

Intelligent UI defines **strictly the interactive UI layer** — not the host Agent's transport, reasoning, tool execution, or authentication protocol:

- **Server → Client**: Streams incremental compiled UI patches (`compile` mode) or repaired MDX (`mdx` mode) along with `appData` (read-only authoritative bindings + async component results) and `fallbackMarkdown`.
- **Sandbox → Renderer**: Emits exactly 5 minimal UI operations (`CREATE`, `SET`, `PLACE`, `REMOVE`, `TEXT`).
- **Client → Host**: Emits user-gesture-gated `ActionEnvelope`s (mutations/navigation), read-only `QueryRequestEnvelope`s (`useQuery`), and dirty non-sensitive `state` snapshots.

---

## 2. Stream Envelope (`StreamEvent`)

Every event emitted by `createStreamCompiler` / `createIntelligentUIStream` carries:

```ts
type StreamEvent = {
  o: "add" | "patch" | "done" | "error";
  protocolVersion?: "1.1";
  surfaceId?: string;
  seq?: number; // Monotonic per surface; client deduplicates `seq <= lastSeq`
  kind?: "create" | "structure" | "text" | "incomplete" | "data" | "done";
  v?: Array<{ p: string; o: "append" | "replace" | "add"; v: unknown }>;
  compiled?: {
    code?: string;                       // Sent only on `structure` or `done`
    constants: Record<string, string>;   // Delta-only on `text` frames
    fallbackMarkdown?: string;           // High-fidelity Markdown fallback
    diagnostics?: Diagnostic[];
    appData?: AppData;                   // Sent on first paint & data updates only
  };
  prepared?: {                           // `wireMode: "mdx"` zero-JS frames
    repairedSource: string;
    diagnostics: Diagnostic[];
    recoveryDiagnostics: Diagnostic[];
    appData?: AppData;
    fallbackMarkdown?: string;
  };
  meta?: Record<string, unknown>;
};
```

### Reconnection & Archival
- **SSE Resumption**: Servers buffer up to 512 frames per compiler and replay missed events via `compiler.getEventsSince(lastSeq)`. Clients track `surface.getLastSeq()`.
- **Versioned Archive (`IntelligentUIArchive`)**: `compiler.toArchive(viewState)` exports `{ protocolVersion, catalogVersion, surfaceId, format, source, bindings, componentResults, viewState, fallbackMarkdown, createdAt }`, replayable via `surface.loadArchive(archive)`.

---

## 3. Schema Contracts (Components, Actions, Queries)

### 3.1 Component `PropSchema`
Supports primitive types (`string`, `number`, `boolean`, `function`), structured types (`array` with `items`, `object` with `shape`, `union` with `oneOf`), `required: true`, enums (`values`), numeric/length/pattern constraints, custom `validate`, and **Standard Schema v1** (`fromStandardSchema`, zero-dependency interop with Zod v3.24+/v4, Valibot, ArkType).

### 3.2 Closed-Loop Action Protocol (`ActionCatalog`)
- **User-Gesture Invariant**: `GenUI.<action>(payload, opts)` is **blocked during initial & streaming renders** (`inUserDispatch === false`). Only genuine user interactions (`onClick`, `onSubmit`) can emit an `ActionEnvelope`:
  ```ts
  type ActionEnvelope = {
    actionId: string;
    surfaceId: string;
    name: string;
    payload: unknown;
    seq: number;
    timestamp: number;
    userGesture: true;
    idempotencyKey?: string;
    confirm?: string;
  };
  ```
- **Schema & Allowlist Gate**: When `SurfaceOptions.actions` (`ActionCatalog`) is supplied, unknown action names or payloads failing `ActionSchema.payload` are rejected before `onAction` runs, returning `{ status: "error", error }` to the sandbox.
- **Reactive Status & Persistent Idempotency**: Inside MDX, `GenUI.isPending(name)`, `GenUI.status(name)`, `GenUI.result(name)`, and `GenUI.error(name)` update reactively when the host resolves or rejects `onAction`. Completed (`"ok"`) action statuses and `idempotencyKey` records persist through `stateAdapter` / `IntelligentUIArchive.viewState` — blocking duplicate calls for both `"pending"` and `"ok"` states across page reloads (while permitting retry after `"error"` or `"cancelled"`).
- **Declarative One-Shot Locking & Read-Only Surfaces**:
  - `<button once>` automatically disables while its triggered action is in flight and persists a permanent lock on success (auto-unlocking on validation or host error).
  - `<form lockOnSubmit>` validates, preserves all field values, and locks the entire form via a native `<fieldset disabled>` on success (auto-unlocking on validation or host error) and persists across reloads.
  - Hosts can freeze any surface (e.g., historical turns or archived forms) via `SurfaceOptions.readOnly` or `surface.setReadOnly(true)` / `surface.loadArchive(archive, { readOnly: true })`. Internal lock/idempotency keys (`__iui_*`) are persisted with `viewState` and automatically stripped from `<genui_state_snapshots>` sent to the LLM.

### 3.3 Declarative Form Validation (`GenUI.validate`)
- `const check = GenUI.validate(values, rules, locale?)` validates fields against `{ required, email, url, numeric, min, max, minLength, maxLength, pattern, oneOf, message }` and returns `{ valid, errors, firstError }`.
- Passing `{ validate: check }` to `GenUI.<action>(payload, { validate: check })` automatically blocks submission when `check.valid === false` and populates `GenUI.status(name) === "error"` / `GenUI.error(name) === check.firstError`.

### 3.4 Reactive Read-Only Queries (`useQuery` & `QueryCatalog`)
- `const q = useQuery("queryName", params, fallback)` declares a read-only data query that re-executes automatically whenever `params` changes (canonical sorted-JSON cache key), returning `{ data, loading, status, error, refetch }`.
- **Wire Envelopes**:
  - Sandbox → Host: `QueryRequestEnvelope { queryId, surfaceId, name, params, key, seq, timestamp }`
  - Host → Sandbox: `QueryResultPayload { queryId, key, name, status: "ok" | "error", data?, error? }`
- **Race Protection**: Stale out-of-order responses whose `queryId` no longer matches the latest active request for `key` are silently discarded.
- **Security**: `SurfaceOptions.queries` (`QueryCatalog`) enforces a strict allowlist and parameter schema validation before invoking `onQuery`; per-render query emission is capped (`MAX_QUERIES_PER_RENDER = 16`).

---

## 4. Sandbox & Compiler Security Invariants

1. **Zero `eval` / `new Function`**: All expressions & programs execute in the pure-TS AST interpreter (`safe-expr.ts`), compatible with strict `script-src 'self'` CSP and Cloudflare Workers.
2. **Resource & Anti-DoS Quotas (`ResourceLimits`)**:
   - Compiler/Validator: `maxSourceLength` (256 KB), `maxAstDepth` (48), `maxNodes` (4,000).
   - Runtime Evaluator: `maxSteps` (25,000), `maxCallDepth` (64), `maxStringLength` (100,000 chars across `+`, `+=`, template literals, `repeat`, `padStart`/`padEnd`, `join`, `JSON.stringify`), `maxArrayLength` (10,000 across literals, spread, `Array.from`, `concat`), `maxRegexLength` (256) + nested-quantifier ReDoS rejection.
   - Neither `WatchdogStepError` nor `SafeSecurityError` can be swallowed by user `try / catch`.
3. **State Privacy & Prompt Cache Protection**:
   - Sensitive inputs (`type="password"` or `sensitive`) are excluded from `getState()`, `getDirtyState()`, persistence, and `<genui_state_snapshots>`.
   - Historical assistant MDX stays byte-identical (preserving LLM Prompt Cache); only dirty non-sensitive state snapshots and historical `<genui_binding_facts>` are appended to the latest user turn with `<`, `>`, `&` Unicode-escaped.
4. **Media & Frame Isolation**:
   - `urlPolicy.allowedMediaOrigins` defaults to `"strict-bindings"` (blocking exfiltration via fabricated external media URLs).
   - `<AppBlock>` renders in an opaque-origin `sandbox="allow-scripts"` iframe with `CSP: default-src 'none'`.
