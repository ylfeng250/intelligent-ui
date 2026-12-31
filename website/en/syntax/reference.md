# MDX / DIL Syntax & Built-in Catalog

KinetUI supports two wire authoring syntaxes:

- **`mdx` (Recommended)** — Standard Markdown mixed with JSX tags, `useState`, `useQuery`, `GenUI.*` actions, and JavaScript expressions (`{cond && <card />}` / `{items.map(...)}`). Models achieve the highest `pass@1` accuracy with MDX.
- **`dil` (Declarative Intermediate Language)** — Compact block syntax (`{#if}`, `{#each}`, `{@body}`) compiled to the exact same `UIOp[]` virtual tree.

---

## Authoring Rules (MDX Mode)

### Top-Level State & Queries

Declare reactive hooks in top-level statements before UI blocks:

```tsx
const [qty, setQty] = useState(1);
const [plan, setPlan] = useState("pro");
const subtotal = qty * (plan === "pro" ? 29 : 9);
```

- `useState(initialValue)` is persisted across page reloads when a `stateAdapter` is configured.
- `useQuery(queryName, params, fallback)` automatically re-fetches from the host `onQuery` callback whenever canonicalized `params` change (0 LLM turns).

### Conditional Rendering & Loops

```tsx
{subtotal >= 100 && <badge tone="success" text="Free Shipping Unlocked" />}

{items.map((item) => (
  <row key={item.id} justify="between" align="center">
    <text>{item.name}</text>
    <text bold>${item.price}</text>
  </row>
))}
```

Always provide a stable `key` prop on list items so inputs inside lists keep focus across re-renders.

### Design Tokens (`DESIGN_TOKENS`)

Built-in layout components accept consistent semantic spacing & radius tokens:

| Prop | Allowed Tokens |
| --- | --- |
| `gap` / `padding` | `"none"` \| `"xs"` \| `"sm"` \| `"md"` \| `"lg"` \| `"xl"` |
| `radius` | `"none"` \| `"sm"` \| `"md"` \| `"lg"` \| `"full"` |
| `tone` | `"default"` \| `"muted"` \| `"accent"` \| `"success"` \| `"warning"` \| `"danger"` \| `"info"` |
| `align` | `"start"` \| `"center"` \| `"end"` \| `"stretch"` \| `"baseline"` |
| `justify` | `"start"` \| `"center"` \| `"end"` \| `"between"` \| `"around"` |

---

## Built-in Catalog (36 Components)

KinetUI's default `CATALOG` is a strict superset of the **Google A2UI Basic Catalog (18/18 primitives)** plus **18 rich UI extensions**.

### Layout & Containers (9)

| Component | Description | Key Props |
| --- | --- | --- |
| `box` | Generic container | `padding`, `radius`, `tone`, `border` |
| `stack` | Vertical flex stack (`Column`) | `gap`, `align`, `padding` |
| `row` | Horizontal flex row (`Row`) | `gap`, `align`, `justify`, `wrap` |
| `grid` | Responsive CSS grid | `cols` (`1`–`4`), `gap` |
| `card` | Elevated card surface | `title`, `subtitle`, `padding`, `tone` |
| `tabs` | Multi-tab container | `items` (`{ id, label }[]`), `active`, `onChange` |
| `modal` | Accessible dialog overlay | `open`, `title`, `onClose` |
| `divider` | Horizontal separator | `label` |
| `spacer` | Flexible whitespace | `size` |

### Typography, Data & Media (14)

| Component | Description | Key Props |
| --- | --- | --- |
| `text` | Styled inline/block text | `size`, `tone`, `bold`, `italic`, `align` |
| `heading` | Section heading (`h1`–`h4`) | `level`, `tone` |
| `badge` | Status pill / tag | `text`, `tone`, `variant` |
| `stat` | KPI metric tile | `label`, `value`, `delta`, `trend` |
| `progress` | Linear progress bar | `value`, `max`, `label`, `tone` |
| `table` | Structured data table | `columns` (`string[]`), `rows` (`unknown[][]`), `striped` |
| `chart` | Bar / Line / Area / Pie SVG chart | `type`, `labels` (`string[]`), `series` (`{ name, data }[]`), `height` |
| `list` | Ordered / unordered list | `ordered`, `items` |
| `codeblock` | Code viewer with copy button | `code`, `language`, `title` |
| `blockquote` | Highlighted quote / callout | `tone`, `cite` |
| `link` | Safe external link (`https:` / `mailto:`) | `href`, `label`, `external` |
| `cite` | Source attribution chip | `label`, `href`, `index` |
| `image` | Policy-checked image | `src`, `alt`, `width`, `height`, `radius` |
| `AsyncImage` | Deferred server-resolved image | `prompt`, `aspect`, `alt` |

### Interactive Inputs & Forms (11)

| Component | Description | Key Props |
| --- | --- | --- |
| `button` | Clickable action button | `label`, `variant`, `tone`, `disabled`, `loading`, **`once`**, `onClick` |
| `form` | Native `<form>` with `<fieldset disabled>` | `disabled`, **`lockOnSubmit`**, `onSubmit` |
| `input` | Text / email / number / password input | `label`, `type`, `value`, `placeholder`, `error`, `disabled`, `onChange` |
| `textarea` | Multi-line text input | `label`, `rows`, `value`, `placeholder`, `error`, `disabled`, `onChange` |
| `select` | Native dropdown selector | `label`, `options`, `value`, `disabled`, `onChange` |
| `checkbox` | Boolean checkbox | `label`, `checked`, `disabled`, `onChange` |
| `switch` | Toggle switch (`role="switch"`) | `label`, `checked`, `disabled`, `onChange` |
| `slider` | Range slider | `label`, `min`, `max`, `step`, `value`, `disabled`, `onChange` |
| `choices` | Single / multi-choice chip group | `label`, `options`, `value`, `multiple`, `disabled`, `onChange` |
| `datetime` | Date / time picker | `label`, `type`, `value`, `min`, `max`, `disabled`, `onChange` |
| `icon` | Built-in semantic SVG icon | `name`, `size`, `tone` |

### Rich Media & Escape Hatch (3)

| Component | Description | Key Props |
| --- | --- | --- |
| `video` | Policy-checked HTML5 video | `src`, `poster`, `controls` |
| `audio` | Policy-checked HTML5 audio | `src`, `controls`, `title` |
| `AppBlock` | Sandboxed iframe canvas/HTML/JS app | `title`, `height`, `html`, `css`, `js` |

---

## Static Validation & CLI (`kinetui/validate`)

Validate and auto-fix LLM output before sending or archiving:

```ts
import { validateMdx, autoFixMdx, formatValidationFeedback } from "kinetui/validate";
import { CATALOG } from "kinetui/catalog";

const fixed = autoFixMdx(rawMdx, { catalog: CATALOG });
const report = validateMdx(fixed.code, { catalog: CATALOG, locale: "en" });

if (!report.valid) {
  const retryPrompt = formatValidationFeedback(report, { locale: "en" });
  // Feed retryPrompt back to the model for self-correction
}
```

### CLI Usage

```bash
# Validate a file
npx kinetui validate ./response.mdx

# Auto-fix via stdin and print JSON report
cat response.mdx | npx kinetui validate --stdin --fix --json

# Print the compiled system prompt for MDX format
npx kinetui prompt --format mdx --locale en
```
