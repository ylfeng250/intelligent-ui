/**
 * Industry-Aligned Generative UI Benchmark Suite (scripts/eval-benchmark.ts)
 *
 * Aligns evaluation dimensions with Google A2UI (`a2ui/eval`), Vercel `json-render`
 * (`validateSpec` / `autoFixSpec`), and Thesys OpenUI (`openui.com` 46-brief benchmark):
 *
 * 1. Token Efficiency: Exact LLM `completion_tokens` on canonical briefs (`contact-form`,
 *    `dashboard`, `simple-table`, `pricing-calc`, etc.)
 * 2. Structural Validity (`pass@1` & A2UI-style `pass@2` with 1 validation retry)
 * 3. Blank Screen Rate (OpenUI metric: visible rendered nodes === 0)
 * 4. Mid-Stream Chunk Resilience (24-char chunk replay through `createStreamCompiler` + `createRuntime`)
 * 5. Local Interactivity Health (dispatching real `onClick` / `onChange` handlers with 0 model calls)
 */
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { CATALOG } from "../src/shared/catalog.ts";
import { buildSystemPrompt } from "../src/sdk/prompt.ts";
import { createStreamCompiler } from "../src/sdk/server.ts";
import { autoFixMdx, formatValidationFeedback, validateMdx } from "../src/sdk/validate.ts";
import { createRuntime } from "../src/runtime/runtime.ts";

type Brief = {
  id: string;
  name: string;
  group: "canonical" | "complex" | "restraint";
  prompt: string;
  expectInteractive: boolean;
};

const BRIEFS: Brief[] = [
  {
    id: "contact-form",
    name: "联系我们表单",
    group: "canonical",
    expectInteractive: true,
    prompt: "做一个简洁的联系我们表单卡片：包含姓名、邮箱、咨询主题下拉框、留言多行文本框和提交按钮，实时提示是否已填完必填项。",
  },
  {
    id: "simple-table",
    name: "云服务套餐对比表",
    group: "canonical",
    expectInteractive: true,
    prompt: "做一个云主机 3 档套餐（基础版 / 专业版 / 企业版）的参数对比卡片，用表格对比 CPU、内存、带宽、月费，支持切换按月/按年付费（年付 8 折）。",
  },
  {
    id: "dashboard",
    name: "季度营收仪表盘",
    group: "canonical",
    expectInteractive: true,
    prompt: "做一个 Q1-Q4 季度运营分析仪表盘：顶部 3 个 KPI 指标卡（总营收、活跃用户、留存率），中间支持切换查看「营收 / 订单量」的柱状图，底部附季度明细表。",
  },
  {
    id: "chart-with-data",
    name: "月度开销图表",
    group: "canonical",
    expectInteractive: true,
    prompt: "做一个个人月度消费结构图表卡片：支持按「全部 / 必需开销 / 弹性开销」筛选按钮，并用柱状图和总支出指标展示餐饮、房租、交通、娱乐、学习的金额。",
  },
  {
    id: "pricing-calc",
    name: "SaaS 团队报价计算器",
    group: "complex",
    expectInteractive: true,
    prompt: "做一个 SaaS 团队协作工具报价计算器：人数滑块（5~100人）、按月/按年开关（年付 8 折）、专业版/企业版切换，实时显示月费与年省金额。",
  },
  {
    id: "product-card",
    name: "电商 SKU 商品卡",
    group: "complex",
    expectInteractive: true,
    prompt: "做一个无线降噪耳机商品卡（原价 ¥2999，现价 ¥2499）：支持切换曜夜黑/铂金银/暖砂金（+¥100）配色、调整数量、开关 ¥150 补贴券和 ¥199 延保，实时计算到手价和立省金额。",
  },
  {
    id: "hotel-booking",
    name: "酒店预订卡",
    group: "complex",
    expectInteractive: true,
    prompt: "做一个京都温泉旅馆预订卡：带选项卡（预订配置 / 费用明细）、入住日期选择、入住晚数滑块（1~5晚）、多选偏好芯片（含早餐/机场接送），以及退改政策弹窗。",
  },
  {
    id: "settings-panel",
    name: "通知与隐私设置",
    group: "canonical",
    expectInteractive: true,
    prompt: "做一个账号通知与隐私设置卡片：包含邮件通知、短信提醒、周报摘要 3 个开关，语言下拉选择，以及保存状态反馈。",
  },
  {
    id: "order-checkout",
    name: "订单结算摘要卡",
    group: "complex",
    expectInteractive: true,
    prompt: "做一个订单结算摘要卡（商品总价 ¥1280）：支持选择顺丰标准（免费）/ 极速达（+¥25）、多选发票与礼品包装、开关满减券（-¥100），实时计算实付总额。",
  },
  {
    id: "kanban-checklist",
    name: "上线前核对清单",
    group: "complex",
    expectInteractive: true,
    prompt: "做一个发版上线前核对清单：用 Tabs 分「代码检查 / 监控告警」两组，每组 3 个复选框，顶部实时显示已完成数量和进度条。",
  },
  {
    id: "weather-compare",
    name: "双城天气对比卡",
    group: "canonical",
    expectInteractive: false,
    prompt: "做一个杭州与成都本周末天气的并排双栏对比卡片，包含气温、天气状况、降雨概率和穿衣建议。",
  },
  {
    id: "plain-qa-restraint",
    name: "纯问答克制测试",
    group: "restraint",
    expectInteractive: false,
    prompt: "用两句话解释 HTTPS 为什么比 HTTP 更安全。",
  },
];

