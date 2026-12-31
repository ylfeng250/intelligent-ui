import assert from "node:assert/strict";
import { test } from "node:test";
import { compileDil } from "../src/compiler/index.ts";
import { repairPartial } from "../src/compiler/repair.ts";

const TEAM = `## Team plan estimate

Drag the slider to see the **monthly price** for your team.

{@body const [seats, setSeats] = DIL.useState(8)}
{@body const price = seats * 29}
<box border padding={3} gap={2}>
  <slider min={1} max={50} value={seats} onChange={setSeats}/>
  <title size="xl">\${price}/mo</title>
</box>
`;

test("compiles team plan into jsx program and constants", () => {
  const compiled = compileDil(TEAM);
  assert.match(compiled.code, /DIL\.useState\(8, \{ key: "seats" \}\)/);
  assert.match(compiled.code, /__dil\.jsx\("slider"/);
  assert.match(compiled.code, /__dil\.jsx\("box"/);
  assert.equal(compiled.constants["0"], "Team plan estimate");
  assert.ok(Object.values(compiled.constants).some((v) => v.includes("monthly price")));
  assert.equal(compiled.recoveryDiagnostics.length, 0);
});

test("repairs half-written tags and keeps partial text", () => {
  const partial = "## Team plan estimate\n\nDrag the slider to see the **monthly";
  const repaired = repairPartial(partial);
  assert.equal(repaired.source.includes("monthly"), true);
  const compiled = compileDil(partial);
  assert.match(compiled.code, /Team plan estimate|__dilConstants/);
});

test("drops incomplete tag and auto-closes open box with content", () => {
  const partial = `<box border padding={3}>\n  hello\n<slider min={1}`;
  const repaired = repairPartial(partial);
  assert.equal(repaired.source.includes("<slider"), false);
  assert.match(repaired.source, /<\/box>/);
  assert.ok(repaired.diagnostics.some((d) => d.code === "unterminated_tag"));
});

test("strips unknown props and invalid literals", () => {
  const compiled = compileDil(`<box border padding={3} gap="1" fill="#fff"><icon name="check" fill="#0f0"/></box>`);
  assert.ok(compiled.diagnostics.some((d) => d.code === "unknown_prop"));
  assert.ok(compiled.diagnostics.some((d) => d.code === "invalid_literal"));
  assert.equal(compiled.code.includes("fill"), false);
  assert.equal(compiled.code.includes('gap: "1"'), false);
});

test("unknown component is dropped but children remain", () => {
  const compiled = compileDil(`<widget foo="bar"><text>keep me</text></widget>`);
  assert.ok(compiled.diagnostics.some((d) => d.code === "unknown_component"));
  assert.equal(compiled.code.includes('"widget"'), false);
  assert.ok(Object.values(compiled.constants).includes("keep me"));
});

test("fallback markdown keeps prose and preserves initial computed values", () => {
  const compiled = compileDil(TEAM);
  assert.match(compiled.fallbackMarkdown, /Team plan estimate/);
  assert.match(compiled.fallbackMarkdown, /monthly price/);
  assert.equal(compiled.fallbackMarkdown.includes("232"), true);
});

test("handles indented {/each}, {:else}, and {/if} without misparsing as regex interpolation", () => {
  const mdx = `const items = ["A", "B"]
<grid columns={2}>
  {#each items as item}
    <box border padding={2}>
      <text>\${item}</text>
    </box>
  {/each}
</grid>
<select label="排序" value="a" options={["a", "b"]}/>
`;
  const compiled = compileDil(mdx, { format: "mdx" });
  assert.equal(compiled.diagnostics.length, 0, JSON.stringify(compiled.diagnostics));
  assert.equal(compiled.code.includes("(/each)"), false);
  // Ensure compiled JS parses with zero SyntaxError
  assert.doesNotThrow(() => new Function("DIL", "__dil", "GenUI", compiled.code));
});

test("preserves custom useState setter name and nested call parens in initial value", () => {
  const mdx = `const [room, updateRoom] = useState(String("river"))
<button onClick={() => updateRoom("onsen")}>\${room}</button>
`;
  const compiled = compileDil(mdx, { format: "mdx" });
  assert.match(compiled.code, /const \[room, updateRoom\] = DIL\.useState\(String\("river"\), \{ key: "room" \}\)/);
  assert.doesNotThrow(() => new Function("DIL", "__dil", "GenUI", compiled.code));
});

test("disambiguates '<' comparisons without spaces in bare JS, control flow, props, and paragraph interpolations", () => {
  const mdx = [
    "const [a, setA] = useState(2)",
    "const [box, setBox] = useState(5)",
    "const [card, setCard] = useState(10)",
    "const ok = a<box&&box<card",
    "状态：\${a<box>0 ? \"bad\" : \"ok\"} / {a<card ? \"yes\" : \"no\"}",
    "{#if a<box}",
    "  <button disabled={a<card && card>1} onClick={() => setA(a<box ? a + 1 : 0)}>\${ok ? \"less\" : \"more\"}</button>",
    "{/if}",
  ].join("\n");

  const compiled = compileDil(mdx, { format: "mdx" });
  assert.deepEqual(compiled.diagnostics, []);
  assert.deepEqual(compiled.recoveryDiagnostics, []);
  assert.equal(compiled.repairedSource, mdx);
  assert.doesNotThrow(() => new Function("DIL", "__dil", "GenUI", compiled.code));

  // Bare JS line ending right at EOF with `<box` (no trailing newline, non-streaming) must not be treated as a JSX tag
  const eofJs = "const [a, setA] = useState(1)\nconst [box, setBox] = useState(5)\nconst ok = a<box";
  const repairedEof = repairPartial(eofJs, { implicitClose: true, streaming: false });
  assert.equal(repairedEof.source, eofJs);
  assert.deepEqual(repairedEof.diagnostics, []);
});
