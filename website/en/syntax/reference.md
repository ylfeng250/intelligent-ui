<script setup lang="ts">
const demoPricingEn = [
  'const [seats, setSeats] = useState(12)',
  'const [annual, setAnnual] = useState(true)',
  'const [sso, setSso] = useState(false)',
  'const unit = (annual ? 23 : 29) + (sso ? 6 : 0)',
  'const monthly = seats * unit',
  'const saved = annual ? seats * 6 * 12 : 0',
  '',
  '## Interactive SaaS Estimator',
  '',
  'Drag the slider or toggle add-ons — all state updates happen locally with **0 LLM calls**. Click **▶ Stream** to watch incremental implicit-closing in action.',
  '',
  '<card title="KinetUI Enterprise" subtitle="Transparent seat pricing · Local zero-eval sandbox">',
  '  <row justify="between" align="center">',
  '    <badge tone="accent">${annual ? "20% Annual Discount" : "Monthly Flexible"}</badge>',
  '    <text tone="muted" size="sm">$${unit} / seat / mo</text>',
  '  </row>',
  '  <slider min={1} max={100} value={seats} onChange={setSeats} label="Team Seats"/>',
  '  <switch checked={annual} onChange={setAnnual} label="Bill annually (save $6/seat/mo)"/>',
  '  <switch checked={sso} onChange={setSso} label="Add SAML SSO & Audit Logs (+$6/seat/mo)"/>',
  '  <divider/>',
  '  <row justify="between" align="baseline">',
  '    <stack gap={1}>',
  '      <title size="xl">$${monthly}/mo</title>',
  '      <caption>${seats} seats × $${unit}${saved > 0 ? " · Save $" + saved + "/yr" : ""}</caption>',
  '    </stack>',
  '    <button tone="active" onClick={() => GenUI.copy("Quote: " + seats + " seats @ $" + monthly + "/mo")}>Copy Quote</button>',
  '  </row>',
  '</card>',
].join('\n');

const demoFormEn = [
  'const [name, setName] = useState("Alice Chen")',
  'const [email, setEmail] = useState("alice@example.com")',
  'const [days, setDays] = useState(3)',
  'const [simulateError, setSimulateError] = useState(false)',
  'const check = GenUI.validate({ name, email }, { name: { required: true, minLength: 2 }, email: { required: true, email: true } }, "en")',
  'const status = GenUI.status("submitPto")',
  '',
  '<card title="PTO Request (Validation + One-Shot Lock)" subtitle="Clear the email to test client blocking, or toggle simulated error to see auto-unlock">',
  '  <form lockOnSubmit onSubmit={() => GenUI.submitPto({ name, email, days, simulateError }, { validate: check, idempotencyKey: "pto-en-01" })}>',
  '    <input label="Employee Name" value={name} onChange={setName} required error={check.errors.name}/>',
  '    <input label="Work Email" type="email" value={email} onChange={setEmail} required error={check.errors.email}/>',
  '    <slider label="Days Requested" min={1} max={14} value={days} onChange={setDays}/>',
  '    <switch checked={simulateError} onChange={setSimulateError} label="Simulate server failure (auto-unlocks for retry)"/>',
  '    <row justify="between" align="center">',
  '      <badge tone={status === "ok" ? "accent" : status === "error" ? "danger" : "neutral"}>Status: ${status}</badge>',
  '      <button submit tone="active" loading={status === "pending"}>${status === "ok" ? "Submitted & Locked" : "Submit Request"}</button>',
  '    </row>',
  '  </form>',
  '  {#if status === "error"}',
  '    <text tone="danger" size="sm">Error: ${GenUI.error("submitPto")}</text>',
  '  {/if}',
  '</card>',
].join('\n');

