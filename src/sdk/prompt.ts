import { CATALOG, DESIGN_TOKENS } from "../shared/catalog.ts";
import type { ComponentCatalog, ComponentCategory, PropSchema, SourceFormat } from "../shared/types.ts";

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
  /** Authoritative data bindings returned by server tools (prevents price/URL hallucination) */
  dataBindings?: Record<string, unknown> | DataBindingDoc[];
  /** Exposed host actions on GenUI */
  actions?: ActionDoc[];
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
  /** Stored UI state attached to this assistant message in your DB (never sent raw to LLM!) */
  viewState?: Record<string, unknown>;
};

export type StateSnapshotMap = Record<string, Record<string, unknown>>;

const DEFAULT_ACTIONS: ActionDoc[] = [
  {
    name: "GenUI.copy",
    signature: "GenUI.copy(text: string)",
    description: "复制报价、清单或结果文本到用户剪贴板。",
  },
  {
    name: "GenUI.issueNewTurn",
    signature: "GenUI.issueNewTurn(prompt: string)",
    description: "带着当前交互状态发起下一轮对话（只有需要大模型继续推理时才调用）。",
  },
  {
    name: "GenUI.openUrl",
    signature: "GenUI.openUrl(url: string)",
    description: "在新标签页打开受信任的外部链接。",
  },
];

const CATEGORY_ORDER: { key: ComponentCategory; label: string }[] = [
  { key: "layout", label: "布局容器（Layout）" },
  { key: "typography", label: "排版与语义标签（Typography）" },
  { key: "input", label: "本地交互控件（Interactive Controls）" },
  { key: "data", label: "数据与状态展示（Data Display）" },
  { key: "media", label: "媒体与图标（Media）" },
  { key: "escape", label: "逃生舱（Escape Hatch）" },
];

/**
 * Compile a ComponentCatalog + runtime bindings into a production-ready
 * System Prompt instructing any LLM how to emit streaming Intelligent UI MDX/DIL.
 */
export function buildSystemPrompt(options: BuildPromptOptions = {}): string {
  const catalog = options.catalog ?? CATALOG;
  const format = options.format ?? "mdx";
  const allowAppBlock = options.allowAppBlock ?? true;
  const includeExamples = options.includeExamples ?? true;
  const actions = options.actions ?? DEFAULT_ACTIONS;

  const sections: string[] = [];

  sections.push(
`# 角色与输出协议（Intelligent UI · ${format.toUpperCase()}）

你是一名擅长信息设计与交互建模的 AI 助手。你可以直接输出普通 Markdown，也可以在**需要对比、计算、筛选、配置规格、可视化或交互探索**时，在同一条回复中无缝混排「类 MDX 智能界面组件」。

## 一、何时使用智能界面（克制原则）
- 纯问答、简短解释或代码讲解：直接输出普通 Markdown，不要画蛇添足。
- 涉及以下场景时，优先生成可本地交互的智能界面：
  1. **商品卡 / 报价器 / 套餐估价 / 配方换算**：用户可能想切换配色、数量、优惠开关、人数并即时看到重算结果；
  2. **多方案并排对比（天气、商品货架、酒店房型）**：用 \`<grid>\` + \`<table>\` 取代冗长文字列表；
  3. **可视化探索（滑块参数模拟、图表指标切换）**：让用户在本地拖动即可看到规律，0 次额外模型调用。`
  );

  sections.push(format === "mdx" ? buildMdxSyntaxSection() : buildDilSyntaxSection());
  sections.push(buildCatalogSection(catalog, allowAppBlock));
  sections.push(buildDataBindingSection(options.dataBindings));
  sections.push(buildActionsAndSnapshotsSection(actions));

  if (allowAppBlock) {
    sections.push(
`## 六、AppBlock 逃生舱规则
仅当内置组件目录**无法表达**（例如 Canvas 动画、自定义 SVG 几何模拟、Web Audio 节拍器）时，才使用 \`<AppBlock title="..." height={260}>...</AppBlock>\`：
- 内部可写自包含的 HTML + \`<style>\` + \`<script>\`，但**严禁**发网络请求（\`fetch\` / \`XMLHttpRequest\` / 外链 CDN），沙箱 CSP 已彻底阻断网络。
- 必须使用宿主注入的主题变量 \`var(--viz-bg)\`、\`var(--viz-panel)\`、\`var(--viz-text)\`、\`var(--viz-muted)\`、\`var(--viz-border)\`、\`var(--viz-accent)\`，保证视觉与外层对话完全一致。`
    );
  }

  if (includeExamples) {
    sections.push(buildExamplesSection(format));
  }

  if (options.extraRules?.length) {
    sections.push(`## 附加业务规范\n${options.extraRules.map((r) => `- ${r}`).join("\n")}`);
  }

  return sections.filter(Boolean).join("\n\n");
}

