import assert from "node:assert/strict";
import test from "node:test";
import { DEMO_CATALOG } from "../src/app/custom-components.ts";
import { compileDil, prepareMdx } from "../src/compiler/index.ts";
import { SCENARIOS } from "../src/mock/scenarios.ts";
import { createRuntime } from "../src/runtime/runtime.ts";
import { createStreamCompiler } from "../src/sdk/server.ts";
import type { UIOp } from "../src/shared/types.ts";

function renderProgramOps(
  code: string,
  constants: Record<string, string>,
  appData: ReturnType<typeof compileDil>["appData"],
): UIOp[] {
  const ops: UIOp[] = [];
  const rt = createRuntime({
    surfaceId: "eq_test",
    onOps(batch) {
      ops.push(...batch);
    },
    onAction() {},
  });
  const ok = rt.load(code, constants, appData);
  assert.equal(ok, true);
  return ops;
}

test("incremental compiler matches one-shot compileDil & prepareMdx across complex chunk-split constructs", async () => {
  const complexDoc = [
    "# Travel & Hardware Digest",
    "",
    "const [seats, setSeats] = useState(4)",
    "const [annual, setAnnual] = useState(true)",
    "const total = seats * (annual ? 23 : 29)",
    "",
    "Visit [Docs](https://example.com) and inspect `List<String>` safely.",
    "",
    "| Plan | Monthly |",
    "| --- | --- |",
    "| Starter | $19 |",
    "| Team | $29 |",
    "",
    "```ts",
    "const map: Map<string, number> = new Map()",
    "const obj = { a: 1 }",
    "```",
    "",
    "<box border padding={4} gap={2}>",
    "  <title size=\"lg\">Total: $${total}</title>",
    "  <slider min={1} max={20} value={seats} onChange={setSeats} label=\"Seats\"/>",
    "  {#if annual}",
    "    <badge tone=\"accent\">Annual 20% off</badge>",
    "  {:else}",
    "    <badge tone=\"neutral\">Monthly</badge>",
    "  {/if}",
    "</box>",
    "",
    "<AsyncImage query=\"kyoto bamboo\" aspectRatio=\"16:10\" id=\"kyoto_1\"/>",
    "",
    "<AppBlock title=\"Mini Canvas\" height={180}><div>Hello</div><script>const x = 1;</script></AppBlock>",
    "",
    "Final summary paragraph for ${seats} seats.",
  ].join("\n");

  const oneShot = compileDil(complexDoc, { format: "mdx" });
  const oneShotMdx = prepareMdx(complexDoc);
  const expectedOps = renderProgramOps(oneShot.code, oneShot.constants, oneShot.appData);

  for (const chunkSize of [11, 23]) {
    // 1. Compile mode
    const sc = createStreamCompiler({ format: "mdx", wireMode: "compile" });
    for (let i = 0; i < complexDoc.length; i += chunkSize) {
      sc.push(complexDoc.slice(i, i + chunkSize));
    }
    const tails = await sc.finish();
    const done = tails.at(-1)!;
    assert.equal(done.o, "done");
    assert.ok(done.compiled?.code);

    const stats = sc.getStats();
    assert.ok(stats.committedBlocks >= 5, `expected >= 5 committed blocks, got ${stats.committedBlocks}`);
    assert.ok(stats.committedBytes > complexDoc.length * 0.7);

    const incOps = renderProgramOps(done.compiled.code, done.compiled.constants, done.compiled.appData);
    assert.deepEqual(incOps, expectedOps, `UIOps mismatch at chunkSize=${chunkSize}`);
    assert.equal(done.compiled.fallbackMarkdown, oneShot.fallbackMarkdown);
    assert.deepEqual(done.compiled.diagnostics ?? [], oneShot.diagnostics);

    // 2. MDX wireMode
    const scMdx = createStreamCompiler({ format: "mdx", wireMode: "mdx" });
    for (let i = 0; i < complexDoc.length; i += chunkSize) {
      scMdx.push(complexDoc.slice(i, i + chunkSize));
    }
    const mdxTails = await scMdx.finish();
    const mdxDone = mdxTails.at(-1)!;
    assert.equal(mdxDone.prepared?.repairedSource, oneShotMdx.repairedSource);
    assert.equal(mdxDone.prepared?.fallbackMarkdown, oneShotMdx.fallbackMarkdown);
    assert.deepEqual(mdxDone.prepared?.diagnostics, oneShotMdx.diagnostics);
  }
});

test("incremental stream compiler preserves parity across all non-edge demo scenarios", async () => {
  const scenarios = SCENARIOS.filter((s) => s.group !== "edge");
  for (const s of scenarios) {
    const format = s.format ?? "dil";
    const bindings = s.bindings ?? {};
    const oneShot = compileDil(s.dil, { format, bindings, catalog: DEMO_CATALOG });
    const expectedOps = renderProgramOps(oneShot.code, oneShot.constants, oneShot.appData);

    const sc = createStreamCompiler({
      format,
      wireMode: "compile",
      bindings,
      catalog: DEMO_CATALOG,
    });
    for (let i = 0; i < s.dil.length; i += 29) {
      sc.push(s.dil.slice(i, i + 29));
    }
    const tails = await sc.finish();
    const done = tails.at(-1)!;
    assert.ok(done.compiled?.code, `scenario ${s.id} missing final code`);

    const incOps = renderProgramOps(done.compiled.code, done.compiled.constants, done.compiled.appData);
    assert.deepEqual(incOps, expectedOps, `scenario ${s.id} UIOps diverged from one-shot compileDil`);
    assert.equal(
      done.compiled.fallbackMarkdown,
      oneShot.fallbackMarkdown,
      `scenario ${s.id} fallbackMarkdown diverged`,
    );
  }
});