const demoQueryEn = [
  'const [status, setStatus] = useState("all")',
  'const [q, setQ] = useState("")',
  'const res = useQuery("searchOrders", { status, q }, { total: 0, revenue: 0, rows: [] })',
  '',
  '<card title="Live Order Filter (Reactive useQuery)" subtitle="Switch tabs or type a query (e.g. 1044) to trigger host onQuery with 0 LLM calls">',
  '  <row justify="between" align="center">',
  '    <tabs value={status} onChange={setStatus} items={[{ id: "all", label: "All" }, { id: "paid", label: "Paid" }, { id: "shipped", label: "Shipped" }, { id: "pending", label: "Pending" }]}/>',
  '    <button tone="secondary" onClick={res.refetch}>Refresh</button>',
  '  </row>',
  '  <input value={q} onChange={setQ} placeholder="Search by ID (e.g. 1042) or city..."/>',
  '  <grid columns={2} gap={2}>',
  '    <stat label="Matched Orders" value={res.loading ? "Loading..." : res.data.total}/>',
  '    <stat label="Filtered Revenue" value={res.loading ? "..." : "¥" + res.data.revenue}/>',
  '  </grid>',
  '  {#if res.data.rows.length > 0}',
  '    <table columns={["Order ID", "Customer", "City", "Status", "Amount"]} rows={res.data.rows}/>',
  '  {:else}',
  '    <text tone="muted">No orders match the current filter.</text>',
  '  {/if}',
  '</card>',
].join('\n');

const demoVizEn = [
  'const [quarter, setQuarter] = useState("Q4")',
  'const [open, setOpen] = useState(false)',
  'const labels = ["M1", "M2", "M3"]',
  'const values = quarter === "Q4" ? [420, 560, 740] : [310, 380, 445]',
  'const total = values[0] + values[1] + values[2]',
  '',
  '<card title="Quarterly KPI & Modal Showcase" subtitle="Combines <tabs>, <grid>, <stat>, <progress>, <chart>, and <modal>">',
  '  <tabs value={quarter} onChange={setQuarter} items={[{ id: "Q3", label: "Q3" }, { id: "Q4", label: "Q4" }]}/>',
  '  <grid columns={2} gap={2}>',
  '    <stat label="Total Revenue" value={"$" + total + "k"} hint={quarter + " actuals"}/>',
  '    <stat label="Peak Month" value={"$" + Math.max(values[0], values[1], values[2]) + "k"} hint="MoM +32%"/>',
  '  </grid>',
  '  <progress value={quarter === "Q4" ? 95 : 78} max={100} label="Target Attainment"/>',
  '  <chart type="bar" title={quarter + " Monthly Revenue ($k)"} labels={labels} values={values}/>',
  '  <row justify="end">',
  '    <button tone="secondary" onClick={() => setOpen(true)}>Inspect Methodology</button>',
  '  </row>',
  '  <modal open={open} title="Revenue Calculation Notes" onClose={() => setOpen(false)}>',
  '    <stack gap={2}>',
  '      <text>Figures represent net recognized recurring revenue across all active workspaces.</text>',
  '      <row justify="end"><button tone="active" onClick={() => setOpen(false)}>Close</button></row>',
  '    </stack>',
  '  </modal>',
  '</card>',
].join('\n');
</script>

# MDX / DIL Syntax & Built-in Catalog (Interactive)

KinetUI supports two streaming-first authoring formats sharing the exact same 36-component catalog, `UIOp` tree protocol, and zero-`eval` AST sandbox:

| Feature | `mdx` (Recommended) | `dil` (Classic Block) |
| --- | --- | --- |
| **Top-level JS / Hooks** | Bare single-line `const` / `let` / `var` at line start | Wrapped in `{@body ...}` |
| **Hooks** | `useState(init)` / `useQuery(name, params, fallback)` | `DIL.useState(init)` / `DIL.useQuery(...)` |
| **Text Interpolation** | `${expr}` (also accepts `{expr}`) | `{expr}` (also accepts `${expr}`) |
| **Streaming Repair** | Implicitly closes open start tags immediately (`implicitClose: true`) | Drops empty unclosed tags; auto-closes tags with content |

::: tip Every example below is live & editable
Interact with controls, click **▶ Stream** to watch real incremental streaming repair, or edit the MDX source directly to inspect live state and `validateMdx` diagnostics.
:::

---

## 1. Authoring Rules & State Hoisting

### Top-Level State & Derived Expressions

Declare all reactive hooks and derived constants **before** JSX tags, with **one statement per line**:

```mdx
const [seats, setSeats] = useState(12)
const [annual, setAnnual] = useState(true)
const unit = annual ? 23 : 29
const monthly = seats * unit
```

