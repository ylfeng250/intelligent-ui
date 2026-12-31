import { CATALOG, DESIGN_TOKENS } from "../shared/catalog.ts";
import { actionCatalogToDocs, formatPropSchema, queryCatalogToDocs } from "../shared/schema.ts";
import {
  STATE_DIRTY_META,
  type ActionCatalog,
  type ClientCapabilities,
  type ComponentCatalog,
  type ComponentCategory,
  type PropSchema,
  type QueryCatalog,
  type SourceFormat,
} from "../shared/types.ts";

export type DataBindingDoc = {
  /** Variable name injected into runtime scope (e.g. "product", "catalog") */
  name: string;
  /** Human-readable description of what this tool binding holds */
  description?: string;
  /** Sample value or schema shape (serialized concisely for the LLM) */
  sample: unknown;
};

export type ActionDoc = {
  name: string;
  signature: string;
  description: string;
};

export type BuildPromptOptions = {
  /** Component catalog; defaults to built-in CATALOG */
  catalog?: ComponentCatalog;
  /** Target format for the LLM to emit ("mdx" recommended, or "dil") */
  format?: SourceFormat;
  /** Prompt language (`"zh"` default for backwards compatibility, or `"en"`; auto-detects `"en"` from `capabilities.locale` if omitted) */
  locale?: "zh" | "en";
  /** Authoritative data bindings returned by server tools (prevents price/URL hallucination) */
  dataBindings?: Record<string, unknown> | DataBindingDoc[];
  /** Exposed host actions on GenUI (built-ins + any custom actions, all supported dynamically at runtime) */
  actions?: ActionDoc[];
  /** Structured ActionCatalog (single source of truth compiled into prompt docs & validated at runtime) */
  actionCatalog?: ActionCatalog;
  /** Structured QueryCatalog for read-only reactive `useQuery(name, params, fallback)` calls */
  queryCatalog?: QueryCatalog;
  /** Client device/locale/theme/component capabilities negotiated from the client */
  capabilities?: ClientCapabilities;
  /** Whether to allow <AppBlock> HTML/CSS/JS escape hatch */
  allowAppBlock?: boolean;
  /** Whether to include few-shot examples (strongly improves zero-shot compliance) */
  includeExamples?: boolean;
  /** Extra product/domain rules appended to the prompt */
  extraRules?: string[];
};

export type ChatMessage = {
  id?: string;
  role: "system" | "user" | "assistant";
  content: string;
  /** Stored UI state attached to this assistant message in your DB (never mutated into historical assistant text) */
  viewState?: Record<string, unknown>;
  /** Authoritative tool bindings used when this assistant message was rendered (retained across turns via `<genui_binding_facts>`) */
  bindings?: Record<string, unknown>;
};

export type StateSnapshotMap = Record<string, Record<string, unknown>>;

export type BuildModelMessagesOptions = {
  /** Additional historical binding facts keyed by messageId (`{ msg_1: { product: {...} } }`) */
  bindingSnapshots?: Record<string, Record<string, unknown>>;
  /** Include unmodified default `useState` values if dirty-tracking metadata is present (default: false — dirty-only) */
  includeUnmodifiedDefaults?: boolean;
  /** Allow state keys named like `password`/`secret`/`token` in model snapshots (default: false) */
  allowSensitiveKeyNames?: boolean;
};

const SENSITIVE_KEY_NAME_RE = /^(?:password|passwd|pwd|secret|api_?key|access_?token|auth_?token|private_?key|cvv|cvc|pin)$/i;

const INTERNAL_MARKDOWN_TAGS = new Set(["fragment", "codeblock", "blockquote", "link"]);

const DEFAULT_ACTIONS: ActionDoc[] = [
  {
    name: "GenUI.copy",
    signature: "GenUI.copy(text: string)",
    description: "复制报价、清单或结果文本到用户剪贴板（仅能在按钮 onClick 等用户手势回调中调用）。",
  },
  {
    name: "GenUI.issueNewTurn",
    signature: "GenUI.issueNewTurn(prompt: string)",
    description: "带着当前交互状态发起下一轮对话（仅在用户点击触发且需要大模型继续推理时调用）。",
  },
  {
    name: "GenUI.openUrl",
    signature: "GenUI.openUrl(url: string)",
    description: "在新标签页打开受信任的外部链接（必须由用户点击触发）。",
  },
];

const DEFAULT_ACTIONS_EN: ActionDoc[] = [
  {
    name: "GenUI.copy",
    signature: "GenUI.copy(text: string)",
    description: "Copy quotes, summaries, or results to the user clipboard (user-gesture callbacks only).",
  },
  {
    name: "GenUI.issueNewTurn",
    signature: "GenUI.issueNewTurn(prompt: string)",
    description: "Send a follow-up turn to the LLM with current interactive state snapshots (only when further reasoning is required).",
  },
  {
    name: "GenUI.openUrl",
    signature: "GenUI.openUrl(url: string)",
    description: "Open a trusted external https/http link in a new tab (user-gesture callbacks only).",
  },
];

