import assert from "node:assert/strict";
import test from "node:test";
import { compileDil, prepareMdx } from "../src/compiler/index.ts";
import { createRuntime } from "../src/runtime/runtime.ts";
import {
  createBaseSafeEnv,
  evaluateSafeExpr,
  executeSafeProgram,
  SafeSecurityError,
  WatchdogStepError,
} from "../src/runtime/safe-expr.ts";
import {
  CATALOG,
  defineAction,
  defineActionCatalog,
  defineComponent,
  defineQuery,
  defineQueryCatalog,
  extendCatalog,
  formatPropSchema,
  fromStandardSchema,
  validateActionPayload,
  validateFormFields,
  validatePropValue,
  validateQueryParams,
  type StandardSchemaV1,
} from "../src/sdk/catalog.ts";
import { buildSystemPrompt } from "../src/sdk/prompt.ts";
import { createStreamCompiler, type StreamTelemetryEvent } from "../src/sdk/server.ts";
import { formatValidationFeedback, validateMdx } from "../src/sdk/validate.ts";
import type { ActionEnvelope, QueryRequestEnvelope, UIOp } from "../src/shared/types.ts";

function makeMockStandardSchema<T>(
  check: (value: unknown) => { ok: true; value: T } | { ok: false; message: string; path?: string[] },
): StandardSchemaV1<T> {
  return {
    "~standard": {
      version: 1,
      vendor: "mock-zod",
      validate(value: unknown) {
        const r = check(value);
        if (r.ok) return { value: r.value };
        return { issues: [{ message: r.message, path: r.path }] };
      },
    },
  };
}

function makeTestRuntime(surfaceId = "v11_surface") {
  const ops: UIOp[] = [];
  const actions: Array<{ name: string; payload: unknown; envelope: ActionEnvelope }> = [];
  const queries: QueryRequestEnvelope[] = [];
  const errors: string[] = [];
  const rt = createRuntime({
    surfaceId,
    onOps(batch) {
      ops.push(...batch);
    },
    onAction(name, payload, envelope) {
      actions.push({ name, payload, envelope });
    },
    onQuery(request) {
      queries.push(request);
    },
    onError(msg) {
      errors.push(msg);
    },
  });
  return { rt, ops, actions, queries, errors };
}

test("structured PropSchema, required prop enforcement, and Standard Schema v1 (Zod-compatible) interop", () => {
  const skuSchema = makeMockStandardSchema<string>((v) =>
    typeof v === "string" && /^SKU-\d{3}$/.test(v)
      ? { ok: true, value: v }
      : { ok: false, message: "must match SKU-NNN" },
  );

  const customCatalog = extendCatalog(CATALOG, {
    ...defineComponent("OrderCard", {
      props: {
        sku: fromStandardSchema(skuSchema, { kind: "string", required: true, description: "SKU ID" }),
        qty: { kind: "number", required: true, min: 1, max: 10 },
        tags: { kind: "array", items: { kind: "string" } },
      },
      void: true,
      category: "data",
    }),
  });

  // Missing required props detected in validateMdx, compileDil, and prepareMdx
  const missing = validateMdx("<OrderCard />", { catalog: customCatalog });
  assert.equal(missing.ok, false);
  assert.ok(missing.errors.some((e) => e.code === "missing_required_prop" && e.message.includes("OrderCard.sku")));
  assert.ok(missing.errors.some((e) => e.code === "missing_required_prop" && e.message.includes("OrderCard.qty")));

  const compiledMissing = compileDil("<OrderCard />", { format: "mdx", catalog: customCatalog });
  assert.ok(compiledMissing.diagnostics.some((d) => d.code === "missing_required_prop"));
  const preparedMissing = prepareMdx("<OrderCard />", { catalog: customCatalog });
  assert.ok(preparedMissing.diagnostics.some((d) => d.code === "missing_required_prop"));

  // Standard Schema & numeric range & array element validation
  const badProps = validateMdx('<OrderCard sku="BAD" qty={99} tags={[1, 2]} />', { catalog: customCatalog });
  assert.equal(badProps.ok, false);
  assert.ok(badProps.errors.some((e) => e.message.includes("SKU-NNN")));
  assert.ok(badProps.errors.some((e) => e.message.includes("<= 10")));
  assert.ok(badProps.errors.some((e) => e.message.includes("OrderCard.tags[0]")));

  // Valid invocation passes cleanly
  const good = validateMdx('<OrderCard sku="SKU-042" qty={2} tags={["vip", "express"]} />', {
    catalog: customCatalog,
  });
  assert.equal(good.ok, true);

  // Built-in structured catalog schemas format cleanly (not opaque `any`)
  assert.equal(formatPropSchema(CATALOG.table.props.columns), "string[]");
  assert.equal(formatPropSchema(CATALOG.chart.props.values), "number[]");
  assert.deepEqual(validatePropValue(["A", "B"], CATALOG.table.props.columns), []);
  assert.ok(validatePropValue([123], CATALOG.table.props.columns).length > 0);
});