- **Stable Keys**: `const [seats, setSeats] = useState(12)` automatically compiles with `{ key: "seats" }` so streaming recompilation and page reloads preserve user edits.
- **No Conditional Hooks**: Never call `useState` or `useQuery` inside `{#if}` or `{#each}` (`validateMdx` flags `conditional_hook`).
- **Automatic `<` Disambiguation**: Comparisons without spaces (`a<b`, `a<box`) inside bare JS lines, `{#if ...}`, props `{expr}`, and `${expr}`/`{expr}` interpolations are automatically distinguished from JSX tags by the lexer.
- **Fault Isolation (`__dilSafe`)**: Every expression is wrapped so a missing field degrades only that node instead of blanking the card.

### Live Demo: Local State, Derived Calculations & Streaming Replay

<KinetUIDemo title="Interactive SaaS Estimator (useState + GenUI.copy)" :code="demoPricingEn" />

---

## 2. Control Flow (`{#if}` / `{#each}`) & Keys

### Conditional Blocks

```mdx
{#if stock <= 5}
  <badge tone="danger">Only ${stock} left</badge>
{:else if stock <= 15}
  <badge tone="warm">Low stock</badge>
{:else}
  <badge tone="accent">In stock</badge>
{/if}
```

### Lists with Stable `key`

```mdx
{#each items as item, idx}
  <row key={item.id} justify="between" align="center">
    <text>${idx + 1}. ${item.name}</text>
    <badge tone="neutral">$${item.price}</badge>
  </row>
{/each}
```

Always provide a stable `key` prop on repeated rows so inputs inside lists keep DOM identity and focus across re-renders.

---

## 3. Form Validation, One-Shot Locking & `useQuery`

- `GenUI.validate(values, rules, locale?)` validates fields (`required`, `email`, `url`, `numeric`, `min`, `max`, `minLength`, `maxLength`, `pattern`, `oneOf`, `message`) inside the sandbox.
- `<form lockOnSubmit>` wraps children in a native `<fieldset disabled>` upon action success — preserving every field value while blocking duplicate submissions. On validation or server error, it automatically unlocks for retry.
- `<button once>` locks permanently after its action succeeds (and persists across reloads via `stateAdapter`).

### Live Demo: Validation + `<form lockOnSubmit>` + Read-Only Surface Toggle

<KinetUIDemo title="PTO Request Form (Validation, Lock-on-Submit & Auto-Unlock)" :code="demoFormEn" :read-only-toggle="true" />

### Live Demo: Reactive `useQuery` (0 LLM Turns)

<KinetUIDemo title="Order Search & Filter (useQuery + Stale-Response Protection)" :code="demoQueryEn" />

---

## 4. Design Tokens (`DESIGN_TOKENS`)

Spacing uses a **4px base scale** (`1 = 4px` through `6 = 24px`). Invalid enum literals emit `invalid_enum` diagnostics.

| Prop | Allowed Tokens |
| --- | --- |
| `padding` / `spacer.size` | Integer `0`–`6` (recommended `3` or `4` for cards) |
| `gap` | Integer `1`–`4` |
| `title.size` | `"md"` \| `"lg"` \| `"xl"` |
| `text.size` | `"sm"` \| `"md"` \| `"lg"` |
| `text.tone` | `"default"` \| `"muted"` \| `"accent"` \| `"warm"` \| `"danger"` \| `"strike"` |
| `badge.tone` | `"neutral"` \| `"accent"` \| `"warm"` \| `"danger"` \| `"dark"` |
| `button.tone` | `"default"` \| `"active"` \| `"secondary"` \| `"ghost"` \| `"danger"` |
| `box.background` / `card.background` | `"card"` \| `"soft"` \| `"accent"` \| `"warm"` \| `"dark"` |
| `row.align` / `row.justify` | `"start"` \| `"center"` \| `"end"` \| `"baseline"` \| `"stretch"` / `"between"` |
| `icon.name` | `"check"` \| `"arrow-right"` \| `"star"` \| `"cart"` \| `"tag"` \| `"truck"` \| `"shield"` \| `"heart"` \| `"spark"` \| `"bolt"` \| `"sun"` \| `"cloud"` \| `"pin"` \| `"wifi"` \| `"coffee"` \| `"clock"` \| `"box"` |

