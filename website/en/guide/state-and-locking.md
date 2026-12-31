# State, Locking & Reactive Queries

## Local State (`useState`) & Zero-LLM Interactions

Declare `useState` and derived values at the top of an MDX block (one statement per line). Sliders, switches, tabs, SKU pickers, and totals recompute locally in the Worker sandbox with **0 LLM calls**.

## Declarative One-Shot Locking (`<button once>` & `<form lockOnSubmit>`)

- **`<button once onClick={...}>`**: Disables with `loading` while an async host action is in flight, persists a permanent lock on success (`stateAdapter` / `IntelligentUIArchive`), and automatically unlocks on validation failure, host error, or confirmation cancellation.
- **`<form lockOnSubmit onSubmit={...}>`**: Validates and locks the entire form via a native `<fieldset disabled>` upon success while preserving all submitted input values across page reloads (mouse, keyboard `Tab`, and synthetic events are all blocked).
- **Persistent Idempotency**: Passing `{ idempotencyKey }` blocks duplicate invocations during both `pending` and completed `ok` states (even after reloads), while permitting retry after `error` or `cancelled`.
- **Host Read-Only Mode**: Freeze historical or archived cards via `SurfaceOptions.readOnly`, `surface.setReadOnly(true)`, or `surface.loadArchive(archive, { readOnly: true })`.

## Reactive Read-Only Queries (`useQuery`)

```mdx
const [category, setCategory] = useState("all")
const list = useQuery("searchProducts", { category }, [])
```

Whenever `params` changes, the sandbox emits a `QueryRequestEnvelope` to `SurfaceOptions.onQuery` (validated against `QueryCatalog`), ignores stale out-of-order `queryId` responses, and updates the UI with **0 LLM calls**.

## Declarative Validation & Standard Schema v1

Use built-in `GenUI.validate(values, rules, locale?)` with `{ validate: check }` to block invalid submissions automatically, or plug Zod v3.24+/v4, Valibot, and ArkType schemas directly into `PropSchema`, `ActionCatalog`, and `QueryCatalog` via zero-dependency `fromStandardSchema()`.