test("late setBinding after prefix blocks commit still updates fallbackMarkdown & bindings cleanly", async () => {
  const sc = createStreamCompiler({ format: "mdx", wireMode: "compile" });
  sc.setBinding("product", { basePrice: 100 });
  sc.push("# Summary\n\n");
  sc.push("const price = product.basePrice\n\n");
  sc.push("<box border><title>¥${price}</title></box>\n\n");
  assert.ok(sc.getStats().committedBlocks >= 2);

  sc.setBinding("product", { basePrice: 2499 });
  sc.push("Final note.\n");
  const tails = await sc.finish();
  const done = tails.at(-1)!;
  assert.match(done.compiled?.fallbackMarkdown ?? "", /¥2499/);
});

test("incremental streaming eliminates O(N^2) blowup on long multi-section streams", async () => {
  const sections: string[] = [
    "# Enterprise Quarterly Report",
    "",
    "const [taxRate, setTaxRate] = useState(0.08)",
    "",
  ];
  for (let i = 1; i <= 80; i += 1) {
    sections.push(
      `## Section ${i}: Region ${i} Performance`,
      "",
      `Quarterly revenue reached **$${i * 1250}** with healthy margin across **${i + 3}** active accounts.`,
      "",
      "<box border padding={3} gap={2}>",
      `  <stat label="Region ${i}" value={$${i * 1250}} hint="QoQ +${(i % 15) + 2}%"/>`,
      `  <progress value={${(i * 7) % 100}} max={100}/>`,
      "</box>",
      "",
    );
  }
  const longDoc = sections.join("\n");
  assert.ok(longDoc.length > 18_000, `expected long doc >18KB, got ${longDoc.length}`);

  // 1. Measure incremental createStreamCompiler across 32-char chunks (~600+ chunks)
  const chunkSize = 32;
  const tInc0 = performance.now();
  const sc = createStreamCompiler({ format: "mdx", wireMode: "compile" });
  for (let i = 0; i < longDoc.length; i += chunkSize) {
    sc.push(longDoc.slice(i, i + chunkSize));
  }
  const tails = await sc.finish();
  const incMs = performance.now() - tInc0;
  const stats = sc.getStats();

  assert.equal(tails.at(-1)?.o, "done");
  assert.ok(stats.committedBlocks >= 60, `expected >= 60 committed blocks, got ${stats.committedBlocks}`);
  assert.ok(
    stats.committedBytes / stats.totalBytes > 0.9,
    `expected >90% bytes committed incrementally, got ${(stats.committedBytes / stats.totalBytes * 100).toFixed(1)}%`,
  );

  // 2. Compare against naive O(N^2) full recompile on every chunk
  const tNaive0 = performance.now();
  let acc = "";
  for (let i = 0; i < longDoc.length; i += chunkSize) {
    acc += longDoc.slice(i, i + chunkSize);
    compileDil(acc, { format: "mdx" });
  }
  const naiveMs = performance.now() - tNaive0;

  // Incremental must be dramatically faster than naive full recompile
  assert.ok(
    incMs * 2.5 < naiveMs,
    `expected incremental (${incMs.toFixed(1)}ms) to be >2.5x faster than naive O(N^2) (${naiveMs.toFixed(1)}ms)`,
  );
});

test("streaming never leaks trailing '<' or drops constDelta when a chunk ends inside an incomplete tag", async () => {
  const source = [
    "{@body const [n, setN] = DIL.useState(4)}",
    "<box border padding={4} gap={3}>",
    "  <row gap={2}>",
    '    <button tone="secondary" onClick={() => setN(n - 1)}>− 减少</button>',
    '    <button tone="active" onClick={() => setN(n + 1)}>+ 增加</button>',
    "  </row>",
    "</box>",
  ].join("\n");

  const expected = compileDil(source, { format: "dil" }).constants;

  // Deliberately split right after `<` in `</button>` AND mid-tag `</r` right after `增加</button>`
  const chunks = [
    "{@body const [n, setN] = DIL.useState(4)}\n<box border padding={4} gap={3}>\n  <row gap={2}>\n    <button tone=\"secondary\" onClick={() => setN(n - 1)}>− 减少<",
    "/button>\n    <button tone=\"active\" onClick={() => setN(n + 1)}>+ ",
    "增加</button>\n  </r",
    "ow>\n</box>",
  ];

  const sc = createStreamCompiler({ format: "dil", wireMode: "compile" });
  const received: Record<string, string> = {};
  for (const chunk of chunks) {
    const ev = sc.push(chunk);
    if (ev?.compiled?.constants) {
      for (const [k, v] of Object.entries(ev.compiled.constants)) {
        assert.ok(!v.endsWith("<"), `dangling '<' leaked into streamed constant ${k}: ${JSON.stringify(v)}`);
        received[k] = v;
      }
    }
  }

  // Even BEFORE finish(), all constants must match the one-shot compile output
  assert.deepEqual(received, expected);

  const tails = await sc.finish();
  assert.equal(tails.at(-1)?.o, "done");
});