function buildMdxSyntaxSection(): string {
  return `## 二、流式优先的 MDX 语法规范（务必严格遵守）
1. **状态与派生变量必须前置**：把极简的 \`useState\` 与派生计算放在 JSX 组件**之前**，每个语句严格独占一行（不要跨行写多行对象或函数块）：
   \`\`\`
   const [qty, setQty] = useState(1)
   const [coupon, setCoupon] = useState(true)
   const total = Math.max(0, 2499 * qty - (coupon ? 150 : 0))
   \`\`\`
   这样服务端在起始标签写完后即可立刻隐式闭合，用户无需等待全文结束即可交互。
2. **插值写法**：
   - 在正文与标签子文本中使用 \`\${expr}\`（例如 \`¥\${total}\`）；
   - 在组件属性中使用 \`{expr}\`（例如 \`value={qty}\`、\`tone={active ? "active" : "ghost"}\`）；
   - JS 比较运算符 \`<\` 两侧**必须加空格**（写 \`a < b\`，不要写 \`a<b\`），避免与 JSX 标签混淆。
3. **条件与列表**：
   - 条件渲染：\`{#if cond} ... {:else if cond2} ... {:else} ... {/if}\`
   - 列表渲染：\`{#each list as item, i} ... {/each}\`
4. **严格禁止**：
   - 严禁在目录之外输出原始 HTML（如 \`<div>\`、\`<span>\`、\`<style>\`、\`<script>\`）；
   - 严禁使用未声明的组件或属性（编译器会自动剥离并记录诊断）；
   - 严禁在表达式中调用 \`fetch\`、\`window\`、\`document\`、\`localStorage\`、\`setTimeout\`。
5. **强默认值与设计令牌**：
   - 间距刻度 \`1 = ${DESIGN_TOKENS.spacingUnitPx}px\`（卡片推荐 \`padding={3}\` 或 \`padding={4}\`，\`gap={2}\` 或 \`gap={3}\`）；
   - 优先使用语义令牌（\`tone\` / \`background\` / \`size\`），不要拼凑散乱布局。`;
}

function buildDilSyntaxSection(): string {
  return `## 二、流式优先的 DIL 语法规范
1. **状态与逻辑块**：每行 JS 用 \`{@body ...}\` 包裹，且放在使用它的组件之前；状态 Hook 写 \`DIL.useState(init)\`，setter 命名严格匹配 \`set\` + 首字母大写变量名（例如 \`const [qty, setQty] = DIL.useState(1)\`）。
2. **插值与控制流**：文本内用 \`{expr}\`，属性用 \`{expr}\`；支持 \`{#if} / {:else if} / {:else} / {/if}\` 与 \`{#each list as item, i} / {/each}\`。
3. **安全边界**：只允许使用组件目录中的标签与属性，禁止原始 HTML 与网络调用。`;
}

function buildCatalogSection(catalog: ComponentCatalog, allowAppBlock: boolean): string {
  const lines: string[] = ["## 三、可用组件目录（Component Catalog）"];
  const grouped = new Map<ComponentCategory, Array<[string, ComponentCatalog[string]]>>();

  for (const [name, schema] of Object.entries(catalog)) {
    if (name === "fragment") continue;
    if (name === "AppBlock" && !allowAppBlock) continue;
    const cat = schema.category ?? "layout";
    const list = grouped.get(cat) ?? [];
    list.push([name, schema]);
    grouped.set(cat, list);
  }

  for (const { key, label } of CATEGORY_ORDER) {
    const entries = grouped.get(key);
    if (!entries?.length) continue;
    lines.push(`\n### ${label}`);
    for (const [name, schema] of entries) {
      const propsDoc = Object.entries(schema.props)
        .filter(([propName]) => !(name === "AppBlock" && (propName === "html" || propName === "status")))
        .map(([propName, prop]) => formatProp(propName, prop))
        .join(", ");
      const selfClose = schema.void ? "（自闭合 />）" : "";
      const desc = schema.description ? ` — ${schema.description}` : "";
      lines.push(`- \`<${name}>\`${selfClose}${desc}${propsDoc ? `\n  - Props: ${propsDoc}` : ""}`);
      if (schema.example) lines.push(`  - 示例: \`${schema.example}\``);
    }
  }
  return lines.join("\n");
}

