import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { compileDil } from "../src/compiler/index.ts";
import {
  autoFixMdx,
  formatValidationFeedback,
  stripOuterCodeFence,
  validateMdx,
} from "../src/sdk/validate.ts";
import { SCENARIOS } from "../src/mock/scenarios.ts";
import { DEMO_CATALOG } from "../src/app/custom-components.ts";

const CLI = resolve("bin/intelligent-ui.mjs");

test("validateMdx accepts valid interactive MDX and reports stats", () => {
  const src = [
    "const [seats, setSeats] = useState(5)",
    "const total = seats * 29",
    "<box border padding={4}>",
    '  <badge tone="accent">Team</badge>',
    '  <slider label="Seats" min={1} max={50} value={seats} onChange={(v) => setSeats(v)} />',
    '  <stat label="Monthly" value={`$${total}`} />',
    '  <button onClick={() => setSeats(5)}>Reset</button>',
    "</box>",
  ].join("\n");

  const res = validateMdx(src);
  assert.equal(res.ok, true);
  assert.equal(res.errors.length, 0);
  assert.equal(res.warnings.length, 0);
  assert.deepEqual(res.stats.stateKeys, ["seats"]);
  assert.ok(res.stats.components.includes("slider"));
  assert.ok(res.stats.components.includes("stat"));
  assert.equal(formatValidationFeedback(res), "");
});

test("validateMdx warns on outer code fence and autoFixMdx strips it", () => {
  const raw = "```mdx\n<box border><text>Hello</text></box>\n```";
  const stripped = stripOuterCodeFence(raw);
  assert.equal(stripped.stripped, true);
  assert.equal(stripped.text, "<box border><text>Hello</text></box>");

  const nonStrict = validateMdx(raw);
  assert.equal(nonStrict.ok, true);
  assert.ok(nonStrict.warnings.some((w) => w.code === "outer_code_fence"));

  const strict = validateMdx(raw, { strict: true });
  assert.equal(strict.ok, false);

  const fixed = autoFixMdx(raw);
  assert.equal(fixed.changed, true);
  assert.equal(validateMdx(fixed.source, { strict: true }).ok, true);
});

test("validateMdx rejects unknown components, unknown props, and invalid literals", () => {
  const src = '<NotAllowed /><button bogus="1" /><slider min="ten" max={20} />';
  const res = validateMdx(src);
  assert.equal(res.ok, false);
  const codes = new Set(res.errors.map((e) => e.code));
  assert.ok(codes.has("unknown_component"));
  assert.ok(codes.has("unknown_prop"));
  assert.ok(codes.has("invalid_literal"));
});

test("validateMdx and compileDil detect invalid enum values", () => {
  const src = '<badge tone="purple">Bad tone</badge>';
  const res = validateMdx(src);
  assert.equal(res.ok, true);
  assert.ok(res.warnings.some((w) => w.code === "invalid_enum"));
  assert.equal(validateMdx(src, { strict: true }).ok, false);

  const compiled = compileDil(src, { format: "mdx" });
  assert.ok(compiled.diagnostics.some((d) => d.code === "invalid_enum"));
});

test("validateMdx catches forbidden identifiers including inside template expressions, ignoring plain strings", () => {
  const safe = '<text>Use fetch and window carefully</text><badge tone="info">{"window"}</badge>';
  assert.equal(validateMdx(safe).ok, true);

  const evil1 = '<button onClick={() => fetch("https://evil.example")}>Go</button>';
  const res1 = validateMdx(evil1);
  assert.equal(res1.ok, false);
  assert.ok(res1.errors.some((e) => e.code === "forbidden_identifier" && e.message.includes("fetch")));

  const evil2 = '<text>{`leak:${window.location}`}</text>';
  const res2 = validateMdx(evil2);
  assert.equal(res2.ok, false);
  assert.ok(res2.errors.some((e) => e.code === "forbidden_identifier" && e.message.includes("window")));
});

test("validateMdx catches duplicate useState keys and conditional hooks", () => {
  const dup = [
    "const [n, setN] = useState(1)",
    "const [n, setN2] = useState(2)",
    "<text>{n}</text>",
  ].join("\n");
  assert.ok(validateMdx(dup).errors.some((e) => e.code === "duplicate_state_key"));

  const cond = [
    "const [show, setShow] = useState(true)",
    "{#if show}",
    "const [inner, setInner] = useState(0)",
    "<text>{inner}</text>",
    "{/if}",
  ].join("\n");
  assert.ok(validateMdx(cond).errors.some((e) => e.code === "conditional_hook"));
});

test("validateMdx catches unclosed control blocks, unterminated tags, and JS syntax errors", () => {
  const unclosedIf = "{#if true}<text>hi</text>";
  assert.ok(validateMdx(unclosedIf).errors.some((e) => e.code === "unclosed_block"));

  const unclosedTag = "<box><text>hi";
  assert.ok(validateMdx(unclosedTag).errors.some((e) => e.code === "unterminated_tag"));

  const badJs = "const [n, setN] = useState(\n<text>{1 + * 2}</text>";
  const res = validateMdx(badJs);
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.code === "js_syntax_error"));
  assert.ok(formatValidationFeedback(res).includes("js_syntax_error"));
});

test("CLI validate and prompt subcommands work end-to-end", () => {
  const pkgVersion = (JSON.parse(readFileSync(resolve("package.json"), "utf8")) as { version: string }).version;
  const ver = spawnSync("node", [CLI, "--version"], { encoding: "utf8" });
  assert.equal(ver.status, 0);
  assert.equal(ver.stdout.trim(), pkgVersion);

  const valid = spawnSync("node", [CLI, "validate", "--stdin"], {
    input: 'const [n, setN] = useState(1)\n<button onClick={() => setN(n + 1)}>Add</button>',
    encoding: "utf8",
  });
  assert.equal(valid.status, 0);
  assert.match(valid.stdout, /^OK <stdin>/);

  const invalid = spawnSync("node", [CLI, "validate", "--stdin", "--json"], {
    input: '<UnknownTag onClick={() => fetch("/x")} />',
    encoding: "utf8",
  });
  assert.equal(invalid.status, 1);
  const report = JSON.parse(invalid.stdout);
  assert.equal(report.ok, false);
  assert.ok(report.errors.some((e: { code: string }) => e.code === "unknown_component"));

  const fixed = spawnSync("node", [CLI, "validate", "--stdin", "--fix", "--strict"], {
    input: "```mdx\n<box border><text>OK</text></box>\n```",
    encoding: "utf8",
  });
  assert.equal(fixed.status, 0);

  const prompt = spawnSync("node", [CLI, "prompt", "--no-examples"], { encoding: "utf8" });
  assert.equal(prompt.status, 0);
  assert.ok(prompt.stdout.includes("slider"));
  assert.ok(prompt.stdout.includes("useState"));
});

test("all non-edge demo scenarios pass compileDil without invalid_enum diagnostics", () => {
  const demoScenarios = SCENARIOS.filter((s) => s.group !== "edge");
  assert.ok(demoScenarios.length >= 10);
  for (const s of demoScenarios) {
    const compiled = compileDil(s.dil, { format: s.format ?? "dil", bindings: s.bindings ?? {}, catalog: DEMO_CATALOG });
    const badEnums = compiled.diagnostics.filter((d) => d.code === "invalid_enum");
    assert.deepEqual(badEnums, [], `Scenario ${s.id} has invalid_enum: ${JSON.stringify(badEnums)}`);
  }
});