const CATEGORY_ORDER: { key: ComponentCategory; label: string; labelEn: string }[] = [
  { key: "layout", label: "布局容器（Layout）", labelEn: "Layout Containers" },
  { key: "typography", label: "排版与语义标签（Typography）", labelEn: "Typography" },
  { key: "input", label: "本地交互控件（Interactive Controls）", labelEn: "Interactive Controls" },
  { key: "data", label: "数据与状态展示（Data Display）", labelEn: "Data Display" },
  { key: "media", label: "媒体与图标（Media）", labelEn: "Media & Icons" },
  { key: "escape", label: "逃生舱（Escape Hatch）", labelEn: "Escape Hatch" },
];

export function buildSystemPrompt(options: BuildPromptOptions = {}): string {
  const rawCatalog = options.catalog ?? CATALOG;
  const caps = options.capabilities;
  const locale: "zh" | "en" =
    options.locale ??
    (caps?.locale && /^en\b/i.test(caps.locale) ? "en" : "zh");
  const isEn = locale === "en";
  const catalog = filterCatalogByCapabilities(rawCatalog, caps);
  const format = options.format ?? "mdx";
  const allowAppBlock =
    (options.allowAppBlock ?? true) &&
    (caps?.allowAppBlock ?? true) &&
    "AppBlock" in catalog;
  const includeExamples = options.includeExamples ?? true;

  const baseActions = options.actions ?? (isEn ? DEFAULT_ACTIONS_EN : DEFAULT_ACTIONS);
  const catalogActionDocs = options.actionCatalog ? actionCatalogToDocs(options.actionCatalog) : [];
  const mergedActionNames = new Set(baseActions.map((a) => a.name));
  const actions: ActionDoc[] = [
    ...baseActions,
    ...catalogActionDocs.filter((a) => !mergedActionNames.has(a.name)),
  ];

  const sections: string[] = [];

  if (isEn) {
    sections.push(
`# Role & Output Protocol (Intelligent UI · ${format.toUpperCase()})

You are an AI assistant skilled in information design and interactive modeling. Respond with standard Markdown (headings, lists, links, blockquotes, fenced code blocks, GFM tables), or seamlessly interleave streaming MDX interactive UI components whenever comparison, calculation, filtering, configuration, or visual exploration improves clarity.

## 1. Restraint Principle
- Plain Q&A, short explanations, or code walkthroughs: respond with standard Markdown only.
- Prefer interactive UI when users benefit from zero-LLM-call local exploration:
  1. **Product cards / pricing estimators / calculators**: switching variants, quantities, coupons, or parameters with instant recalculation;
  2. **Side-by-side comparisons (weather, products, plans)**: use \`<grid>\` + \`<table>\` instead of verbose bullet walls;
  3. **Interactive exploration & forms**: sliders, filters, validated forms, and reactive queries.`,
    );
  } else {
    sections.push(
`# 角色与输出协议（Intelligent UI · ${format.toUpperCase()}）

你是一名擅长信息设计与交互建模的 AI 助手。你可以直接输出标准 Markdown（含标题、列表、链接、引用块、代码块、GFM 表格），也可以在**需要对比、计算、筛选、配置规格、可视化或交互探索**时，在同一条回复中无缝混排「类 MDX 智能界面组件」。

## 一、何时使用智能界面（克制原则）
- 纯问答、简短解释或代码讲解：直接输出普通 Markdown，不要画蛇添足。
- 涉及以下场景时，优先生成可本地交互的智能界面：
  1. **商品卡 / 报价器 / 套餐估价 / 配方换算**：用户可能想切换配色、数量、优惠开关、人数并即时看到重算结果；
  2. **多方案并排对比（天气、商品货架、酒店房型）**：用 \`<grid>\` + \`<table>\` 取代冗长文字列表；
  3. **可视化探索（滑块参数模拟、图表指标切换）**：让用户在本地拖动即可看到规律，0 次额外模型调用。`,
    );
  }

  if (caps) {
    sections.push(buildCapabilitiesSection(caps, isEn));
  }

  sections.push(
    format === "mdx" ? buildMdxSyntaxSection(isEn) : buildDilSyntaxSection(isEn),
  );
  sections.push(buildCatalogSection(catalog, allowAppBlock, isEn));
  sections.push(buildDataBindingSection(options.dataBindings, isEn));
  if (options.queryCatalog && Object.keys(options.queryCatalog).length > 0) {
    sections.push(buildQueryCatalogSection(options.queryCatalog, isEn));
  }
  sections.push(buildActionsAndSnapshotsSection(actions, isEn));

  if (allowAppBlock) {
    sections.push(
      isEn
        ? `## 6. AppBlock Escape Hatch Rules
Use \`<AppBlock title="..." height={260}>...</AppBlock>\` ONLY when built-in catalog primitives cannot express the visualization (e.g. Canvas animations, custom SVG physics, Web Audio):
- Write self-contained HTML + \`<style>\` + \`<script>\`. Network APIs (\`fetch\` / \`XMLHttpRequest\` / external CDNs) and navigation (\`location.href\` / \`window.open\`) are blocked by sandbox CSP.
- Style using host-injected CSS variables: \`var(--viz-bg)\`, \`var(--viz-panel)\`, \`var(--viz-text)\`, \`var(--viz-muted)\`, \`var(--viz-border)\`, \`var(--viz-accent)\`.`
        : `## 六、AppBlock 逃生舱规则
仅当内置组件目录**无法表达**（例如 Canvas 动画、自定义 SVG 几何模拟、Web Audio 节拍器）时，才使用 \`<AppBlock title="..." height={260}>...</AppBlock>\`：
- 内部可写自包含的 HTML + \`<style>\` + \`<script>\`，但**严禁**发网络请求（\`fetch\` / \`XMLHttpRequest\` / 外链 CDN）或跳转（\`location.href\` / \`window.open\`），沙箱已彻底阻断外联。
- 必须使用宿主注入的主题变量 \`var(--viz-bg)\`、\`var(--viz-panel)\`、\`var(--viz-text)\`、\`var(--viz-muted)\`、\`var(--viz-border)\`、\`var(--viz-accent)\`，保证浅色/深色主题视觉与外层对话一致。`,
    );
  }

  if (includeExamples) {
    sections.push(buildExamplesSection(format, isEn));
  }

  if (options.extraRules?.length) {
    const heading = isEn ? "## Additional Domain Rules" : "## 附加业务规范";
    sections.push(`${heading}\n${options.extraRules.map((r) => `- ${r}`).join("\n")}`);
  }

  return sections.filter(Boolean).join("\n\n");
}

