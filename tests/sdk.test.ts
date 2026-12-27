import assert from "node:assert/strict";
import { test } from "node:test";
import { CATALOG, extendCatalog } from "../src/sdk/catalog.ts";
import { buildModelMessages, buildSystemPrompt } from "../src/sdk/prompt.ts";
import { createIntelligentUIStream, createStreamCompiler, encodeSseEvent, type IntelligentUIStreamEvent } from "../src/sdk/server.ts";
import { compileDil, prepareMdx } from "../src/compiler/index.ts";
import { repairPartial } from "../src/compiler/repair.ts";

async function* chunksOf(text: string, size = 24): AsyncGenerator<string> {
  for (let i = 0; i < text.length; i += size) {
    yield text.slice(i, i + size);
  }
}

test("buildSystemPrompt compiles catalog schemas, data bindings, and AppBlock guidance", () => {
  const custom = extendCatalog(CATALOG, {
    CouponTag: {
      props: { code: { kind: "string", description: "优惠码" } },
      void: true,
      category: "typography",
      description: "自定义优惠码标签",
    },
  });
  const prompt = buildSystemPrompt({
    catalog: custom,
    format: "mdx",
    dataBindings: {
      product: { title: "WH-1000XM6", basePrice: 2499 },
    },
    allowAppBlock: true,
  });
  assert.match(prompt, /<CouponTag>/);
  assert.match(prompt, /自定义优惠码标签/);
  assert.match(prompt, /变量 `product`/);
  assert.match(prompt, /basePrice/);
  assert.match(prompt, /AppBlock 逃生舱规则/);
  assert.match(prompt, /genui_state_snapshots/);
  assert.match(prompt, /useState/);
});

test("buildModelMessages preserves original assistant source for Prompt Cache and appends snapshots to latest user turn", () => {
  const rawMdx = `const [qty, setQty] = useState(1)\n<title>\${qty}</title>`;
  const messages = buildModelMessages(
    [
      { role: "system", content: "SYS" },
      { role: "user", content: "推荐一款耳机" },
      {
        id: "msg_1",
        role: "assistant",
        content: `${rawMdx}\n]]>intelligent-ui:state\n{"qty":3}`,
        viewState: { qty: 3, color: "sand" },
      },
      { role: "user", content: "按我刚选的配置算一下含税价" },
    ],
    { msg_1: { qty: 3, color: "sand" } },
  );
  // Historical assistant message MUST stay byte-identical to original raw MDX
  assert.equal(messages[2].content, rawMdx);
  assert.equal(messages[2].content.includes("sand"), false);
  // Latest user message receives genui_state_snapshots
  assert.match(messages[3].content, /<genui_state_snapshots>/);
  assert.match(messages[3].content, /"color":"sand"/);
});