const EXTRA_RULES = [
  "直接输出 Markdown 正文和组件标签，绝对不要用 ```mdx 或 ``` 代码块包裹整个回复。",
  "所有 `const [x, setX] = useState(...)` 与派生 `const` 变量必须严格单行写在最前面（在任何 JSX 组件标签之前），不要跨行书写对象或函数。",
  "保持回复紧凑精炼，直接解决用户需求，避免冗余修饰。",
  "纯事实问答直接输出简短 Markdown，不要画多余控件。",
];

const apiKey = process.env.DEEPSEEK_API_KEY;
if (!apiKey) {
  console.error("DEEPSEEK_API_KEY is required.");
  process.exit(1);
}
const baseUrl = (process.env.DEEPSEEK_BASE_URL || "https://api.deepseek.com").replace(/\/$/, "");
const model = process.env.EVAL_MODEL || "deepseek-flash";
const enableThinking = process.env.EVAL_THINKING === "1";

const systemPrompt = buildSystemPrompt({
  catalog: CATALOG,
  format: "mdx",
  allowAppBlock: true,
  includeExamples: true,
  extraRules: EXTRA_RULES,
});

async function generateOnce(messages: Array<{ role: string; content: string }>) {
  const t0 = performance.now();
  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      messages,
      temperature: 0.2,
      thinking: { type: enableThinking ? "enabled" : "disabled" },
    }),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const json = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
  };
  const fixed = autoFixMdx(json.choices?.[0]?.message?.content ?? "", { format: "mdx" });
  return {
    ms: Math.round(performance.now() - t0),
    content: fixed.source,
    completionTokens: json.usage?.completion_tokens ?? 0,
    promptTokens: json.usage?.prompt_tokens ?? 0,
  };
}