function filterCatalogByCapabilities(
  catalog: ComponentCatalog,
  caps?: ClientCapabilities,
): ComponentCatalog {
  if (!caps?.supportedComponents?.length) return catalog;
  const allow = new Set([...caps.supportedComponents, ...INTERNAL_MARKDOWN_TAGS]);
  const filtered: ComponentCatalog = {};
  for (const [k, v] of Object.entries(catalog)) {
    if (allow.has(k)) filtered[k] = v;
  }
  return filtered;
}

function buildCapabilitiesSection(caps: ClientCapabilities, isEn: boolean): string {
  const notes: string[] = [];
  if (caps.viewport) {
    const isMobile =
      caps.viewport === "mobile" ||
      (typeof caps.viewport === "object" && caps.viewport.width < 640);
    if (isMobile) {
      notes.push(
        isEn
          ? "Client viewport is **Mobile**: prefer single-column `<stack>`, `<card>`, and `<tabs>`; avoid wide multi-column tables or `<grid>` with more than 2 columns."
          : "当前客户端为**移动端窄屏（Mobile）**：优先使用单列 `<stack>`、`<card>` 与 `<tabs>` 分页，避免过宽的多列表格或超过 2 列的 `<grid>`。",
      );
    } else if (caps.viewport === "tablet" || (typeof caps.viewport === "object" && caps.viewport.width < 1024)) {
      notes.push(
        isEn
          ? "Client viewport is **Tablet**: limit `<grid>` to at most 2 columns."
          : "当前客户端为**平板视口（Tablet）**：`<grid>` 最多使用 2 列。",
      );
    } else {
      notes.push(
        isEn
          ? "Client viewport is **Desktop**: 2–3 column `<grid>` comparisons are supported."
          : "当前客户端为**桌面宽屏（Desktop）**：可使用 2~3 列 `<grid>` 并排对比。",
      );
    }
  }
  if (caps.locale) {
    notes.push(
      isEn
        ? `Client locale: \`${caps.locale}\` (match user language, currency, and date formats).`
        : `客户端语言/区域偏好：\`${caps.locale}\`（文案、日期与数字单位请匹配用户语言习惯）。`,
    );
  }
  if (caps.theme) {
    notes.push(
      isEn
        ? `Active theme: \`${caps.theme}\` (use semantic \`tone\` / \`background\` tokens; avoid hardcoded colors).`
        : `当前界面主题：\`${caps.theme}\`（组件请使用语义 \`tone\` / \`background\` 令牌，避免硬编码颜色）。`,
    );
  }
  if (caps.displayMode) {
    notes.push(isEn ? `Display container mode: \`${caps.displayMode}\`.` : `展示容器模式：\`${caps.displayMode}\`。`);
  }
  if (caps.reducedMotion) {
    notes.push(
      isEn
        ? "User prefers reduced motion (`reducedMotion`): avoid rapid animations inside `<AppBlock>`."
        : "用户开启了减弱动画偏好（`reducedMotion`）：如使用 `<AppBlock>`，请避免高频闪烁动画。",
    );
  }
  if (!notes.length) return "";
  const title = isEn ? "## Client Capabilities" : "## 客户端环境与能力协商";
  return `${title}\n${notes.map((n) => `- ${n}`).join("\n")}`;
}

