# KinetUI Syntax Reference

<p align="left">
  <strong>English</strong> | <a href="./syntax.zh-CN.md">简体中文</a>
</p>

This document is the authoritative language and component specification for **KinetUI** (`kinetui`, supporting `MDX` and `DIL`). Every rule below matches the exact behavior of `src/compiler/repair.ts`, `src/compiler/parse.ts`, `src/compiler/compile.ts`, `src/shared/catalog.ts`, and `src/sdk/validate.ts`.

---

## 1. Two Supported Formats: MDX vs. DIL

KinetUI supports two streaming-first formats compiled from the same component catalog:

| Feature | `mdx` (Recommended Default) | `dil` (Legacy Block Format) |
| --- | --- | --- |
| State & JS declarations | Bare single-line `const` / `let` / `var` at line start | Wrapped in `{@body ...}` |
| State hook | `useState(init)` (auto-rewritten to `DIL.useState` with stable key) | `DIL.useState(init)` |
| Text interpolation | `${expr}` (also accepts `{expr}`) | `{expr}` (also accepts `${expr}`) |
| Streaming tag recovery | Implicitly closes open start tags immediately (`implicitClose: true`) | Drops empty unclosed tags; auto-closes tags with content |

---

## 2. Markdown Primitives

Standard Markdown prose can be mixed freely with interactive components in the same response:

| Markdown | Compiled Component | Notes |
| --- | --- | --- |
| `# Title` | `<title size="xl">` | Level 1 heading |
| `## Section` | `<title size="lg">` | Level 2 heading |
| `### Subheading` | `<title size="md">` | Level 3+ heading |
| Plain paragraph | `<text>` | Separated by blank lines (`\n\n`) or structural tags |
| `**bold**` | `<bold>` | Inline bold |
| `*italic*` | `<italic>` | Inline italic |
| `` `code` `` | `<code>` | Inline monospace |
| `[label](https://...)` | `<link href="...">` | Safe inline hyperlink (`https` / `http` / `mailto` / relative) |
| ```` ```lang ... ``` ```` | `<codeblock lang code/>` | Multi-line fenced code block (braces & `<T>` inside fences are never parsed as JSX) |
| `> Quote` | `<blockquote>` | Markdown blockquote |
| `\| a \| b \|` + `\|---\|---\|` | `<table columns rows/>` | GFM pipe table |
| `- item` / `* item` / `1. item` | `<list><item>...</item></list>` | Unordered or ordered list (including nested indented sub-lists) |