test("createIntelligentUIStream wraps arbitrary LLM token stream in compile mode with incremental constants and AsyncImage resolver", async () => {
  const mdx = `## 京都旅馆

const [n, setN] = useState(2)
<AsyncImage query="kyoto ryokan" id="h1" aspectRatio="16:10"/>
<box border padding={3}><title>入住 \${n} 晚</title></box>
`;
  const events: IntelligentUIStreamEvent[] = [];
  for await (const ev of createIntelligentUIStream(chunksOf(mdx, 20), {
    format: "mdx",
    wireMode: "compile",
    async resolveAsyncComponent(req) {
      if (req.id === "h1") return [{ content_url: "/mock/hotel-kyoto.svg", alt: req.query }];
      return null;
    },
  })) {
    events.push(ev);
  }
  assert.equal(events[0].o, "add");
  assert.equal(events.at(-1)?.o, "done");
  assert.ok(events.some((e) => e.kind === "structure" && Boolean(e.compiled?.code)));
  assert.ok(events.some((e) => e.kind === "data"));
  const doneResults = events.at(-1)?.compiled?.appData.opGenui.componentResults["h1"] as {
    state?: { is_loading?: boolean; images?: Array<{ content_url: string }> };
  };
  assert.equal(doneResults?.state?.is_loading, false);
  assert.equal(doneResults?.state?.images?.[0]?.content_url, "/mock/hotel-kyoto.svg");
  assert.match(encodeSseEvent(events[0]), /^data: \{/);
});

test("createIntelligentUIStream supports zero-JS mdx wireMode and custom catalog validation", async () => {
  const custom = extendCatalog(CATALOG, {
    CouponTag: { props: { code: { kind: "string" } }, void: true },
  });
  const mdx = `## 优惠\n\n<CouponTag code="SAVE150"/>\n`;
  let sawCode = false;
  let finalEvent: IntelligentUIStreamEvent | null = null;
  for await (const ev of createIntelligentUIStream(chunksOf(mdx, 15), {
    format: "mdx",
    wireMode: "mdx",
    catalog: custom,
  })) {
    if (ev.compiled?.code) sawCode = true;
    finalEvent = ev;
  }
  assert.equal(sawCode, false);
  assert.equal(finalEvent?.o, "done");
  assert.equal(finalEvent?.prepared?.diagnostics.length, 0);
});

test("CATALOG is a strict superset of Google A2UI Basic Catalog (all 18 primitives covered)", () => {
  const a2uiMapping: Record<string, string[]> = {
    Row: ["row"],
    Column: ["column", "stack"],
    Card: ["card", "box"],
    List: ["list", "item"],
    Divider: ["divider"],
    Text: ["text", "title", "caption"],
    Image: ["image", "AsyncImage"],
    Icon: ["icon"],
    Video: ["video"],
    AudioPlayer: ["audio"],
    Button: ["button"],
    CheckBox: ["checkbox", "switch"],
    TextField: ["input"],
    Slider: ["slider"],
    DateTimeInput: ["datetime"],
    MultipleChoice: ["choices", "select"],
    Tabs: ["tabs"],
    Modal: ["modal"],
  };
  for (const [a2uiName, mapped] of Object.entries(a2uiMapping)) {
    for (const tag of mapped) {
      assert.ok(tag in CATALOG, `missing A2UI primitive ${a2uiName} -> <${tag}>`);
    }
  }
  assert.ok(Object.keys(CATALOG).length > 30, "should remain a superset of A2UI Basic Catalog");
  assert.ok(CATALOG.input.props.type?.values?.includes("textarea"));
  assert.ok(CATALOG.input.props.type?.values?.includes("password"));
});

test("createStreamCompiler stays transport-agnostic: accepts host bindings + raw text deltas only", async () => {
  const compiler = createStreamCompiler({ format: "mdx", wireMode: "compile" });
  // Host executes its own tool outside the SDK and injects only pure read-only JSON
  compiler.setBinding("product", { title: "WH-1000XM6", price: 2499 });

  const e1 = compiler.push("## 推荐\n\nconst [qty, setQty] = useState(1)\n");
  const e2 = compiler.push(`<card title={product.title}><title>¥\${product.price * qty}</title></card>\n`);
  const tail = await compiler.finish();

  assert.ok(e1);
  assert.ok(e2?.compiled?.code);
  assert.equal("thinking" in e2, false);
  assert.equal("tool" in e2, false);
  assert.equal(tail.at(-1)?.o, "done");
  const doneBindings = tail.at(-1)?.compiled?.appData.opGenui.modelDataBindings as { product?: { price: number } };
  assert.equal(doneBindings?.product?.price, 2499);
  assert.match(compiler.getSource(), /WH-1000XM6|<card/);
});

test("AppBlock streams as placeholder before closing and preserves raw HTML verbatim once closed", () => {
  const partial = `## 节拍器\n\n<AppBlock title="3:2" height={220}>\n<div class="x"><script>alert(1)`;
  const repaired = repairPartial(partial, { implicitClose: true });
  assert.match(repaired.source, /<AppBlock title="3:2" height=\{220\} status="streaming"\/>/);
  assert.equal(repaired.source.includes("<script>"), false);

  const complete = `## 节拍器\n\n<AppBlock title="3:2" height={220}>\n<div>ok</div><script>var a = 1;</script>\n</AppBlock>\n`;
  const compiled = compileDil(complete, { format: "mdx" });
  assert.equal(compiled.diagnostics.length, 0);
  assert.match(compiled.code, /"AppBlock"/);
  assert.match(compiled.code, /var a = 1;/);
  assert.match(compiled.fallbackMarkdown, /\[交互组件：3:2\]/);

  const prepared = prepareMdx(complete);
  assert.equal(prepared.diagnostics.length, 0);
  assert.match(prepared.fallbackMarkdown, /\[交互组件：3:2\]/);
});
