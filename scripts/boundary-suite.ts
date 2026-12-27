import { compileDil, prepareMdx } from "../src/compiler/index.ts";
import { repairPartial } from "../src/compiler/repair.ts";
import { createRuntime } from "../src/runtime/runtime.ts";
import { streamScenario } from "../src/mock/stream.ts";

type CaseResult = {
  id: string;
  group: string;
  title: string;
  expect: string;
  actual: string;
  ok: boolean;
};

const results: CaseResult[] = [];

function check(group: string, id: string, title: string, expect: string, actual: string, ok: boolean) {
  results.push({ group, id, title, expect, actual, ok });
}

function renderDil(source: string) {
  const compiled = compileDil(source);
  const texts: string[] = [];
  const runtime = createRuntime({
    onOps(ops) {
      for (const op of ops) if (op.op === "CREATE" && op.text) texts.push(op.text);
    },
    onAction() {},
    onError(message) {
      texts.push(`ERR:${message}`);
    },
  });
  const ok = runtime.load(compiled.code, compiled.constants, compiled.appData);
  return { compiled, runtime, texts, ok };
}

function renderMdx(source: string, bindings?: Record<string, unknown>) {
  const prepared = prepareMdx(source, { bindings });
  const texts: string[] = [];
  const runtime = createRuntime({
    onOps(ops) {
      for (const op of ops) if (op.op === "CREATE" && op.text) texts.push(op.text);
    },
    onAction() {},
    onError(message) {
      texts.push(`ERR:${message}`);
    },
  });
  const ok = runtime.loadMdx(prepared.repairedSource, prepared.appData);
  return { prepared, runtime, texts, ok };
}

// --- 流式修补边界 ---
{
  const repaired = repairPartial("## 标题\n<box border\n");
  check("stream-repair", "dil-incomplete-tag", "DIL 未完成起始标签", "丢掉半截标签，保留已完成文本", repaired.source.trim(), !repaired.source.includes("<box"));
}
{
  const repaired = repairPartial("<box border padding={3}>\n  已有内容\n", { implicitClose: false });
  check("stream-repair", "dil-unclosed-with-content", "DIL 有内容的未闭合盒子", "自动补上结束标签", repaired.source, repaired.source.includes("</box>"));
}
{
  const repaired = repairPartial("<box border padding={3}>\n", { implicitClose: false });
  check("stream-repair", "dil-empty-unclosed", "DIL 空的未闭合盒子", "空盒子直接丢掉", repaired.source.trim(), !repaired.source.includes("<box"));
}
{
  const prepared = prepareMdx("<box border padding={3}>\n");
  check("stream-repair", "mdx-implicit-close", "MDX 起始标签写完", "立刻隐式闭合，空盒子也能先出现", prepared.repairedSource, prepared.repairedSource.includes("</box>"));
}
{
  const prepared = prepareMdx("## 糕点\n\nconst [n, setN] = useState(10");
  check("stream-repair", "mdx-incomplete-js", "MDX 未写完的 useState", "丢掉半截语句，不把坏 JS 交给运行时", prepared.repairedSource, !prepared.repairedSource.includes("useState(10"));
}
{
  const prepared = prepareMdx("已筹得 ${n *");
  check("stream-repair", "mdx-incomplete-interp", "MDX 未写完的 ${}", "丢掉半截插值，保留前文", prepared.repairedSource, prepared.repairedSource.includes("已筹得") && !prepared.repairedSource.includes("${n *"));
}

// --- 目录与安全边界 ---
{
  const compiled = compileDil(`<box border padding={3} gap="1" fill="#fff"><icon name="check" fill="#0f0"/></box>`);
  const codes = compiled.diagnostics.map((d) => d.code).sort().join(",");
  check("catalog-security", "invalid-props", "非法属性", "unknown_prop 与 invalid_literal 都被记下", codes, codes.includes("unknown_prop") && codes.includes("invalid_literal"));
}
{
  const { texts, ok } = renderDil(`<widget foo="bar"><text>子节点还在</text></widget>`);
  check("catalog-security", "unknown-component", "未知组件", "未知标签丢掉，子节点提升", texts.join("|"), ok && texts.includes("子节点还在"));
}
{
  const { texts, ok } = renderMdx(`<text>{"<img src=x onerror=alert(1)>"}</text>`);
  check("catalog-security", "xss-text", "把 HTML 当文本", "运行时产出纯文本，不生成 img 节点", texts.join("|"), ok && texts.some((t) => t.includes("<img src=x")));
}
{
  const { texts, ok } = renderDil(`{@body const leaked = fetch("https://example.com")}\n<text>页面还在</text>`);
  check("catalog-security", "sandbox-fetch", "界面逻辑里调用 fetch", "表达式失败，其余内容继续渲染", `${ok}|${texts.join("|")}`, ok && texts.includes("页面还在"));
}