> **Never wrap the whole response in an outer ```` ```mdx ```` code fence.** If an LLM accidentally does, `autoFixMdx()` strips it and `validateMdx()` emits an `outer_code_fence` warning.

---

## 3. State & Derived JavaScript

### MDX Mode (Recommended)

Declare reactive state and derived values at the **top of the response** (before any JSX tags), with **one statement per line**:

```mdx
const [seats, setSeats] = useState(8)
const [annual, setAnnual] = useState(true)
const unit = annual ? 23 : 29
const total = seats * unit
```

**Rules & Parser Details**:
- Bare JS lines must start at the beginning of a line with `const `, `let `, or `var `.
- Each bare JS declaration must fit on **a single line** (the parser reads until `\n`). Do not write multi-line object literals or multi-line function blocks as bare JS.
- `const [name, setName] = useState(initialValue)` automatically receives `{ key: "name" }` at compile time so state persists across streaming updates and page reloads. Any valid setter identifier name is preserved.
- `useState` keys must be **unique** within a response and **declared at top level** (never inside `{#if}` or `{#each}`).

### DIL Mode

Wrap each JS statement in `{@body ...}`:

```dil
{@body const [seats, setSeats] = DIL.useState(8)}
{@body const total = seats * 29}
```

---

## 4. Interpolation & Component Props

### Text Interpolation

Inside Markdown text or tag children, use `${expr}` (MDX style) or `{expr}`:

```mdx
Total: **$${total}** for ${seats} seats
```

All expressions are wrapped in `__dilSafe(() => (...), null)` at compile time: if an expression throws at runtime (for example, a missing property), only that node degrades to `null` without crashing the page.

### Prop Value Syntax

| Syntax | Parsed Kind | Example |
| --- | --- | --- |
| `prop="text"` or `prop='text'` | String literal (`"true"`/`"false"` coerce to boolean) | `tone="accent"` |
| `prop` (no `=`) | Boolean literal `true` | `<box border>` |
| `prop={42}` / `prop={true}` / `prop={null}` | Number / boolean / null literal | `padding={4}` |
| `prop={expr}` | Dynamic JS expression (sandbox-evaluated) | `value={seats}`, `onClick={() => setSeats(seats + 1)}` |

> **Automatic `<` disambiguation**: Comparison operators without spaces (such as `a<b` or `a<box`) inside bare JS declarations, `{#if ...}`, props `{expr}`, and `${expr}`/`{expr}` interpolations are automatically distinguished from JSX tags by the compiler.

---

## 5. Control Flow

### Conditionals (`{#if}`)

```mdx
{#if total >= 500}
  <badge tone="accent">Free Shipping Unlocked</badge>
{:else if total >= 200}
  <badge tone="warm">Add $${500 - total} more for free shipping</badge>
{:else}
  <text tone="muted">Standard shipping applies</text>
{/if}
```

### Lists (`{#each}`)

```mdx
{#each items as item, idx}
  <row justify="between" align="center">
    <text>${idx + 1}. ${item.name}</text>
    <badge tone="neutral">$${item.price}</badge>
  </row>
{/each}
```

The index variable (`idx`) is optional: `{#each items as item} ... {/each}`.

---

## 6. Design Tokens (`DESIGN_TOKENS`)

All layout spacing uses a **4px base scale** (`1 = 4px`, `2 = 8px`, `3 = 12px`, `4 = 16px`, `5 = 20px`, `6 = 24px`).

| Token Group | Allowed Values |
| --- | --- |
| `padding` scale | `0`, `1`, `2`, `3`, `4`, `5`, `6` (recommended card padding: `3` or `4`) |
| `gap` scale | `1`, `2`, `3`, `4` |
| `title.size` | `"md"` \| `"lg"` \| `"xl"` |
| `text.size` | `"sm"` \| `"md"` \| `"lg"` |
| `text.tone` | `"default"` \| `"muted"` \| `"accent"` \| `"warm"` \| `"danger"` \| `"strike"` |
| `badge.tone` | `"neutral"` \| `"accent"` \| `"warm"` \| `"danger"` \| `"dark"` |
| `button.tone` | `"default"` \| `"active"` \| `"secondary"` \| `"ghost"` \| `"danger"` |
| `box.background` / `card.background` | `"card"` \| `"soft"` \| `"accent"` \| `"warm"` \| `"dark"` |
| `icon.name` | `"check"` \| `"arrow-right"` \| `"star"` \| `"cart"` \| `"tag"` \| `"truck"` \| `"shield"` \| `"heart"` \| `"spark"` \| `"bolt"` \| `"sun"` \| `"cloud"` \| `"pin"` \| `"wifi"` \| `"coffee"` \| `"clock"` \| `"box"` |

---

## 7. Built-in Component Catalog (Strict A2UI Superset)

The built-in catalog covers all 18 Google A2UI Basic Catalog primitives plus e-commerce, analytics, and ChatGPT-style extensions. Any unknown component, unknown prop, invalid literal type, or invalid enum value is stripped by the compiler and reported as a diagnostic.

### Layout Containers

| Component | Self-Closing | Props | Description |
| --- | --- | --- | --- |
| `<box>` | No | `border?: boolean`, `padding?: number = 0`, `gap?: number = 2`, `background?: boxBackground`, `radius?: number = 14` | Vertical card or panel container |
| `<row>` | No | `gap?: number = 2`, `align?: "start" \| "center" \| "end" \| "baseline" \| "stretch"`, `justify?: "start" \| "center" \| "end" \| "between"` | Horizontal flex row (auto-wraps) |
| `<stack>` | No | `gap?: number = 2` | Borderless vertical stack (A2UI `Column`) |
| `<column>` | No | `gap?: number = 2`, `align?: "start" \| "center" \| "end" \| "stretch"` | Vertical column alias (A2UI `Column`) |
| `<card>` | No | `title?: string`, `subtitle?: string`, `padding?: number = 4`, `gap?: number = 3`, `background?: boxBackground` | Bordered semantic card with optional header (A2UI `Card`) |
| `<grid>` | No | `columns?: number = 2`, `gap?: number = 2` | Responsive multi-column grid (collapses to 1 col on mobile) |
| `<tabs>` | Yes | `items: ({ id: string, label: string } \| string)[]`, `value: any`, `onChange: (id: string) => void` | Tab switcher (pair with `{#if tab === ...}`, A2UI `Tabs`) |
| `<modal>` | No | `open: boolean`, `title?: string`, `onClose: () => void` | Modal dialog overlay (A2UI `Modal`) |
| `<divider/>` | Yes | — | Horizontal divider line |
| `<spacer/>` | Yes | `size?: number = 2` | Vertical blank space (`size * 4px`) |

### Typography

| Component | Self-Closing | Props | Description |
| --- | --- | --- | --- |
| `<title>` | No | `size?: "md" \| "lg" \| "xl"` | Prominent heading or hero number |
| `<text>` | No | `size?: "sm" \| "md" \| "lg"`, `tone?: textTone` | Body text (`tone="strike"` for crossed-out original price) |
| `<caption>` | No | — | Muted small helper text (SKU, shipping note) |
| `<badge>` | No | `tone?: badgeTone` | Pill badge (rating, promo, stock status) |
| `<bold>` / `<italic>` / `<code>` | No | — | Inline text formatting |
| `<list>` / `<item>` | No | — | List container and item |
| `<markdown>` | No | — | Nested Markdown block |

### Interactive Controls (Local State, 0 Model Calls)

| Component | Self-Closing | Props | Description |
| --- | --- | --- | --- |
| `<button>` | No | `onClick: () => void`, `block?: boolean`, `tone?: buttonTone`, `submit?: boolean`, `disabled?: boolean`, `once?: boolean`, `loading?: boolean`, `confirm?: string` | Button or selectable option chip; `once` locks and persists after a successful click (auto-unlocks on validation/action failure) |
| `<slider/>` | Yes | `min?: number = 0`, `max?: number = 100`, `step?: number = 1`, `value: number`, `onChange: (v: number) => void`, `label?: string` | Range slider with flicker-free in-place updates |
| `<switch/>` | Yes | `checked: boolean`, `onChange: (v: boolean) => void`, `label?: string` | Full-row toggle switch (coupons, add-ons, settings) |
| `<checkbox/>` | Yes | `checked: boolean`, `onChange: (v: boolean) => void`, `label?: string` | Checkbox |
| `<input/>` | Yes | `value: string`, `onChange: (v: string) => void`, `placeholder?: string`, `label?: string`, `type?: "text" \| "textarea" \| "number" \| "password" \| "email"` | Text / multiline / number / password / email input (A2UI `TextField`) |
| `<select/>` | Yes | `value: string`, `onChange: (v: string) => void`, `options: (string \| { label, value })[]`, `label?: string` | Dropdown selector |
| `<choices/>` | Yes | `options: (string \| { label, value })[]`, `value: string \| string[]`, `onChange`, `multiple?: boolean`, `label?: string` | Single- or multi-select chip group (A2UI `MultipleChoice`) |
| `<datetime/>` | Yes | `value: string`, `onChange: (v: string) => void`, `mode?: "date" \| "time" \| "datetime"`, `label?: string`, `min?: string`, `max?: string` | Date / time picker (A2UI `DateTimeInput`) |
| `<form>` | No | `onSubmit?: () => void`, `disabled?: boolean`, `lockOnSubmit?: boolean` | Native semantic form container (uses `<fieldset disabled>` for true subtree lock; `lockOnSubmit` preserves values and locks after submission succeeds) |

### Data Display

| Component | Self-Closing | Props | Description |
| --- | --- | --- | --- |
| `<table>` | No/Yes | `columns: string[]`, `rows: (string \| number)[][]` | Responsive comparison table (horizontal scroll on mobile) |
| `<chart/>` | Yes | `type?: "bar"`, `labels: string[]`, `values: number[]`, `title?: string` | Lightweight bar chart |
| `<stat/>` | Yes | `label?: string`, `value: any`, `hint?: string` | KPI metric tile |
| `<progress/>` | Yes | `value?: number = 0`, `max?: number = 100` | Progress bar |

### Media & Citations

| Component | Self-Closing | Props | Description |
| --- | --- | --- | --- |
| `<image/>` | Yes | `src: string`, `alt?: string`, `aspectRatio?: string`, `maxWidth?: string` | Static image (bind from server data; never fabricate external URLs) |
| `<AsyncImage/>` | Yes | `query: string`, `aspectRatio?: string`, `maxWidth?: string`, `id?: string` | Server-resolved async image: triggers `resolveAsyncComponent` as soon as the tag closes mid-stream |
| `<video/>` | Yes | `src: string`, `poster?: string`, `caption?: string`, `aspectRatio?: string`, `controls?: boolean` | Inline video player (A2UI `Video`) |
| `<audio/>` | Yes | `src?: string`, `title?: string`, `subtitle?: string` | Inline audio player card (A2UI `AudioPlayer`) |
| `<cite/>` | Yes | `title?: string`, `url?: string`, `domain?: string` | Inline source citation badge |
| `<icon/>` | Yes | `name: iconName`, `inline?: boolean` | Built-in inline icon |

### Escape Hatch

| Component | Self-Closing | Props | Description |
| --- | --- | --- | --- |
| `<AppBlock>` | No (raw HTML body) | `title?: string`, `height?: number = 260` | Isolated `sandbox="allow-scripts"` `srcdoc` iframe for Canvas, custom SVG physics, or Web Audio when catalog primitives cannot express the visualization |

Inside `<AppBlock>...</AppBlock>`:
- Write self-contained HTML + `<style>` + `<script>`.
- Network APIs (`fetch`, `XMLHttpRequest`, external CDNs) are blocked by the iframe's `CSP: default-src 'none'`.
- Use the host-injected CSS custom properties for seamless theming: `--viz-bg`, `--viz-panel`, `--viz-text`, `--viz-muted`, `--viz-border`, `--viz-accent`.

---

## 8. Data Bindings & Host Actions (`GenUI`)

### Server-Injected Authoritative Data Bindings

When the host calls `compiler.setBinding("product", data)` (or passes `bindings: { product }` to `createStreamCompiler`), `product` is injected as a read-only variable into the UI scope. Always reference it directly instead of hardcoding tool outputs:

```mdx
<title size="lg">${product.title}</title>
<image src={current.img} alt={current.name} aspectRatio="16:10"/>
```

### Host Actions (`GenUI.*`)

Local UI interactions (`setQty`, `setTab`, `setCoupon`) stay inside the sandbox with **zero** model calls. Use `GenUI` only for host side effects:

| Action | Signature | Purpose |
| --- | --- | --- |
| `GenUI.copy` | `GenUI.copy(text: string)` | Copy text (quotes, summaries, checklists) to clipboard |
| `GenUI.issueNewTurn` | `GenUI.issueNewTurn(prompt: string)` | Send a follow-up turn to the LLM with current state snapshots |
| `GenUI.openUrl` | `GenUI.openUrl(url: string)` | Ask the host to open a trusted external link |

---

## 9. Streaming Behavior & Expressive Limits

1. **Streaming partial repair (`repairPartial`)**:
   - Half-written opening tags (e.g. `<slider min={1`) are dropped until `>` arrives.
   - In `mdx` mode, completed opening tags (`<box border>`) are implicitly closed so controls appear and become interactive before the response finishes.
   - An incomplete `const`/`let`/`var` line at EOF without a trailing `\n` is deferred until the newline arrives (preventing mid-stream `ReferenceError` on partial tokens like `const [n, setN] = useS`).
   - `<AppBlock>` renders a streaming placeholder until `</AppBlock>` closes.
2. **Intentional Sandbox Limits** (not a general-purpose React app):
   - No `import` / `export` statements or external npm packages.
   - No network, storage, DOM, or timer globals (`fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `BroadcastChannel`, `localStorage`, `sessionStorage`, `indexedDB`, `document`, `window`, `globalThis`, `importScripts`, `setTimeout`, `setInterval`, `eval`, `Function`, `process`, `__proto__`).
   - Execution is guarded by an **800ms watchdog** that automatically falls back to `fallbackMarkdown` on infinite loops.

---

## 10. Static Validation Codes (`validateMdx` & CLI)

Validate any MDX/DIL document programmatically (`kinetui/validate`) or in CI (`npx kinetui validate <file>`):

| Code | Severity | Meaning |
| --- | --- | --- |
| `outer_code_fence` | `warning` | Whole document wrapped in ```` ```mdx ... ``` ```` (auto-fixed by `autoFixMdx`) |
| `unterminated_tag` | `error` | Unclosed or incomplete JSX tag |
| `unclosed_block` | `error` | Unbalanced `{#if}`/`{/if}`, `{#each}`/`{/each}`, or `{@body ...}` |
| `unterminated_braced_value` | `error` | Unclosed `{...}` or `${...}` expression |
| `unknown_component` | `error` | Tag not present in the active `ComponentCatalog` |
| `unknown_prop` | `error` | Prop not declared on that component's schema |
| `invalid_literal` | `error` | Literal prop value does not match schema `kind` (e.g. string passed to `number` prop) |
| `invalid_enum` | `warning` | Literal string value not in the prop's allowed `values` list |
| `js_syntax_error` | `error` | Invalid JavaScript in statement, expression, or compiled output |
| `forbidden_identifier` | `error` | Forbidden host/network/DOM identifier used outside string literals |
| `duplicate_state_key` | `error` | Two `useState` declarations share the same state key |
| `conditional_hook` | `error` | `useState` declared inside `{#if}` or `{#each}` |

See also: [Architecture Boundary](./architecture.md) · [OpenAI Server Example](../examples/openai-server.ts) · [React Client Example](../examples/react-client.tsx)