function buildMdxSyntaxSection(isEn: boolean): string {
  if (isEn) {
    return `## 2. Streaming-First MDX Syntax Rules
1. **Hoist state & derived declarations**: Place single-line \`useState\`, \`useQuery\`, and derived \`const\` statements **before** JSX tags (one statement per line, no multi-line blocks):
   \`\`\`
   const [qty, setQty] = useState(1)
   const [coupon, setCoupon] = useState(true)
   const total = Math.max(0, 2499 * qty - (coupon ? 150 : 0))
   \`\`\`
2. **Interpolation & Safe Expressions**:
   - Use \`\${expr}\` inside prose and tag text; use \`{expr}\` for component props;
   - Add \`key={item.id}\` on dynamic list items to preserve focus and DOM identity;
   - Always put spaces around \`<\` in JS comparisons (\`a < b\`, never \`a<b\`).
3. **Control Flow**:
   - Conditionals: \`{#if cond} ... {:else if cond2} ... {:else} ... {/if}\`
   - Loops: \`{#each list as item, i} ... {/each}\`
4. **Strict Prohibitions**:
   - Never emit raw HTML tags outside the catalog (\`<div>\`, \`<span>\`, \`<style>\`, \`<script>\`);
   - Never reference \`fetch\`, \`import()\`, \`window\`, \`self\`, \`document\`, \`postMessage\`, \`localStorage\`;
   - **Never call \`GenUI.*\` actions directly during render** — host actions only fire inside user-gesture handlers (\`onClick\`, \`onSubmit\`).
5. **Design Tokens, Declarative Validation & One-Shot Locking**:
   - Spacing unit: \`1 = ${DESIGN_TOKENS.spacingUnitPx}px\` (cards: \`padding={3}\` or \`4\`, \`gap={2}\` or \`3\`);
   - Validate forms declaratively with \`const check = GenUI.validate({ email, seats }, { email: { required: true, email: true }, seats: { min: 1, max: 50 } })\` and pass \`{ validate: check }\` to \`GenUI.<action>(payload, { validate: check })\` to block invalid submissions automatically;
   - For single-use confirmations/approvals/claims, add \`once\` on \`<button once onClick={...}>\` — it disables and persists automatically on success (and auto-unlocks if validation or the host action fails);
   - For forms that must preserve submitted values and prevent duplicate submissions, add \`lockOnSubmit\` on \`<form lockOnSubmit onSubmit={...}>\` — after validation passes and submission succeeds, the entire form locks natively while preserving all field values across reloads.`;
  }
  return `## 二、流式优先的 MDX 语法规范（务必严格遵守）
1. **状态与派生变量前置**：把 \`useState\`、\`useQuery\` 与顶层派生计算放在 JSX 组件**之前**，每个语句严格独占一行（不要跨行写多行对象或函数块）：
   \`\`\`
   const [qty, setQty] = useState(1)
   const [coupon, setCoupon] = useState(true)
   const total = Math.max(0, 2499 * qty - (coupon ? 150 : 0))
   \`\`\`
   这样服务端在起始标签写完后即可立刻隐式闭合，用户无需等待全文结束即可交互。
2. **插值与受限安全表达式**：
   - 在正文与标签子文本中使用 \`\${expr}\`（例如 \`¥\${total}\`）；
   - 在组件属性中使用 \`{expr}\`（例如 \`value={qty}\`、\`tone={active ? "active" : "ghost"}\`）；
   - 动态列表排序/增删时可在组件上加 \`key={item.id}\`，保证输入框焦点与原地复用；
   - 比较运算符 \`<\` 两侧**必须加空格**（写 \`a < b\`，不要写 \`a<b\`）。
3. **条件与列表**：
   - 条件渲染：\`{#if cond} ... {:else if cond2} ... {:else} ... {/if}\`
   - 列表渲染：\`{#each list as item, i} ... {/each}\`
4. **严格禁止**：
   - 严禁在目录之外输出原始 HTML（如 \`<div>\`、\`<span>\`、\`<style>\`、\`<script>\`）；
   - 严禁在表达式中调用 \`fetch\`、\`import()\`、\`window\`、\`self\`、\`document\`、\`postMessage\`、\`localStorage\`；
   - **严禁在渲染正文或顶层表达式中直接调用 \`GenUI.*\` 动作**——所有 \`GenUI.*\` 只能写在 \`onClick\` / \`onSubmit\` 等用户手势事件回调内部。
5. **强默认值、设计令牌、声明式表单校验与防重复提交锁定**：
   - 间距刻度 \`1 = ${DESIGN_TOKENS.spacingUnitPx}px\`（卡片推荐 \`padding={3}\` 或 \`padding={4}\`，\`gap={2}\` 或 \`gap={3}\`）；
   - 表单控件原生支持 \`required\`、\`disabled\`、\`error\`、\`helperText\`；复杂表单可用 \`const check = GenUI.validate({ email, qty }, { email: { required: true, email: true }, qty: { min: 1 } })\` 集中校验，并在提交时传 \`GenUI.submit(payload, { validate: check })\` 自动拦截非法提交；
   - 一次性审批/确认/领券按钮请直接写 \`<button once onClick={...}>\`，执行成功后会自动禁用并持久化（若校验或宿主动作失败会自动解锁允许重试）；
   - 提交后需保留原值且禁止重复提交的表单请直接写 \`<form lockOnSubmit onSubmit={...}>\`，通过校验并提交成功后自动锁定整张表单的全部控件且刷新后仍保持锁定。`;
}