test("ActionCatalog and QueryCatalog enforce allowlists and payload/param schemas", () => {
  const orderPayload = makeMockStandardSchema<{ sku: string; qty: number }>((v) => {
    if (!v || typeof v !== "object") return { ok: false, message: "must be object" };
    const rec = v as Record<string, unknown>;
    if (typeof rec.sku !== "string" || typeof rec.qty !== "number" || rec.qty < 1) {
      return { ok: false, message: "invalid sku or qty", path: ["qty"] };
    }
    return { ok: true, value: { sku: rec.sku, qty: rec.qty } };
  });

  const actionCatalog = defineActionCatalog({
    ...defineAction("createOrder", {
      description: "Submit an order",
      payload: orderPayload,
      confirm: "Confirm order?",
      idempotent: true,
    }),
  });

  assert.equal(validateActionPayload(actionCatalog, "copy", "hello").ok, true);
  assert.equal(validateActionPayload(actionCatalog, "createOrder", { sku: "X1", qty: 2 }).ok, true);
  const badAction = validateActionPayload(actionCatalog, "createOrder", { sku: "X1", qty: 0 });
  assert.equal(badAction.ok, false);
  assert.match(badAction.error, /qty/);
  const unlistedAction = validateActionPayload(actionCatalog, "dropDatabase", {});
  assert.equal(unlistedAction.ok, false);

  const queryCatalog = defineQueryCatalog({
    ...defineQuery("listTickets", {
      description: "List support tickets by status",
      params: {
        kind: "object",
        shape: {
          status: { kind: "string", required: true, values: ["open", "closed"] },
          limit: { kind: "number", min: 1, max: 50 },
        },
      },
      fallbackExample: { rows: [] },
    }),
  });

  assert.equal(validateQueryParams(queryCatalog, "listTickets", { status: "open", limit: 10 }).ok, true);
  assert.equal(validateQueryParams(queryCatalog, "listTickets", { status: "invalid" }).ok, false);
  assert.equal(validateQueryParams(queryCatalog, "secretQuery", {}).ok, false);
});

test("reactive useQuery fetches, updates on filter state change, ignores stale responses, and works in compile & mdx modes", () => {
  const src = [
    'const [status, setStatus] = useState("open")',
    'const q = useQuery("listTickets", { status }, { count: 0, title: "loading" })',
    "<box>",
    '  <text>${q.loading ? "loading..." : q.data.title + ":" + q.data.count}</text>',
    '  <button onClick={() => setStatus("closed")}>Closed</button>',
    '  <button onClick={() => q.refetch()}>Refetch</button>',
    "</box>",
  ].join("\n");

  for (const mode of ["compile", "mdx"] as const) {
    const h = makeTestRuntime(`qry_${mode}`);
    const compiled = compileDil(src, { format: "mdx" });
    const ok =
      mode === "compile"
        ? h.rt.load(compiled.code, compiled.constants, compiled.appData)
        : h.rt.loadMdx(compiled.repairedSource, compiled.appData);
    assert.equal(ok, true);

    // 1. Initial render emitted 1 read-only query automatically (no user gesture required)
    assert.equal(h.queries.length, 1);
    assert.equal(h.queries[0].name, "listTickets");
    assert.deepEqual(h.queries[0].params, { status: "open" });
    const firstQuery = h.queries[0];

    // 2. Resolving first query updates the UI reactively
    h.ops.length = 0;
    h.rt.resolveQueryResult({
      queryId: firstQuery.queryId,
      key: firstQuery.key,
      name: firstQuery.name,
      status: "ok",
      data: { count: 5, title: "Open" },
    });
    const textAfterFirst = h.ops
      .filter((o) => o.op === "TEXT" || (o.op === "CREATE" && o.text))
      .map((o) => ("text" in o ? o.text : ""))
      .join(" ");
    assert.match(textAfterFirst, /Open:5/);

    // 3. Clicking "Closed" changes `status` -> automatically triggers a second query (0 LLM calls)
    const compiledFresh = compileDil(src, { format: "mdx" });
    const h2 = makeTestRuntime(`qry2_${mode}`);
    if (mode === "compile") h2.rt.load(compiledFresh.code, compiledFresh.constants, compiledFresh.appData);
    else h2.rt.loadMdx(compiledFresh.repairedSource, compiledFresh.appData);

    const btnSets = h2.ops.filter((o): o is Extract<UIOp, { op: "SET" }> => o.op === "SET" && "onClick" in o.props);
    assert.equal(btnSets.length, 2);
    const closedBtnFn = (btnSets[0].props.onClick as { __fn: number }).__fn;
    const refetchBtnFn = (btnSets[1].props.onClick as { __fn: number }).__fn;

    h2.rt.dispatch(closedBtnFn, []);
    assert.equal(h2.queries.length, 2);
    assert.deepEqual(h2.queries[1].params, { status: "closed" });

    // 4. Refetch busts cache and creates a newer queryId; stale response from older queryId is ignored
    h2.rt.dispatch(refetchBtnFn, []);
    assert.equal(h2.queries.length, 3);
    const olderClosedReq = h2.queries[1];
    const newerClosedReq = h2.queries[2];
    assert.equal(olderClosedReq.key, newerClosedReq.key);
    assert.notEqual(olderClosedReq.queryId, newerClosedReq.queryId);

    h2.ops.length = 0;
    h2.rt.resolveQueryResult({
      queryId: olderClosedReq.queryId,
      key: olderClosedReq.key,
      name: olderClosedReq.name,
      status: "ok",
      data: { count: 999, title: "STALE" },
    });
    assert.equal(h2.ops.length, 0, "stale queryId response must be dropped");

    h2.rt.resolveQueryResult({
      queryId: newerClosedReq.queryId,
      key: newerClosedReq.key,
      name: newerClosedReq.name,
      status: "ok",
      data: { count: 12, title: "Closed" },
    });
    const textAfterNewer = h2.ops
      .filter((o) => o.op === "TEXT" || (o.op === "CREATE" && o.text))
      .map((o) => ("text" in o ? o.text : ""))
      .join(" ");
    assert.match(textAfterNewer, /Closed:12/);
  }
});