async function evaluateMdx(source: string, brief: Brief) {
  const compiler = createStreamCompiler({ format: "mdx", wireMode: "compile", catalog: CATALOG });
  let streamCrashes = 0;
  let compileMsSum = 0;
  let compileCalls = 0;
  let finalCompiled: { code?: string; constants?: Record<string, string>; appData?: unknown; diagnostics?: Array<{ code: string; message: string }> } | null = null;

  const created = new Set<string>();
  const nodeTypes = new Map<number, string>();
  const handlers: Array<{ type: string; prop: string; fnId: number }> = [];
  let visibleNodes = 0;
  let finalRuntimeErrs: string[] = [];

  // Phase 1: Mid-stream 24-char chunk resilience test (json-render / OpenUI style)
  const streamRt = createRuntime({
    onOps() {},
    onAction() {},
    onError() {
      streamCrashes += 1;
    },
  });

  const CHUNK = 24;
  for (let i = 0; i < source.length; i += CHUNK) {
    const ev = compiler.push(source.slice(i, i + CHUNK));
    if (!ev) continue;
    if (typeof ev.meta?.compileMs === "number") {
      compileMsSum += ev.meta.compileMs;
      compileCalls += 1;
    }
    if (ev.compiled?.code && ev.kind !== "incomplete") {
      finalCompiled = ev.compiled;
      if (ev.kind === "text" || ev.kind === "data") {
        streamRt.updateData(ev.compiled.constants ?? {}, ev.compiled.appData);
      } else {
        streamRt.load(ev.compiled.code, ev.compiled.constants ?? {}, ev.compiled.appData);
      }
    }
  }
  const tails = await compiler.finish();
  const doneEv = tails.at(-1);
  if (doneEv?.compiled) finalCompiled = doneEv.compiled;

  // Phase 2: Clean final render + structural / blank-screen / interactive check
  const finalRt = createRuntime({
    onOps(ops) {
      for (const op of ops) {
        if (op.op === "CREATE") {
          created.add(op.type);
          nodeTypes.set(op.id, op.type);
          if (op.type !== "fragment") visibleNodes += 1;
        }
        if (op.op === "SET" && op.props) {
          for (const [k, v] of Object.entries(op.props)) {
            if (v && typeof v === "object" && "__fn" in v) {
              handlers.push({ type: nodeTypes.get(op.id) ?? "", prop: k, fnId: (v as { __fn: number }).__fn });
            }
          }
        }
      }
    },
    onAction() {},
    onError(e) {
      finalRuntimeErrs.push(e);
    },
  });

  const loaded = finalCompiled?.code
    ? finalRt.load(finalCompiled.code, finalCompiled.constants ?? {}, finalCompiled.appData as never)
    : false;

  const validation = validateMdx(source, { format: "mdx", catalog: CATALOG });
  const diagnostics = finalCompiled?.diagnostics ?? [];
  const blankScreen = !loaded || visibleNodes === 0;

  // Phase 3: Local interactive dispatch test
  let interactiveTested = false;
  let interactiveChanged = false;
  let interactiveErrs = 0;
  if (brief.expectInteractive && handlers.length) {
    const before = JSON.stringify(finalRt.getState());
    const errBefore = finalRuntimeErrs.length;
    // Try up to 3 handlers to find one that mutates state (e.g., 2nd button if 1st is already active)
    for (const h of handlers.slice(0, 6)) {
      interactiveTested = true;
      const args =
        h.type === "input" ? ["Alice"]
        : h.type === "slider" ? [25]
        : h.type === "switch" || h.type === "checkbox" ? [true]
        : h.type === "datetime" ? ["2026-12-31"]
        : h.type === "select" || h.type === "tabs" ? []
        : [];
      if (h.type === "select" || h.type === "tabs" || h.type === "choices") continue;
      finalRt.dispatch(h.fnId, args);
      if (JSON.stringify(finalRt.getState()) !== before) {
        interactiveChanged = true;
        break;
      }
    }
    interactiveErrs = finalRuntimeErrs.length - errBefore;
  }

  const interactiveTags = ["slider", "button", "switch", "checkbox", "tabs", "input", "select", "choices", "datetime", "AppBlock"];
  const hasInteractiveWidget = interactiveTags.some((t) => created.has(t));
  const restraintOk = brief.group === "restraint" ? !hasInteractiveWidget : true;

  const strictPass =
    validation.ok &&
    !blankScreen &&
    diagnostics.length === 0 &&
    finalRuntimeErrs.length === 0 &&
    interactiveErrs === 0 &&
    restraintOk;

  const renderablePass =
    !blankScreen &&
    finalRuntimeErrs.length === 0 &&
    restraintOk;

  return {
    strictPass,
    renderablePass,
    blankScreen,
    validation,
    diagnostics: [
      ...validation.issues.map((i) => `${i.code}:${i.message}`),
      ...diagnostics.map((d) => `${d.code}:${d.message}`),
    ],
    finalRuntimeErrs,
    streamCrashes,
    visibleNodes,
    stateKeys: Object.keys(finalRt.getState()),
    interactiveTested,
    interactiveChanged,
    restraintOk,
    avgCompileMs: compileCalls ? Number((compileMsSum / compileCalls).toFixed(2)) : 0,
  };
}