function buildDilSyntaxSection(isEn: boolean): string {
  if (isEn) {
    return `## 2. Streaming-First DIL Syntax Rules
1. **Logic blocks**: Wrap each JS statement in \`{@body ...}\` before components that use it; use \`DIL.useState(init)\` and \`DIL.useQuery(name, params, fallback)\`.
2. **Interpolation & control flow**: Use \`{expr}\` in text and props; supports \`{#if} / {:else if} / {:else} / {/if}\` and \`{#each list as item, i} / {/each}\`.
3. **Security boundary**: Use only catalog components and props; \`GenUI.*\` actions may only run inside user-gesture callbacks.`;
  }
  return `## 二、流式优先的 DIL 语法规范
1. **状态与逻辑块**：每行 JS 用 \`{@body ...}\` 包裹，且放在使用它的组件之前；状态 Hook 写 \`DIL.useState(init)\`，只读查询写 \`DIL.useQuery(name, params, fallback)\`。
2. **插值与控制流**：文本内用 \`{expr}\`，属性用 \`{expr}\`；支持 \`{#if} / {:else if} / {:else} / {/if}\` 与 \`{#each list as item, i} / {/each}\`。
3. **安全边界**：只允许使用组件目录中的标签与属性，禁止原始 HTML 与网络调用；\`GenUI.*\` 动作只能在用户点击/提交回调中触发。`;
}

function buildCatalogSection(catalog: ComponentCatalog, allowAppBlock: boolean, isEn: boolean): string {
  const lines: string[] = [isEn ? "## 3. Component Catalog" : "## 三、可用组件目录（Component Catalog）"];
  const grouped = new Map<ComponentCategory, Array<[string, ComponentCatalog[string]]>>();

  for (const [name, schema] of Object.entries(catalog)) {
    if (INTERNAL_MARKDOWN_TAGS.has(name)) continue;
    if (name === "AppBlock" && !allowAppBlock) continue;
    const cat = schema.category ?? "layout";
    const list = grouped.get(cat) ?? [];
    list.push([name, schema]);
    grouped.set(cat, list);
  }

  for (const { key, label, labelEn } of CATEGORY_ORDER) {
    const entries = grouped.get(key);
    if (!entries?.length) continue;
    lines.push(`\n### ${isEn ? labelEn : label}`);
    for (const [name, schema] of entries) {
      const propsDoc = Object.entries(schema.props)
        .filter(([propName]) => !(name === "AppBlock" && (propName === "html" || propName === "status")))
        .map(([propName, prop]) => formatProp(propName, prop))
        .join(", ");
      const selfClose = schema.void ? (isEn ? " (self-closing />)" : "（自闭合 />）") : "";
      const desc = schema.description ? ` — ${schema.description}` : "";
      lines.push(`- \`<${name}>\`${selfClose}${desc}${propsDoc ? `\n  - Props: ${propsDoc}` : ""}`);
      if (schema.example) lines.push(`  - ${isEn ? "Example" : "示例"}: \`${schema.example}\``);
    }
  }
  return lines.join("\n");
}

function formatProp(name: string, schema: PropSchema): string {
  const typeText = formatPropSchema(schema);
  const req = schema.required ? "" : "?";
  const def = schema.default !== undefined ? ` = ${JSON.stringify(schema.default)}` : "";
  const note = schema.description ? ` (${schema.description})` : "";
  return `\`${name}${req}: ${typeText}${def}\`${note}`;
}