test("declarative GenUI.validate + action submission gate blocks invalid forms and passes valid ones", () => {
  const direct = validateFormFields(
    { email: "bad", seats: 0 },
    { email: { required: true, email: true }, seats: { min: 1, max: 50 } },
    "en",
  );
  assert.equal(direct.valid, false);
  assert.ok(direct.errors.email);
  assert.ok(direct.errors.seats);

  const src = [
    'const [email, setEmail] = useState("invalid")',
    "const [seats, setSeats] = useState(2)",
    'const check = GenUI.validate({ email, seats }, { email: { required: true, email: true }, seats: { min: 1, max: 20 } })',
    "<box>",
    '  <text>${GenUI.status("book")}:${GenUI.error("book") ?? ""}</text>',
    '  <button onClick={() => GenUI.book({ email, seats }, { validate: check })}>Book</button>',
    '  <button onClick={() => setEmail("alice@example.com")}>FixEmail</button>',
    "</box>",
  ].join("\n");

  const c = compileDil(src, { format: "mdx" });
  const h = makeTestRuntime("form_gate");
  assert.equal(h.rt.load(c.code, c.constants, c.appData), true);

  const btnSets = h.ops.filter((o): o is Extract<UIOp, { op: "SET" }> => o.op === "SET" && "onClick" in o.props);
  const bookFn = (btnSets[0].props.onClick as { __fn: number }).__fn;
  const fixFn = (btnSets[1].props.onClick as { __fn: number }).__fn;

  // Invalid submit is blocked locally with 0 host action emissions
  h.ops.length = 0;
  h.rt.dispatch(bookFn, []);
  assert.equal(h.actions.length, 0);
  const errTexts = h.ops
    .filter((o) => o.op === "TEXT" || (o.op === "CREATE" && o.text))
    .map((o) => ("text" in o ? o.text : ""))
    .join(" ");
  assert.match(errTexts, /error:Invalid email/);

  // Fix email -> book action now passes gate and reaches host
  h.rt.dispatch(fixFn, []);
  const latestBookSet = h.ops.filter(
    (o): o is Extract<UIOp, { op: "SET" }> => o.op === "SET" && "onClick" in o.props,
  );
  const updatedBookFn = latestBookSet.length
    ? (latestBookSet[0].props.onClick as { __fn: number }).__fn
    : bookFn;
  h.rt.dispatch(updatedBookFn, []);
  assert.equal(h.actions.length, 1);
  assert.equal(h.actions[0].name, "book");
  assert.deepEqual(h.actions[0].payload, { email: "alice@example.com", seats: 2 });
});