---

## 5. Built-in Catalog (36 Components)

KinetUI's default `CATALOG` is a strict superset of the **Google A2UI Basic Catalog (18/18 primitives)** plus **18 rich UI extensions**.

### Live Demo: Tabs, KPI Stats, Progress, Bar Chart & Accessible Modal

<KinetUIDemo title="KPI Dashboard & Modal Showcase" :code="demoVizEn" />

### Layout & Containers (10)

| Component | Self-Closing | Key Props |
| --- | --- | --- |
| `<box>` | No | `border`, `padding`, `gap`, `background`, `radius` |
| `<row>` | No | `gap`, `align`, `justify` |
| `<stack>` / `<column>` | No | `gap`, `align` |
| `<card>` | No | `title`, `subtitle`, `padding`, `gap`, `background` |
| `<grid>` | No | `columns` (`1`–`4`), `gap` |
| `<tabs>` | Yes | `items`, `value`, `onChange`, `ariaLabel` |
| `<modal>` | No | `open`, `title`, `onClose`, `ariaLabel` |
| `<divider/>` / `<spacer/>` | Yes | `size` |

### Typography & Data Display (14)

| Component | Self-Closing | Key Props |
| --- | --- | --- |
| `<title>` / `<text>` / `<caption>` | No | `size`, `tone` |
| `<badge>` | No | `tone` |
| `<bold>` / `<italic>` / `<code>` / `<blockquote>` | No | — |
| `<codeblock/>` | Yes | `lang`, `code` |
| `<link>` | No | `href`, `title` |
| `<list>` / `<item>` / `<markdown>` | No | `ordered` |
| `<table>` | Yes/No | `columns` (`string[]`), `rows` (`(string \| number)[][]`) |
| `<chart/>` | Yes | `type: "bar"`, `labels`, `values`, `title` |
| `<stat/>` / `<progress/>` | Yes | `label`, `value`, `hint`, `max` |

### Interactive Controls, Media & Escape Hatch (16)

| Component | Self-Closing | Key Props |
| --- | --- | --- |
| `<button>` | No | `onClick`, `tone`, `block`, `submit`, `disabled`, **`once`**, `loading`, `confirm` |
| `<form>` | No | `onSubmit`, `disabled`, **`lockOnSubmit`** |
| `<input/>` | Yes | `label`, `type`, `value`, `onChange`, `placeholder`, `error`, `required`, `disabled`, `sensitive` |
| `<select/>` / `<choices/>` | Yes | `label`, `options`, `value`, `onChange`, `multiple`, `disabled` |
| `<slider/>` / `<switch/>` / `<checkbox/>` | Yes | `label`, `value`/`checked`, `onChange`, `min`, `max`, `step`, `disabled` |
| `<datetime/>` | Yes | `label`, `mode` (`"date" \| "time" \| "datetime"`), `value`, `onChange`, `min`, `max` |
| `<image/>` / `<AsyncImage/>` | Yes | `src`/`query`, `alt`, `aspectRatio`, `maxWidth` |
| `<video/>` / `<audio/>` / `<cite/>` / `<icon/>` | Yes | `src`, `title`, `url`, `name` |
| `<AppBlock>` | No (Raw HTML) | `title`, `height` — isolated `sandbox="allow-scripts"` iframe (`CSP: default-src 'none'`) |

---

## 6. Static Validation & CLI (`kinetui/validate`)

```bash
# Validate an MDX file
npx kinetui validate ./response.mdx

# Auto-fix outer code fences via stdin and output JSON diagnostics
cat response.mdx | npx kinetui validate --stdin --fix --json

# Print compiled system prompt
npx kinetui prompt --format mdx --locale en
```

Diagnostic codes include `outer_code_fence`, `unterminated_tag`, `unclosed_block`, `unterminated_braced_value`, `unknown_component`, `unknown_prop`, `missing_required_prop`, `invalid_literal`, `invalid_enum`, `js_syntax_error`, `forbidden_identifier`, `duplicate_state_key`, `conditional_hook`, and `resource_limit`.