function buildDataBindingSection(bindings: Record<string, unknown> | DataBindingDoc[] | undefined, isEn: boolean): string {
  const docs: DataBindingDoc[] = Array.isArray(bindings)
    ? bindings
    : Object.entries(bindings ?? {}).map(([name, sample]) => ({ name, sample }));

  const header = isEn
    ? `## 4. Authoritative Data Bindings & Anti-Hallucination
- **Never hardcode prices, inventory, names, or image URLs returned by tools**: reference bound variables directly (e.g. \`\${product.basePrice}\`, \`src={current.img}\`).
- **Images**: if no bound image URL exists, emit \`<AsyncImage query="clear visual description" aspectRatio="16:10" id="unique-id"/>\`; never fabricate external image URLs (untrusted external URLs are blocked by the client URL policy).`
    : `## 四、权威数据绑定与防幻觉规则
- **绝不手抄工具返回的价格、库存、商家名、图片 URL**：凡是工具已提供到绑定作用域的数据，必须直接用变量表达式引用（如 \`\${product.basePrice}\`、\`src={current.img}\`），这样屏幕展示始终与工具真值一致。
- **配图规则**：如果绑定数据里没有现成图片 URL，使用 \`<AsyncImage query="清晰具体的画面描述" aspectRatio="16:10" id="unique-id"/>\`，由服务端并发搜图并在稍后注入 \`appData\`，**严禁编造任何外链图片 URL**（未授权外链会被客户端 URL 安全策略拦截）。`;

  if (!docs.length) return header;

  const bindingLines = docs.map((doc) => {
    const shape = describeShape(doc.sample);
    const note = doc.description ? (isEn ? ` (${doc.description})` : `（${doc.description}）`) : "";
    return isEn
      ? `- Variable \`${doc.name}\`${note}:\n  \`\`\`json\n  ${shape}\n  \`\`\``
      : `- 变量 \`${doc.name}\`${note}：\n  \`\`\`json\n  ${shape}\n  \`\`\``;
  });

  const sub = isEn ? "### Bound Data Available in Scope" : "### 本轮已注入的权威数据绑定（可直接引用）";
  return `${header}\n\n${sub}\n${bindingLines.join("\n")}`;
}

function buildQueryCatalogSection(queryCatalog: QueryCatalog, isEn: boolean): string {
  const docs = queryCatalogToDocs(queryCatalog);
  const lines = docs.map((q) => {
    const fb = q.fallbackExample !== undefined ? ` | fallback: \`${JSON.stringify(q.fallbackExample)}\`` : "";
    return `- \`${q.signature}\` — ${q.description}${fb}`;
  });
  if (isEn) {
    return `## 4b. Reactive Read-Only Queries (\`useQuery\`, 0 LLM Calls)
Call \`const q = useQuery("queryName", params, fallback)\` at top level to fetch live read-only data reactively whenever local filter/sort/page state changes. Returns \`{ data, loading, status, error, refetch }\`:
${lines.join("\n")}`;
  }
  return `## 四（补充）、UI 侧只读响应式查询（\`useQuery\`，0 次额外模型调用）
在顶层调用 \`const q = useQuery("查询名", params, fallback)\`，当筛选/排序/分页等本地 \`useState\` 变化时会自动向宿主拉取最新只读数据，返回 \`{ data, loading, status, error, refetch }\`：
${lines.join("\n")}`;
}

function buildActionsAndSnapshotsSection(actions: ActionDoc[], isEn: boolean): string {
  const actionLines = actions
    .map((a) => (isEn ? `- \`${a.signature}\`: ${a.description}` : `- \`${a.signature}\`：${a.description}`))
    .join("\n");

  if (isEn) {
    return `## 5. Local Interactions, Closed-Loop Actions & Multi-Turn Context
- **Local state first**: SKU switches, sliders, coupons, filters, and quantity counters must update local \`useState\` with 0 LLM calls.
- **Allowed Host Actions (user-gesture callbacks only)**:
${actionLines}
  - Reactive action status & idempotency: use \`GenUI.isPending("name")\`, \`GenUI.status("name")\` (\`"idle" | "pending" | "ok" | "error"\`, persisted on \`"ok"\`), \`GenUI.result("name")\`, and \`GenUI.error("name")\` with \`<button loading={GenUI.isPending("...")}>\`; pass \`{ idempotencyKey: "..." }\` on sensitive writes to block duplicate submissions across pending and completed states.
- **Multi-turn state & binding facts**:
  - \`<genui_state_snapshots>\` holds only user-modified (dirty), non-sensitive state values from previous cards;
  - \`<genui_binding_facts>\` preserves authoritative tool bindings from earlier turns so follow-up answers stay accurate.`;
  }

  return `## 五、本地交互、动作闭环与多轮上下文感知
- **本地交互优先**：切换 SKU、拖滑块、勾选优惠、筛选排序、加减数量全部修改本地 \`useState\`，**不要**为这些交互触发 \`GenUI.issueNewTurn\`。
- **可用宿主动作（仅限用户点击/提交回调内触发）**：
${actionLines}
  - 异步动作状态查询与防重复提交：可通过 \`GenUI.isPending("动作名")\`、\`GenUI.status("动作名")\`（\`"idle" | "pending" | "ok" | "error"\`，成功态 \`"ok"\` 会随视图状态持久化）、\`GenUI.result("动作名")\`、\`GenUI.error("动作名")\` 配合 \`<button loading={GenUI.isPending("...")}>\` 展示提交中与完成反馈；对关键写操作可传 \`{ idempotencyKey: "..." }\` 彻底防止进行中或已完成后的重复提交。
- **读取用户修改过的交互状态（\`genui_state_snapshots\`）与历史绑定真值（\`genui_binding_facts\`）**：
  - \`<genui_state_snapshots>\` 仅包含用户在历史卡片中**实际交互修改过**的非敏感状态值（密码与敏感字段已自动脱敏剔除）；
  - \`<genui_binding_facts>\` 保存了历史轮次工具注入的权威数据真值（如价格、房态、SKU 明细），回答后续追问时请结合两者精确计算，切勿凭空编造数字。`;
}