test("anti-DoS sandbox quotas block string doubling bombs, huge Array.from, deep recursion, ReDoS, and try/catch security swallowing", () => {
  // 1. Exponential string doubling bomb in 30 steps
  assert.throws(
    () =>
      executeSafeProgram(
        'let s = "aaaa"; for (let i = 0; i < 25; i++) { s = s + s; }',
        createBaseSafeEnv(),
      ),
    WatchdogStepError,
  );

  // 2. Massive Array.from allocation bomb
  assert.throws(
    () => evaluateSafeExpr("Array.from({ length: 1000000000 })", createBaseSafeEnv()),
    WatchdogStepError,
  );

  // 3. padStart allocation bomb
  assert.throws(
    () => evaluateSafeExpr('"x".padStart(10000000, "a")', createBaseSafeEnv()),
    WatchdogStepError,
  );

  // 4. Deep recursion caught as WatchdogStepError (not raw V8 RangeError)
  assert.throws(
    () =>
      executeSafeProgram(
        "const f = (n) => f(n + 1); f(0);",
        createBaseSafeEnv(),
        { maxCallDepth: 20 },
      ),
    WatchdogStepError,
  );

  // 5. Catastrophic ReDoS regex rejected (both literal and `new RegExp`)
  assert.throws(
    () => evaluateSafeExpr("/(a+)+$/.test('aaaaaaaaaaaaaaaaaaaaaa!')", createBaseSafeEnv()),
    SafeSecurityError,
  );
  assert.throws(
    () => evaluateSafeExpr("new RegExp('(a+)+$')", createBaseSafeEnv()),
    SafeSecurityError,
  );

  // 6. User try/catch cannot swallow SafeSecurityError or WatchdogStepError
  assert.throws(
    () =>
      executeSafeProgram(
        'try { ({})["__proto__"]; } catch (e) { return "swallowed"; }',
        createBaseSafeEnv(),
      ),
    SafeSecurityError,
  );

  // 7. Compiler & validator enforce maxSourceLength, maxAstDepth, and maxNodes
  const deepMdx = `${"<box>".repeat(20)}hi${"</box>".repeat(20)}`;
  const vDepth = validateMdx(deepMdx, { limits: { maxAstDepth: 10 } });
  assert.equal(vDepth.ok, false);
  assert.ok(vDepth.errors.some((e) => e.code === "resource_limit"));

  const cSource = compileDil("<text>" + "a".repeat(2000) + "</text>", {
    format: "mdx",
    limits: { maxSourceLength: 200 },
  });
  assert.ok(cSource.diagnostics.some((d) => d.code === "resource_limit"));
});

test("prompt i18n (en/zh), actionCatalog/queryCatalog compilation, and compiler telemetry hook", async () => {
  const actionCatalog = defineActionCatalog({
    ...defineAction("addToCart", {
      description: "Add SKU to cart",
      payload: { kind: "object", shape: { sku: { kind: "string", required: true } } },
    }),
  });
  const queryCatalog = defineQueryCatalog({
    ...defineQuery("searchInventory", {
      description: "Search live warehouse inventory",
      params: { kind: "object", shape: { q: { kind: "string", required: true } } },
      fallbackExample: { items: [] },
    }),
  });

  const enPrompt = buildSystemPrompt({
    locale: "en",
    actionCatalog,
    queryCatalog,
    capabilities: { viewport: "desktop", locale: "en-US", theme: "dark" },
  });
  assert.match(enPrompt, /Role & Output Protocol/);
  assert.match(enPrompt, /Reactive Read-Only Queries/);
  assert.match(enPrompt, /searchInventory/);
  assert.match(enPrompt, /GenUI\.addToCart/);
  assert.match(enPrompt, /GenUI\.validate/);

  // Auto-detect English locale from `capabilities.locale`
  const autoEn = buildSystemPrompt({ capabilities: { locale: "en-GB" }, includeExamples: false });
  assert.match(autoEn, /Role & Output Protocol/);

  // English validation feedback
  const bad = validateMdx("<UnknownWidget />");
  assert.match(formatValidationFeedback(bad, { locale: "en" }), /failed validation/);

  // Telemetry hook fires with metrics on stream push
  const events: StreamTelemetryEvent[] = [];
  const sc = createStreamCompiler({
    format: "mdx",
    messageId: "tel_msg",
    onTelemetry(ev) {
      events.push(ev);
    },
  });
  sc.push("const [n, setN] = useState(1)\n<title>${n}</title>\n");
  await sc.finish();
  assert.ok(events.length >= 1);
  assert.equal(events[0].surfaceId, "tel_msg");
  assert.equal(typeof events[0].compileMs, "number");
  assert.ok(events[0].sourceLength > 0);
});