type EvalRow = {
  id: string;
  name: string;
  group: string;
  ms: number;
  completionTokens: number;
  chars: number;
  passAt1Strict: boolean;
  passAt1Renderable: boolean;
  passAt2Strict: boolean;
  retriesUsed: number;
  blankScreen: boolean;
  streamCrashes: number;
  diagnostics: string[];
  finalRuntimeErrs: string[];
  stateKeys: string[];
  interactiveChanged: boolean;
  avgCompileMs: number;
};

const rows: EvalRow[] = [];

for (const brief of BRIEFS) {
  const baseMsgs = [
    { role: "system", content: systemPrompt },
    { role: "user", content: brief.prompt },
  ];
  const run1 = await generateOnce(baseMsgs);
  const eval1 = await evaluateMdx(run1.content, brief);

  let passAt2Strict = eval1.strictPass;
  let retriesUsed = 0;

  // A2UI-style max_validation_retries = 1 if strictPass failed
  if (!eval1.strictPass) {
    retriesUsed = 1;
    const feedback = [
      formatValidationFeedback(eval1.validation),
      ...eval1.finalRuntimeErrs.map((e) => `- [runtime] ${e}`),
    ].filter(Boolean).join("\n");
    const run2 = await generateOnce([
      ...baseMsgs,
      { role: "assistant", content: run1.content },
      { role: "user", content: feedback || "上一次生成存在校验问题，请修复并只输出修正后的完整回复。" },
    ]);
    const eval2 = await evaluateMdx(run2.content, brief);
    passAt2Strict = eval2.strictPass;
  }

  rows.push({
    id: brief.id,
    name: brief.name,
    group: brief.group,
    ms: run1.ms,
    completionTokens: run1.completionTokens,
    chars: run1.content.length,
    passAt1Strict: eval1.strictPass,
    passAt1Renderable: eval1.renderablePass,
    passAt2Strict,
    retriesUsed,
    blankScreen: eval1.blankScreen,
    streamCrashes: eval1.streamCrashes,
    diagnostics: eval1.diagnostics,
    finalRuntimeErrs: eval1.finalRuntimeErrs,
    stateKeys: eval1.stateKeys,
    interactiveChanged: eval1.interactiveChanged,
    avgCompileMs: eval1.avgCompileMs,
  });
}

const total = rows.length;
const summary = {
  model,
  thinking: enableThinking,
  totalBriefs: total,
  passAt1StrictRate: Number(((rows.filter((r) => r.passAt1Strict).length / total) * 100).toFixed(1)),
  passAt1RenderableRate: Number(((rows.filter((r) => r.passAt1Renderable).length / total) * 100).toFixed(1)),
  passAt2StrictRate: Number(((rows.filter((r) => r.passAt2Strict).length / total) * 100).toFixed(1)),
  blankScreens: rows.filter((r) => r.blankScreen).length,
  totalStreamCrashes: rows.reduce((s, r) => s + r.streamCrashes, 0),
  totalCompletionTokens: rows.reduce((s, r) => s + r.completionTokens, 0),
  avgCompletionTokens: Math.round(rows.reduce((s, r) => s + r.completionTokens, 0) / total),
  avgLatencyMs: Math.round(rows.reduce((s, r) => s + r.ms, 0) / total),
  avgCompileMs: Number((rows.reduce((s, r) => s + r.avgCompileMs, 0) / total).toFixed(2)),
  canonicalTokens: {
    contactForm: rows.find((r) => r.id === "contact-form")?.completionTokens ?? null,
    dashboard: rows.find((r) => r.id === "dashboard")?.completionTokens ?? null,
    simpleTable: rows.find((r) => r.id === "simple-table")?.completionTokens ?? null,
    chartWithData: rows.find((r) => r.id === "chart-with-data")?.completionTokens ?? null,
  },
};

const report = { timestamp: new Date().toISOString(), summary, rows };
const outPath = resolve("artifacts/eval-benchmark.json");
writeFileSync(outPath, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