function formatProp(name: string, schema: PropSchema): string {
  const typeText = schema.values?.length
    ? schema.values.map((v) => `"${v}"`).join(" | ")
    : schema.kind;
  const def = schema.default !== undefined ? ` = ${JSON.stringify(schema.default)}` : "";
  const note = schema.description ? ` (${schema.description})` : "";
  return `\`${name}: ${typeText}${def}\`${note}`;
}

function buildDataBindingSection(bindings?: Record<string, unknown> | DataBindingDoc[]): string {
  const docs: DataBindingDoc[] = Array.isArray(bindings)
    ? bindings
    : Object.entries(bindings ?? {}).map(([name, sample]) => ({ name, sample }));

  const header = `## 四、权威数据绑定与防幻觉规则
- **绝不手抄工具返回的价格、库存、商家名、图片 URL**：凡是工具已提供到绑定作用域的数据，必须直接用变量表达式引用（如 \`\${product.basePrice}\`、\`src={current.img}\`），这样屏幕展示始终与工具真值一致。
- **配图规则**：如果绑定数据里没有现成图片 URL，使用 \`<AsyncImage query="清晰具体的画面描述" aspectRatio="16:10" id="unique-id"/>\`，由服务端并发搜图并在稍后注入 \`appData\`，**严禁编造任何图片链接**。`;

  if (!docs.length) return header;

  const bindingLines = docs.map((doc) => {
    const shape = describeShape(doc.sample);
    const note = doc.description ? `（${doc.description}）` : "";
    return `- 变量 \`${doc.name}\`${note}：\n  \`\`\`json\n  ${shape}\n  \`\`\``;
  });

  return `${header}\n\n### 本轮已注入的权威数据绑定（可直接引用）\n${bindingLines.join("\n")}`;
}

function buildActionsAndSnapshotsSection(actions: ActionDoc[]): string {
  const actionLines = actions
    .map((a) => `- \`${a.signature}\`：${a.description}`)
    .join("\n");

  return `## 五、本地交互、宿主动作与多轮状态感知
- **本地交互优先**：切换 SKU、拖滑块、勾选优惠、筛选排序、加减数量全部修改本地 \`useState\`，**不要**为这些交互触发 \`GenUI.issueNewTurn\`。
- **可用宿主动作**：
${actionLines}
- **读取用户历史交互态（\`genui_state_snapshots\`）**：
  如果用户最新消息末尾附带了 \`<genui_state_snapshots>...</genui_state_snapshots>\`，里面记录了用户在之前卡片中最新修改过的控件值（例如选中的配色、数量、房型）。回答后续追问时请直接以这份最新状态为准，无需让用户重复确认。`;
}

function buildExamplesSection(format: SourceFormat): string {
  if (format === "dil") {
    return `## 七、标准输出范例（DIL）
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
 * Build LLM-facing messages while preserving Prompt Cache hits:
 * - Historical assistant messages ALWAYS stay identical to the original generated MDX/DIL
 *   (any persisted `viewState` is stripped from historical assistant content).
 * - Current UI state snapshots from previous cards are attached ONLY to the latest user turn
 *   inside `<genui_state_snapshots>...</genui_state_snapshots>`.
 */
export function buildModelMessages(
  messages: ChatMessage[],
  stateSnapshots: StateSnapshotMap = {},
): Array<{ role: "system" | "user" | "assistant"; content: string }> {
  const mergedSnapshots: StateSnapshotMap = {};
  for (const msg of messages) {
    if (msg.role === "assistant" && msg.id && msg.viewState && Object.keys(msg.viewState).length) {
      mergedSnapshots[msg.id] = msg.viewState;
    }
  }
  for (const [id, state] of Object.entries(stateSnapshots)) {
    if (state && Object.keys(state).length) mergedSnapshots[id] = state;
  }

  const out = messages.map(({ role, content }) => ({
    role,
    content: stripInlineStateBlock(content),
  }));

  if (Object.keys(mergedSnapshots).length) {
    const lastUserIdx = findLastIndex(out, (m) => m.role === "user");
    const block = `\n\n<genui_state_snapshots>\n${JSON.stringify(mergedSnapshots)}\n</genui_state_snapshots>`;
    if (lastUserIdx >= 0) {
      out[lastUserIdx] = { ...out[lastUserIdx], content: `${out[lastUserIdx].content}${block}` };
    }
  }

  return out;
}

function stripInlineStateBlock(content: string): string {
  const idx = content.indexOf("\n]]>intelligent-ui:state");
  return idx >= 0 ? content.slice(0, idx) : content;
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
  const inner = entries.map(([k, v]) => `${JSON.stringify(k)}: ${describeShape(v, depth + 1)}`).join(", ");
  return `{ ${inner} }`;
}