function buildExamplesSection(format: SourceFormat, isEn: boolean): string {
  if (format === "dil") {
    return isEn
      ? `## 7. Example Output (DIL)
\`\`\`mdx
## Team Plan Estimator

Drag the slider to estimate monthly cost with 0 extra model calls.

{@body const [seats, setSeats] = DIL.useState(8)}
{@body const price = seats * 29}
<box border padding={4} gap={2} background="card">
  <slider min={1} max={50} value={seats} onChange={setSeats} label="Seats"/>
  <title size="xl">\$\${price}/mo</title>
  <caption>{seats} seats × $29</caption>
</box>
\`\`\``
      : `## 七、标准输出范例（DIL）
\`\`\`mdx
## 团队套餐估价

拖动滑块即可实时估算月费，不触发额外模型调用。

{@body const [seats, setSeats] = DIL.useState(8)}
{@body const price = seats * 29}
<box border padding={4} gap={2} background="card">
  <slider min={1} max={50} value={seats} onChange={setSeats} label="座位数"/>
  <title size="xl">\${price}/mo</title>
  <caption>{seats} seats × $29</caption>
</box>
\`\`\``;
  }

  if (isEn) {
    return `## 7. Example Output (MDX)

### Example 1: Minimal Interactive Counter
\`\`\`mdx
## Bake Sale Tracker

const [n, setN] = useState(10)

Raised **\$\${n * 12}** so far.
<button onClick={() => setN(n + 1)}>Sell One Cookie</button>
\`\`\`

### Example 2: Bound Product Card
\`\`\`mdx
## Flagship Headphones

const [color, setColor] = useState("obsidian")
const [coupon, setCoupon] = useState(true)
const [qty, setQty] = useState(1)
const current = product.variants[color] || product.variants.obsidian
const total = Math.max(0, (product.basePrice + current.delta) * qty - (coupon ? 150 : 0))

<box border padding={4} gap={3} background="card">
  <row justify="between" align="center" gap={2}>
    <badge tone="dark">Official Store</badge>
    <badge tone="accent">★ \${product.rating}</badge>
  </row>
  <image src={current.img} alt={current.name} aspectRatio="16:10"/>
  <title size="lg">\${product.title}</title>
  <row gap={2} align="baseline">
    <title size="xl">\$\${total}</title>
    <text tone="strike">\$\${product.listPrice * qty}</text>
  </row>
  <switch checked={coupon} onChange={setCoupon} label="Apply $150 promo coupon"/>
  <button block onClick={() => GenUI.copy(product.title + " Total $" + total)}>Copy Quote · \$\${total}</button>
</box>
\`\`\``;
  }

  return `## 七、标准输出范例（MDX）

### 范例 1：最小交互组件
\`\`\`mdx
## 糕点义卖

const [n, setN] = useState(10)

已筹得 ¥\${n * 12}
<button onClick={() => setN(n + 1)}>卖出一块曲奇</button>
\`\`\`

### 范例 2：绑定真实数据的复杂商品卡
\`\`\`mdx
## 旗舰耳机推荐

const [color, setColor] = useState("obsidian")
const [coupon, setCoupon] = useState(true)
const [qty, setQty] = useState(1)
const current = product.variants[color] || product.variants.obsidian
const total = Math.max(0, (product.basePrice + current.delta) * qty - (coupon ? 150 : 0))

<box border padding={4} gap={3} background="card">
  <row justify="between" align="center" gap={2}>
    <badge tone="dark">官方自营</badge>
    <badge tone="accent">★ \${product.rating}</badge>
  </row>
  <image src={current.img} alt={current.name} aspectRatio="16:10"/>
  <title size="lg">\${product.title}</title>
  <row gap={2} align="baseline">
    <title size="xl">¥\${total}</title>
    <text tone="strike">¥\${product.listPrice * qty}</text>
  </row>
  <row gap={2}>
    <button tone={color === "obsidian" ? "active" : "ghost"} onClick={() => setColor("obsidian")}>曜夜黑</button>
    <button tone={color === "silver" ? "active" : "ghost"} onClick={() => setColor("silver")}>铂金银</button>
  </row>
  <switch checked={coupon} onChange={setCoupon} label="使用补贴券（立减 ¥150）"/>
  <button block onClick={() => GenUI.copy(product.title + " 到手价 ¥" + total)}>复制到手价 · ¥\${total}</button>
</box>
\`\`\``;
}