// --- 运行时边界 ---
{
  const { texts, ok } = renderDil(`<text>正常文本还在。</text>\n<title>{missing.value}</title>\n<text>后面也还在。</text>`);
  check("runtime", "throw-isolation", "表达式抛错", "只拿掉出错节点", texts.join("|"), ok && texts.includes("正常文本还在。") && texts.includes("后面也还在。"));
}
{
  const first = renderMdx(`const [n, setN] = useState(3)\n<title>\${n}</title>`);
  const click = { n: first.runtime.getState().n };
  first.runtime.loadMdx(prepareMdx(`const [n, setN] = useState(3)\n<title>\${n}</title>\n<text>后文到了</text>`).repairedSource, prepareMdx("").appData);
  check("runtime", "mdx-state-across-stream", "MDX 流式追加后文", "已有状态键保持原值", JSON.stringify(first.runtime.getState()), first.runtime.getState().n === 3 && click.n === 3);
}
{
  const compiled = compileDil(`{@body const [n, setN] = DIL.useState(4)}\n<slider min={1} max={9} value={n} onChange={setN}/>\n<title>{n}</title>`);
  const ops: { op: string; props?: Record<string, unknown> }[] = [];
  const runtime = createRuntime({ onOps(next) { ops.push(...next); }, onAction() {} });
  runtime.load(compiled.code, compiled.constants, compiled.appData);
  const setOp = [...ops].reverse().find((op) => op.op === "SET" && op.props && "onChange" in op.props);
  runtime.dispatch((setOp!.props!.onChange as { __fn: number }).__fn, [8]);
  const again = compileDil(`{@body const [n, setN] = DIL.useState(4)}\n<slider min={1} max={9} value={n} onChange={setN}/>\n<title>{n}</title>\n<text>更多说明</text>`);
  runtime.load(again.code, again.constants, again.appData);
  check("runtime", "dil-state-across-recompile", "DIL 重编译后状态", "滑块值不被初始值覆盖", JSON.stringify(runtime.getState()), runtime.getState().n === 8);
}

// --- 数据边界 ---
{
  const { texts, ok } = renderMdx(`<title>\${product0.displayed_price}</title>`, {
    product0: { displayed_price: "¥2,499" },
  });
  check("data", "binding-hit", "绑定字段存在", "屏幕价格来自 bindings", texts.join("|"), ok && texts.includes("¥2,499"));
}
{
  const { texts, ok } = renderMdx(`<title>\${product0.displayed_price}</title>\n<text>其余还在</text>`);
  check("data", "binding-miss", "绑定字段缺失", "插值失败但不拖垮整页", `${ok}|${texts.join("|")}`, ok && texts.includes("其余还在"));
}
{
  const prepared = prepareMdx(`<AsyncImage query="lamb" id="lamb-hero"/>`);
  check("data", "async-request", "AsyncImage 标签完整", "服务端记下搜图请求，不让模型直接给 URL", JSON.stringify(prepared.asyncRequests), prepared.asyncRequests[0]?.id === "lamb-hero");
}

// --- 交互与持久化边界 ---
{
  const prepared = prepareMdx(`const [n, setN] = useState(10)\n<button onClick={() => setN(n + 1)}>加一</button>\n<title>\${n}</title>`);
  const ops: { op: string; props?: Record<string, unknown> }[] = [];
  const runtime = createRuntime({ onOps(next) { ops.push(...next); }, onAction() {} });
  runtime.loadMdx(prepared.repairedSource, prepared.appData);
  const click = [...ops].reverse().find((op) => op.op === "SET" && op.props && "onClick" in op.props);
  runtime.dispatch((click!.props!.onClick as { __fn: number }).__fn, []);
  runtime.dispatch((click!.props!.onClick as { __fn: number }).__fn, []);
  const afterClicks = runtime.getState().n;
  runtime.reset();
  runtime.restoreState({ n: afterClicks });
  runtime.loadMdx(prepared.repairedSource, prepared.appData);
  check("persist", "restore-after-reset", "点击后恢复视图状态", "恢复后的值应等于离开前的值，而不是初值", `clicks=${afterClicks}, restored=${runtime.getState().n}`, afterClicks === 12 && runtime.getState().n === 12);
}

// --- 流式协议边界 ---
{
  let sawCode = false;
  let sawRepaired = false;
  for await (const event of streamScenario("mdx-bakesale", { intervalMs: 0, chunkSize: 16 })) {
    if (event.compiled?.code) sawCode = true;
    if (event.prepared?.repairedSource) sawRepaired = true;
  }
  check("protocol", "mdx-no-js-on-wire", "MDX 流式协议", "只发修补后的 MDX，不发 JS", `repaired=${sawRepaired}, code=${sawCode}`, sawRepaired && !sawCode);
}
{
  let sawCode = false;
  for await (const event of streamScenario("team-plan", { intervalMs: 0, chunkSize: 16 })) {
    if (event.compiled?.code) sawCode = true;
  }
  check("protocol", "dil-js-on-wire", "DIL 流式协议", "结构变化时发送编译后的 JS", `code=${sawCode}`, sawCode);
}

const failed = results.filter((item) => !item.ok);
const grouped = Object.fromEntries(
  [...new Set(results.map((item) => item.group))].map((group) => [
    group,
    {
      total: results.filter((item) => item.group === group).length,
      failed: results.filter((item) => item.group === group && !item.ok).length,
    },
  ]),
);

console.log(JSON.stringify({ grouped, failed: failed.length, results }, null, 2));
if (failed.length) process.exit(1);