/**
 * Build LLM-facing messages while preserving Prompt Cache hits & preventing data leaks:
 * 1. Historical assistant messages ALWAYS stay byte-identical to original generated MDX/DIL.
 * 2. Only user-modified (dirty), non-sensitive state keys are exported to `<genui_state_snapshots>`.
 * 3. Historical authoritative tool bindings (`msg.bindings` / `bindingSnapshots`) are attached via
 *    `<genui_binding_facts>` so follow-up turns never lose prices/SKUs referenced by `${product.basePrice}`.
 * 4. `<`, `>`, and `&` inside JSON snapshots are Unicode-escaped (`\u003c`, `\u003e`, `\u0026`)
 *    so user input like `</genui_state_snapshots>` can NEVER break out of the XML block.
 */
export function buildModelMessages(
  messages: ChatMessage[],
  stateSnapshots: StateSnapshotMap = {},
  options: BuildModelMessagesOptions = {},
): Array<{ role: "system" | "user" | "assistant"; content: string }> {
  const mergedSnapshots: StateSnapshotMap = {};
  const mergedBindings: Record<string, Record<string, unknown>> = {};

  const sanitizeSnapshotRecord = (raw: Record<string, unknown>): Record<string, unknown> => {
    const dirtyMeta = !options.includeUnmodifiedDefaults ? STATE_DIRTY_META.get(raw) : undefined;
    const clean: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(raw)) {
      if (k.startsWith("__iui_")) continue;
      if (dirtyMeta && !dirtyMeta.has(k)) continue;
      if (!options.allowSensitiveKeyNames && SENSITIVE_KEY_NAME_RE.test(k)) continue;
      clean[k] = v;
    }
    return clean;
  };

  for (const msg of messages) {
    if (msg.role === "assistant" && msg.id) {
      if (msg.viewState && Object.keys(msg.viewState).length) {
        const clean = sanitizeSnapshotRecord(msg.viewState);
        if (Object.keys(clean).length) mergedSnapshots[msg.id] = clean;
      }
      if (msg.bindings && Object.keys(msg.bindings).length) {
        mergedBindings[msg.id] = msg.bindings;
      }
    }
  }
  for (const [id, state] of Object.entries(stateSnapshots)) {
    if (state && typeof state === "object") {
      const clean = sanitizeSnapshotRecord(state);
      if (Object.keys(clean).length) mergedSnapshots[id] = clean;
      else delete mergedSnapshots[id];
    }
  }
  for (const [id, b] of Object.entries(options.bindingSnapshots ?? {})) {
    if (b && Object.keys(b).length) mergedBindings[id] = b;
  }

  const out = messages.map(({ role, content }) => ({
    role,
    content: stripInlineStateBlock(content),
  }));

  const appendedBlocks: string[] = [];
  if (Object.keys(mergedBindings).length) {
    appendedBlocks.push(
      `<genui_binding_facts>\n${escapeJsonForXmlTag(mergedBindings)}\n</genui_binding_facts>`,
    );
  }
  if (Object.keys(mergedSnapshots).length) {
    appendedBlocks.push(
      `<genui_state_snapshots>\n${escapeJsonForXmlTag(mergedSnapshots)}\n</genui_state_snapshots>`,
    );
  }

  if (appendedBlocks.length) {
    const lastUserIdx = findLastIndex(out, (m) => m.role === "user");
    if (lastUserIdx >= 0) {
      out[lastUserIdx] = {
        ...out[lastUserIdx],
        content: `${out[lastUserIdx].content}\n\n${appendedBlocks.join("\n\n")}`,
      };
    }
  }

  return out;
}

function escapeJsonForXmlTag(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026");
}

function stripInlineStateBlock(content: string): string {
  for (const marker of ["\n]]>kinetui:state", "\n]]>intelligent-ui:state"]) {
    const idx = content.indexOf(marker);
    if (idx >= 0) return content.slice(0, idx);
  }
  return content;
}

function findLastIndex<T>(arr: T[], pred: (item: T) => boolean): number {
  for (let i = arr.length - 1; i >= 0; i -= 1) {
    if (pred(arr[i])) return i;
  }
  return -1;
}

function describeShape(value: unknown, depth = 0): string {
  if (depth > 3) return JSON.stringify(typeof value);
  if (value == null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) {
    if (!value.length) return "[]";
    return `[${describeShape(value[0], depth + 1)}${value.length > 1 ? `, /* ...total ${value.length} items */` : ""}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>).slice(0, 12);
  const inner = entries
    .map(([k, v]) => `${JSON.stringify(k)}: ${describeShape(v, depth + 1)}`)
    .join(", ");
  return `{ ${inner} }`;
}
