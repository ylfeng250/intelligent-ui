/**
 * Zero-dependency, zero-eval Safe Expression & Statement Interpreter (`safe-expr.ts`)
 *
 * Replaces `new Function` / `eval` across the compiler, validator, and Worker runtime:
 * - Eliminates `'unsafe-eval'` CSP requirements (runs natively on strict CSP & Cloudflare Workers)
 * - Capability-isolated scope: no `self`, `window`, `globalThis`, `fetch`, `postMessage`, `Function`, or `import()`
 * - Prototype-safe member access: blocks `constructor`, `__proto__`, `prototype`, and untrusted callables
 * - Synchronous step budget (`maxSteps`) stops `while (true) {}` and runaway recursion in <1 ms
 */

export class WatchdogStepError extends Error {
  constructor(message = "runtime watchdog: program timed out") {
    super(message);
    this.name = "WatchdogStepError";
  }
}

export class SafeSecurityError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "SafeSecurityError";
    this.code = code;
  }
}

export const FORBIDDEN_GLOBALS = new Set([
  "fetch",
  "XMLHttpRequest",
  "WebSocket",
  "WebSocketStream",
  "WebTransport",
  "EventSource",
  "BroadcastChannel",
  "localStorage",
  "sessionStorage",
  "indexedDB",
  "caches",
  "cookieStore",
  "document",
  "window",
  "self",
  "globalThis",
  "top",
  "parent",
  "frames",
  "opener",
  "location",
  "navigator",
  "history",
  "postMessage",
  "importScripts",
  "Worker",
  "SharedWorker",
  "ServiceWorker",
  "setTimeout",
  "setInterval",
  "requestAnimationFrame",
  "queueMicrotask",
  "eval",
  "Function",
  "AsyncFunction",
  "GeneratorFunction",
  "Proxy",
  "Reflect",
  "process",
  "require",
  "__proto__",
]);

export const BLOCKED_MEMBER_NAMES = new Set([
  "constructor",
  "__proto__",
  "prototype",
  "__defineGetter__",
  "__defineSetter__",
  "__lookupGetter__",
  "__lookupSetter__",
]);

const SAFE_CALLABLES = new WeakSet<Function>();
const FUNCTION_SOURCES = new WeakMap<Function, string>();

export function markSafeCallable<T extends Function>(fn: T, sourceTag?: string): T {
  SAFE_CALLABLES.add(fn);
  if (sourceTag) FUNCTION_SOURCES.set(fn, sourceTag);
  return fn;
}

export function getCallableSourceTag(fn: Function): string | undefined {
  return FUNCTION_SOURCES.get(fn);
}

// Register pure standard intrinsics
const SAFE_MATH_FNS = Object.getOwnPropertyNames(Math)
  .map((k) => (Math as unknown as Record<string, unknown>)[k])
  .filter((v): v is Function => typeof v === "function");
for (const fn of SAFE_MATH_FNS) markSafeCallable(fn);

export const DEFAULT_SAFE_LIMITS = Object.freeze({
  maxSteps: 25_000,
  maxCallDepth: 64,
  maxStringLength: 100_000,
  maxArrayLength: 10_000,
  maxRegexLength: 256,
});

function assertSafeRegex(pattern: string, maxLen = DEFAULT_SAFE_LIMITS.maxRegexLength) {
  if (pattern.length > maxLen) {
    throw new SafeSecurityError(
      "resource_limit",
      `RegExp pattern exceeds maximum safe length (${maxLen})`,
    );
  }
  // Detect nested quantifiers that cause catastrophic backtracking (ReDoS),
  // e.g. `(a+)+`, `(a*)*`, `([a-z]+){2,}`, `(a|aa)+`
  if (/\((?:[^()\\]|\\.)*[+*](?:[^()\\]|\\.)*\)\s*(?:[+*]|\{\d+,\d*\})/.test(pattern)) {
    throw new SafeSecurityError(
      "resource_limit",
      "RegExp contains nested quantifiers susceptible to catastrophic backtracking",
    );
  }
}

const SAFE_JSON = Object.freeze({
  stringify: markSafeCallable((v: unknown, r?: unknown, s?: unknown) => {
    const out = JSON.stringify(v, r as never, s as never);
    if (typeof out === "string" && out.length > DEFAULT_SAFE_LIMITS.maxStringLength) {
      throw new WatchdogStepError("runtime watchdog: string allocation limit exceeded");
    }
    return out;
  }),
  parse: markSafeCallable((s: string) => {
    const str = String(s);
    if (str.length > DEFAULT_SAFE_LIMITS.maxStringLength) {
      throw new WatchdogStepError("runtime watchdog: string allocation limit exceeded");
    }
    const parsed = JSON.parse(str);
    return sanitizeJsonParsed(parsed);
  }),
});

function sanitizeJsonParsed(val: unknown): unknown {
  if (!val || typeof val !== "object") return val;
  if (Array.isArray(val)) return val.map(sanitizeJsonParsed);
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
    if (BLOCKED_MEMBER_NAMES.has(k)) continue;
    clean[k] = sanitizeJsonParsed(v);
  }
  return clean;
}

const SAFE_OBJECT = Object.freeze({
  keys: markSafeCallable((o: unknown) => (o && typeof o === "object" ? Object.keys(o) : [])),
  values: markSafeCallable((o: unknown) => (o && typeof o === "object" ? Object.values(o) : [])),
  entries: markSafeCallable((o: unknown) => (o && typeof o === "object" ? Object.entries(o) : [])),
  fromEntries: markSafeCallable((iter: Iterable<readonly [PropertyKey, unknown]>) => {
    const out: Record<string, unknown> = {};
    for (const pair of iter ?? []) {
      if (pair && !BLOCKED_MEMBER_NAMES.has(String(pair[0]))) {
        out[String(pair[0])] = pair[1];
      }
    }
    return out;
  }),
  assign: markSafeCallable((...objs: unknown[]) => {
    const out: Record<string, unknown> = {};
    for (const obj of objs) {
      if (obj && typeof obj === "object") {
        for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
          if (!BLOCKED_MEMBER_NAMES.has(k)) out[k] = v;
        }
      }
    }
    return out;
  }),
});

const SAFE_ARRAY = Object.freeze({
  isArray: markSafeCallable(Array.isArray),
  from: markSafeCallable((iter: unknown, mapFn?: (v: unknown, k: number) => unknown) => {
    if (mapFn && typeof mapFn === "function" && !SAFE_CALLABLES.has(mapFn)) {
      throw new SafeSecurityError("untrusted_callable", "Untrusted mapper function");
    }
    if (iter && typeof iter === "object" && "length" in (iter as { length?: unknown })) {
      const len = Number((iter as { length?: unknown }).length);
      if (Number.isFinite(len) && len > DEFAULT_SAFE_LIMITS.maxArrayLength) {
        throw new WatchdogStepError("runtime watchdog: array allocation limit exceeded");
      }
    }
    const out = mapFn
      ? Array.from(iter as ArrayLike<unknown>, mapFn)
      : Array.from(iter as ArrayLike<unknown>);
    if (out.length > DEFAULT_SAFE_LIMITS.maxArrayLength) {
      throw new WatchdogStepError("runtime watchdog: array allocation limit exceeded");
    }
    return out;
  }),
});

const SAFE_NUMBER_FN = Object.assign(
  markSafeCallable((v?: unknown) => Number(v)),
  {
    isFinite: markSafeCallable(Number.isFinite),
    isNaN: markSafeCallable(Number.isNaN),
    isInteger: markSafeCallable(Number.isInteger),
    parseInt: markSafeCallable(Number.parseInt),
    parseFloat: markSafeCallable(Number.parseFloat),
    MAX_SAFE_INTEGER: Number.MAX_SAFE_INTEGER,
    MIN_SAFE_INTEGER: Number.MIN_SAFE_INTEGER,
  },
);

const SAFE_STRING_FN = Object.assign(
  markSafeCallable((v?: unknown) => String(v ?? "")),
  {
    fromCharCode: markSafeCallable(String.fromCharCode),
  },
);

const SAFE_BOOLEAN_FN = markSafeCallable((v?: unknown) => Boolean(v));

const BASE_INTRINSICS: Record<string, unknown> = Object.freeze({
  Math,
  Number: SAFE_NUMBER_FN,
  String: SAFE_STRING_FN,
  Boolean: SAFE_BOOLEAN_FN,
  Array: SAFE_ARRAY,
  Object: SAFE_OBJECT,
  JSON: SAFE_JSON,
  parseInt: markSafeCallable(parseInt),
  parseFloat: markSafeCallable(parseFloat),
  isNaN: markSafeCallable(isNaN),
  isFinite: markSafeCallable(isFinite),
  encodeURIComponent: markSafeCallable(encodeURIComponent),
  decodeURIComponent: markSafeCallable(decodeURIComponent),
  NaN,
  Infinity,
  undefined,
});

const ALLOWED_ARRAY_METHODS = new Set([
  "map",
  "filter",
  "find",
  "findIndex",
  "some",
  "every",
  "reduce",
  "reduceRight",
  "forEach",
  "slice",
  "concat",
  "includes",
  "indexOf",
  "lastIndexOf",
  "join",
  "flat",
  "flatMap",
  "at",
  "sort",
  "reverse",
]);

const ALLOWED_STRING_METHODS = new Set([
  "slice",
  "substring",
  "substr",
  "trim",
  "trimStart",
  "trimEnd",
  "toLowerCase",
  "toUpperCase",
  "includes",
  "startsWith",
  "endsWith",
  "indexOf",
  "lastIndexOf",
  "replace",
  "replaceAll",
  "split",
  "padStart",
  "padEnd",
  "repeat",
  "charAt",
  "charCodeAt",
  "match",
  "localeCompare",
  "toString",
]);

const ALLOWED_NUMBER_METHODS = new Set([
  "toFixed",
  "toPrecision",
  "toExponential",
  "toLocaleString",
  "toString",
]);

const ALLOWED_REGEXP_METHODS = new Set(["test", "exec"]);

// ---------------------------------------------------------------------------
// AST Definitions
// ---------------------------------------------------------------------------

export type Pattern =
  | { kind: "IdentPat"; name: string; defaultExpr?: Expr }
  | { kind: "ArrayPat"; elements: Array<Pattern | null>; rest?: string; defaultExpr?: Expr }
  | { kind: "ObjectPat"; props: Array<{ key: string; target: Pattern }>; rest?: string; defaultExpr?: Expr };

export type Expr =
  | { type: "Literal"; value: unknown }
  | { type: "Regex"; pattern: string; flags: string }
  | { type: "Ident"; name: string }
  | { type: "Template"; quasis: string[]; exprs: Expr[] }
  | { type: "Array"; elements: Array<{ spread: boolean; expr: Expr }> }
  | {
      type: "Object";
      props: Array<
        | { kind: "prop"; key: Expr; computed: boolean; value: Expr }
        | { kind: "spread"; expr: Expr }
      >;
    }
  | { type: "Member"; object: Expr; property: Expr; computed: boolean; optional: boolean }
  | { type: "Call"; callee: Expr; args: Array<{ spread: boolean; expr: Expr }>; optional: boolean }
  | { type: "New"; callee: Expr; args: Array<{ spread: boolean; expr: Expr }> }
  | { type: "Import"; source: Expr }
  | { type: "Unary"; op: string; arg: Expr }
  | { type: "Update"; op: "++" | "--"; prefix: boolean; arg: Expr }
  | { type: "Binary"; op: string; left: Expr; right: Expr }
  | { type: "Logical"; op: "&&" | "||" | "??"; left: Expr; right: Expr }
  | { type: "Conditional"; test: Expr; consequent: Expr; alternate: Expr }
  | { type: "Assign"; op: string; left: Expr; right: Expr }
  | { type: "Sequence"; exprs: Expr[] }
  | { type: "Arrow"; params: Pattern[]; restParam?: string; body: Expr | Stmt[]; src: string }
  | { type: "FnExpr"; name?: string; params: Pattern[]; restParam?: string; body: Stmt[]; src: string };

export type Stmt =
  | { type: "Empty" }
  | { type: "Block"; body: Stmt[] }
  | { type: "VarDecl"; kind: "const" | "let" | "var"; decls: Array<{ id: Pattern; init?: Expr }> }
  | { type: "FnDecl"; name: string; params: Pattern[]; restParam?: string; body: Stmt[]; src: string }
  | { type: "ExprStmt"; expr: Expr }
  | { type: "Return"; arg?: Expr }
  | { type: "Throw"; arg: Expr }
  | { type: "Break" }
  | { type: "Continue" }
  | { type: "If"; test: Expr; consequent: Stmt; alternate?: Stmt }
  | { type: "While"; test: Expr; body: Stmt }
  | { type: "For"; init?: (Stmt & { type: "VarDecl" }) | Expr; test?: Expr; update?: Expr; body: Stmt }
  | { type: "ForOf"; kind: "const" | "let" | "var"; left: Pattern; right: Expr; isIn: boolean; body: Stmt }
  | { type: "Try"; block: Stmt[]; param?: string; handler?: Stmt[]; finalizer?: Stmt[] };

// ---------------------------------------------------------------------------
// Lexer
// ---------------------------------------------------------------------------

type TokKind =
  | "eof"
  | "num"
  | "str"
  | "ident"
  | "kw"
  | "punc"
  | "op"
  | "tmpl_no_sub"
  | "tmpl_head"
  | "tmpl_middle"
  | "tmpl_tail"
  | "regex";

type Token = {
  kind: TokKind;
  value: string;
  num?: number;
  flags?: string;
  start: number;
  end: number;
};

const KEYWORDS = new Set([
  "const",
  "let",
  "var",
  "function",
  "return",
  "if",
  "else",
  "for",
  "while",
  "do",
  "of",
  "in",
  "true",
  "false",
  "null",
  "undefined",
  "typeof",
  "void",
  "delete",
  "new",
  "import",
  "try",
  "catch",
  "finally",
  "throw",
  "break",
  "continue",
]);

class Lexer {
  src: string;
  i = 0;
  templateDepth: number[] = [];

  constructor(src: string) {
    this.src = src;
  }

  next(allowRegex = true): Token {
    this.skipSpaceAndComments();
    const start = this.i;
    if (this.i >= this.src.length) {
      return { kind: "eof", value: "", start, end: start };
    }

    const ch = this.src[this.i];

    // Closing `}` of a `${...}` inside a template literal
    if (ch === "}" && this.templateDepth.length > 0 && this.templateDepth.at(-1) === 0) {
      this.templateDepth.pop();
      this.i += 1;
      return this.readTemplatePart(start, false);
    }

    if (ch === "{") {
      if (this.templateDepth.length > 0) {
        this.templateDepth[this.templateDepth.length - 1] += 1;
      }
      this.i += 1;
      return { kind: "punc", value: "{", start, end: this.i };
    }

    if (ch === "}") {
      if (this.templateDepth.length > 0) {
        this.templateDepth[this.templateDepth.length - 1] -= 1;
      }
      this.i += 1;
      return { kind: "punc", value: "}", start, end: this.i };
    }

    if (ch === "`") {
      this.i += 1;
      return this.readTemplatePart(start, true);
    }

    if (ch === '"' || ch === "'") {
      return this.readString(start, ch);
    }

    if (
      (ch >= "0" && ch <= "9") ||
      (ch === "." && this.src[this.i + 1] >= "0" && this.src[this.i + 1] <= "9")
    ) {
      return this.readNumber(start);
    }

    if (isIdentStartChar(ch)) {
      let j = this.i + 1;
      while (j < this.src.length && isIdentPartChar(this.src[j])) j += 1;
      const word = this.src.slice(this.i, j);
      this.i = j;
      return {
        kind: KEYWORDS.has(word) ? "kw" : "ident",
        value: word,
        start,
        end: j,
      };
    }

    // Regex literal
    if (ch === "/" && allowRegex && this.src[this.i + 1] !== "/" && this.src[this.i + 1] !== "*" && this.src[this.i + 1] !== "=") {
      const rx = this.tryReadRegex(start);
      if (rx) return rx;
    }

    // Multi-char operators
    for (const op of MULTI_OPS) {
      if (this.src.startsWith(op, this.i)) {
        // Guard `?.5` (ternary + decimal `.5`, not optional chaining)
        if (op === "?." && this.src[this.i + 2] >= "0" && this.src[this.i + 2] <= "9") {
          break;
        }
        this.i += op.length;
        return { kind: "op", value: op, start, end: this.i };
      }
    }

    if ("()[],.;?:".includes(ch)) {
      this.i += 1;
      return { kind: "punc", value: ch, start, end: this.i };
    }

    if ("+-*/%<>=!&|^~".includes(ch)) {
      this.i += 1;
      return { kind: "op", value: ch, start, end: this.i };
    }

    throw new SyntaxError(`Unexpected character ${JSON.stringify(ch)} at position ${this.i}`);
  }

  private skipSpaceAndComments() {
    while (this.i < this.src.length) {
      const ch = this.src[this.i];
      if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r" || ch === "\u00a0") {
        this.i += 1;
        continue;
      }
      if (ch === "/" && this.src[this.i + 1] === "/") {
        this.i += 2;
        while (this.i < this.src.length && this.src[this.i] !== "\n") this.i += 1;
        continue;
      }
      if (ch === "/" && this.src[this.i + 1] === "*") {
        const close = this.src.indexOf("*/", this.i + 2);
        if (close < 0) throw new SyntaxError("Unterminated block comment");
        this.i = close + 2;
        continue;
      }
      break;
    }
  }

  private readString(start: number, quote: string): Token {
    this.i += 1;
    let out = "";
    while (this.i < this.src.length) {
      const ch = this.src[this.i];
      if (ch === quote) {
        this.i += 1;
        return { kind: "str", value: out, start, end: this.i };
      }
      if (ch === "\n" || ch === "\r") {
        throw new SyntaxError("Unterminated string literal");
      }
      if (ch === "\\") {
        this.i += 1;
        out += this.readEscape();
        continue;
      }
      out += ch;
      this.i += 1;
    }
    throw new SyntaxError("Unterminated string literal");
  }

  private readTemplatePart(start: number, isHead: boolean): Token {
    let out = "";
    while (this.i < this.src.length) {
      const ch = this.src[this.i];
      if (ch === "`") {
        this.i += 1;
        return {
          kind: isHead ? "tmpl_no_sub" : "tmpl_tail",
          value: out,
          start,
          end: this.i,
        };
      }
      if (ch === "$" && this.src[this.i + 1] === "{") {
        this.i += 2;
        this.templateDepth.push(0);
        return {
          kind: isHead ? "tmpl_head" : "tmpl_middle",
          value: out,
          start,
          end: this.i,
        };
      }
      if (ch === "\\") {
        this.i += 1;
        out += this.readEscape();
        continue;
      }
      out += ch;
      this.i += 1;
    }
    throw new SyntaxError("Unterminated template literal");
  }

  private readEscape(): string {
    if (this.i >= this.src.length) throw new SyntaxError("Unterminated escape sequence");
    const esc = this.src[this.i++];
    switch (esc) {
      case "n":
        return "\n";
      case "r":
        return "\r";
      case "t":
        return "\t";
      case "b":
        return "\b";
      case "f":
        return "\f";
      case "v":
        return "\v";
      case "0":
        return "\0";
      case "x": {
        const hex = this.src.slice(this.i, this.i + 2);
        if (!/^[0-9a-fA-F]{2}$/.test(hex)) throw new SyntaxError("Invalid hex escape");
        this.i += 2;
        return String.fromCharCode(parseInt(hex, 16));
      }
      case "u": {
        if (this.src[this.i] === "{") {
          const end = this.src.indexOf("}", this.i + 1);
          if (end < 0) throw new SyntaxError("Unterminated unicode escape");
          const hex = this.src.slice(this.i + 1, end);
          this.i = end + 1;
          return String.fromCodePoint(parseInt(hex, 16));
        }
        const hex = this.src.slice(this.i, this.i + 4);
        if (!/^[0-9a-fA-F]{4}$/.test(hex)) throw new SyntaxError("Invalid unicode escape");
        this.i += 4;
        return String.fromCharCode(parseInt(hex, 16));
      }
      default:
        return esc;
    }
  }

  private readNumber(start: number): Token {
    let j = this.i;
    if (this.src[j] === "0" && (this.src[j + 1] === "x" || this.src[j + 1] === "X")) {
      j += 2;
      while (j < this.src.length && /[0-9a-fA-F_]/.test(this.src[j])) j += 1;
      const raw = this.src.slice(this.i, j).replace(/_/g, "");
      this.i = j;
      return { kind: "num", value: raw, num: parseInt(raw, 16), start, end: j };
    }
    while (j < this.src.length && /[0-9_]/.test(this.src[j])) j += 1;
    if (this.src[j] === ".") {
      j += 1;
      while (j < this.src.length && /[0-9_]/.test(this.src[j])) j += 1;
    }
    if (this.src[j] === "e" || this.src[j] === "E") {
      j += 1;
      if (this.src[j] === "+" || this.src[j] === "-") j += 1;
      const expStart = j;
      while (j < this.src.length && /[0-9_]/.test(this.src[j])) j += 1;
      if (j === expStart) throw new SyntaxError("Invalid numeric exponent");
    }
    const raw = this.src.slice(this.i, j).replace(/_/g, "");
    this.i = j;
    return { kind: "num", value: raw, num: Number(raw), start, end: j };
  }

  private tryReadRegex(start: number): Token | null {
    let j = this.i + 1;
    let inClass = false;
    while (j < this.src.length) {
      const ch = this.src[j];
      if (ch === "\n" || ch === "\r") return null;
      if (ch === "\\") {
        j += 2;
        continue;
      }
      if (ch === "[") inClass = true;
      else if (ch === "]") inClass = false;
      else if (ch === "/" && !inClass) {
        j += 1;
        const flagStart = j;
        while (j < this.src.length && /[gimsuy]/.test(this.src[j])) j += 1;
        const pattern = this.src.slice(start + 1, flagStart - 1);
        const flags = this.src.slice(flagStart, j);
        // Validate regex syntax eagerly
        new RegExp(pattern, flags);
        this.i = j;
        return { kind: "regex", value: pattern, flags, start, end: j };
      }
      j += 1;
    }
    return null;
  }
}

const MULTI_OPS = [
  "===",
  "!==",
  "??=",
  "||=",
  "&&=",
  "=>",
  "...",
  "?.",
  "??",
  "&&",
  "||",
  "==",
  "!=",
  "<=",
  ">=",
  "**",
  "++",
  "--",
  "+=",
  "-=",
  "*=",
  "/=",
  "%=",
];

function isIdentStartChar(ch: string): boolean {
  return (ch >= "A" && ch <= "Z") || (ch >= "a" && ch <= "z") || ch === "_" || ch === "$" || ch.charCodeAt(0) > 127;
}

function isIdentPartChar(ch: string): boolean {
  return isIdentStartChar(ch) || (ch >= "0" && ch <= "9");
}

// ---------------------------------------------------------------------------
// Parser
// ---------------------------------------------------------------------------

class SafeParser {
  private lexer: Lexer;
  private src: string;
  private cur!: Token;
  private prevEnd = 0;

  private tok(): Token {
    return this.cur;
  }

  constructor(src: string) {
    this.src = src;
    this.lexer = new Lexer(src);
    this.cur = this.lexer.next(true);
  }

  private advance(allowRegex = true): Token {
    const prev = this.cur;
    this.prevEnd = prev.end;
    this.cur = this.lexer.next(allowRegex);
    return prev;
  }

  private allowRegexAfterCurrent(): boolean {
    const k = this.cur.kind;
    if (k === "ident" || k === "num" || k === "str" || k === "tmpl_no_sub" || k === "tmpl_tail" || k === "regex") {
      return false;
    }
    if (k === "kw" && (this.cur.value === "true" || this.cur.value === "false" || this.cur.value === "null" || this.cur.value === "undefined")) {
      return false;
    }
    if (k === "punc" && (this.cur.value === ")" || this.cur.value === "]" || this.cur.value === "}")) {
      return false;
    }
    if (k === "op" && (this.cur.value === "++" || this.cur.value === "--")) {
      return false;
    }
    return true;
  }

  private eat(value: string): boolean {
    if ((this.cur.kind === "punc" || this.cur.kind === "op" || this.cur.kind === "kw") && this.cur.value === value) {
      this.advance(this.allowRegexForToken(value));
      return true;
    }
    return false;
  }

  private allowRegexForToken(val: string): boolean {
    return val !== ")" && val !== "]" && val !== "++" && val !== "--" && val !== "true" && val !== "false" && val !== "null" && val !== "undefined";
  }

  private expect(value: string): Token {
    const tok = this.cur;
    if (tok.value !== value) {
      throw new SyntaxError(`Expected "${value}", got ${JSON.stringify(tok.value || "EOF")}`);
    }
    this.advance(this.allowRegexForToken(value));
    return tok;
  }

  private hasNewlineBeforeCurrent(): boolean {
    for (let i = this.prevEnd; i < this.cur.start; i += 1) {
      if (this.src[i] === "\n" || this.src[i] === "\r") return true;
    }
    return false;
  }

  private eatSemi() {
    if (this.cur.kind === "punc" && this.cur.value === ";") {
      this.advance(true);
      return;
    }
    if (this.cur.kind === "eof" || (this.cur.kind === "punc" && this.cur.value === "}") || this.hasNewlineBeforeCurrent()) {
      return;
    }
    throw new SyntaxError(`Expected ";" or newline before ${JSON.stringify(this.cur.value)}`);
  }

  parseFullExpression(): Expr {
    const expr = this.parseExpression();
    if (this.cur.kind !== "eof") {
      throw new SyntaxError(`Unexpected token ${JSON.stringify(this.cur.value)}`);
    }
    return expr;
  }

  parseProgram(): Stmt[] {
    const body: Stmt[] = [];
    while (this.cur.kind !== "eof") {
      body.push(this.parseStatement());
    }
    return body;
  }

  private parseStatement(): Stmt {
    if (this.cur.kind === "punc" && this.cur.value === ";") {
      this.advance(true);
      return { type: "Empty" };
    }
    if (this.cur.kind === "punc" && this.cur.value === "{") {
      return { type: "Block", body: this.parseBlock() };
    }
    if (this.cur.kind === "kw") {
      switch (this.cur.value) {
        case "const":
        case "let":
        case "var":
          return this.parseVarDecl(true);
        case "function":
          return this.parseFnDecl();
        case "return": {
          this.advance(true);
          const next = this.tok();
          if (
            next.kind === "eof" ||
            (next.kind === "punc" && (next.value === ";" || next.value === "}")) ||
            this.hasNewlineBeforeCurrent()
          ) {
            if (next.kind === "punc" && next.value === ";") this.advance(true);
            return { type: "Return" };
          }
          const arg = this.parseExpression();
          this.eatSemi();
          return { type: "Return", arg };
        }
        case "throw": {
          this.advance(true);
          const arg = this.parseExpression();
          this.eatSemi();
          return { type: "Throw", arg };
        }
        case "break":
          this.advance(true);
          this.eatSemi();
          return { type: "Break" };
        case "continue":
          this.advance(true);
          this.eatSemi();
          return { type: "Continue" };
        case "if": {
          this.advance(true);
          this.expect("(");
          const test = this.parseExpression();
          this.expect(")");
          const consequent = this.parseStatement();
          const alternate = this.eat("else") ? this.parseStatement() : undefined;
          return { type: "If", test, consequent, alternate };
        }
        case "while": {
          this.advance(true);
          this.expect("(");
          const test = this.parseExpression();
          this.expect(")");
          const body = this.parseStatement();
          return { type: "While", test, body };
        }
        case "for":
          return this.parseFor();
        case "try":
          return this.parseTry();
      }
    }
    const expr = this.parseExpression();
    this.eatSemi();
    return { type: "ExprStmt", expr };
  }

  private parseBlock(): Stmt[] {
    this.expect("{");
    const stmts: Stmt[] = [];
    while (this.cur.kind !== "eof" && !(this.cur.kind === "punc" && this.cur.value === "}")) {
      stmts.push(this.parseStatement());
    }
    this.expect("}");
    return stmts;
  }

  private parseVarDecl(consumeSemi: boolean): Stmt & { type: "VarDecl" } {
    const kind = this.cur.value as "const" | "let" | "var";
    this.advance(true);
    const decls: Array<{ id: Pattern; init?: Expr }> = [];
    do {
      const id = this.parsePattern(false);
      const init = this.eat("=") ? this.parseAssignment() : undefined;
      if (kind === "const" && !init && consumeSemi) {
        throw new SyntaxError("Missing initializer in const declaration");
      }
      decls.push({ id, init });
    } while (this.eat(","));
    if (consumeSemi) this.eatSemi();
    return { type: "VarDecl", kind, decls };
  }

  private parseFnDecl(): Stmt {
    const start = this.cur.start;
    this.expect("function");
    const nameTok = this.cur;
    if (nameTok.kind !== "ident") throw new SyntaxError("Expected function name");
    this.advance(false);
    const { params, restParam } = this.parseParamList();
    const body = this.parseBlock();
    return { type: "FnDecl", name: nameTok.value, params, restParam, body, src: this.src.slice(start, this.prevEnd) };
  }

  private parseFor(): Stmt {
    this.expect("for");
    this.expect("(");
    if (this.cur.kind === "kw" && (this.cur.value === "const" || this.cur.value === "let" || this.cur.value === "var")) {
      const kind = this.cur.value as "const" | "let" | "var";
      const savedIdx = this.lexer.i;
      const savedCur = this.cur;
      const savedPrevEnd = this.prevEnd;
      const savedDepth = [...this.lexer.templateDepth];
      this.advance(true);
      const pat = this.parsePattern(false);
      const afterPat = this.tok();
      if (afterPat.kind === "kw" && (afterPat.value === "of" || afterPat.value === "in")) {
        const isIn = afterPat.value === "in";
        this.advance(true);
        const right = this.parseExpression();
        this.expect(")");
        const body = this.parseStatement();
        return { type: "ForOf", kind, left: pat, right, isIn, body };
      }
      // Rewind and parse normal C-style for(const i = 0; ...)
      this.lexer.i = savedIdx;
      this.cur = savedCur;
      this.prevEnd = savedPrevEnd;
      this.lexer.templateDepth = savedDepth;
      const init = this.parseVarDecl(false);
      this.expect(";");
      const test = this.cur.value !== ";" ? this.parseExpression() : undefined;
      this.expect(";");
      const update = this.cur.value !== ")" ? this.parseExpression() : undefined;
      this.expect(")");
      const body = this.parseStatement();
      return { type: "For", init, test, update, body };
    }
    const init = this.cur.value !== ";" ? this.parseExpression() : undefined;
    this.expect(";");
    const test = this.cur.value !== ";" ? this.parseExpression() : undefined;
    this.expect(";");
    const update = this.cur.value !== ")" ? this.parseExpression() : undefined;
    this.expect(")");
    const body = this.parseStatement();
    return { type: "For", init, test, update, body };
  }

  private parseTry(): Stmt {
    this.expect("try");
    const block = this.parseBlock();
    let param: string | undefined;
    let handler: Stmt[] | undefined;
    let finalizer: Stmt[] | undefined;
    if (this.eat("catch")) {
      if (this.eat("(")) {
        if (this.cur.kind !== "ident") throw new SyntaxError("Expected catch binding identifier");
        param = this.cur.value;
        this.advance(false);
        this.expect(")");
      }
      handler = this.parseBlock();
    }
    if (this.eat("finally")) {
      finalizer = this.parseBlock();
    }
    if (!handler && !finalizer) {
      throw new SyntaxError("Missing catch or finally after try");
    }
    return { type: "Try", block, param, handler, finalizer };
  }

  private parseParamList(): { params: Pattern[]; restParam?: string } {
    this.expect("(");
    const params: Pattern[] = [];
    let restParam: string | undefined;
    while (this.cur.kind !== "eof" && !(this.cur.kind === "punc" && this.cur.value === ")")) {
      if (this.eat("...")) {
        if (this.cur.kind !== "ident") throw new SyntaxError("Expected rest parameter identifier");
        restParam = this.cur.value;
        this.advance(false);
        this.eat(",");
        break;
      }
      params.push(this.parsePattern(true));
      if (!this.eat(",")) break;
    }
    this.expect(")");
    return { params, restParam };
  }

  private parsePattern(allowDefault: boolean): Pattern {
    let base: Pattern;
    if (this.cur.kind === "ident") {
      const name = this.cur.value;
      this.advance(false);
      base = { kind: "IdentPat", name };
    } else if (this.eat("[")) {
      const elements: Array<Pattern | null> = [];
      let rest: string | undefined;
      while (this.cur.kind !== "eof" && !(this.cur.kind === "punc" && this.cur.value === "]")) {
        if (this.eat(",")) {
          elements.push(null);
          continue;
        }
        if (this.eat("...")) {
          const restTok = this.tok();
          if (restTok.kind !== "ident") throw new SyntaxError("Expected rest identifier");
          rest = restTok.value;
          this.advance(false);
          this.eat(",");
          break;
        }
        elements.push(this.parsePattern(true));
        if (!this.eat(",")) break;
      }
      this.expect("]");
      base = { kind: "ArrayPat", elements, rest };
    } else if (this.eat("{")) {
      const props: Array<{ key: string; target: Pattern }> = [];
      let rest: string | undefined;
      while (this.cur.kind !== "eof" && !(this.cur.kind === "punc" && this.cur.value === "}")) {
        if (this.eat("...")) {
          const restTok = this.tok();
          if (restTok.kind !== "ident") throw new SyntaxError("Expected rest identifier");
          rest = restTok.value;
          this.advance(false);
          this.eat(",");
          break;
        }
        let key: string;
        const keyTok = this.tok();
        if (keyTok.kind === "ident" || keyTok.kind === "kw" || keyTok.kind === "str" || keyTok.kind === "num") {
          key = keyTok.value;
          this.advance(false);
        } else {
          throw new SyntaxError("Expected property name in destructuring pattern");
        }
        let target: Pattern;
        if (this.eat(":")) {
          target = this.parsePattern(true);
        } else {
          target = { kind: "IdentPat", name: key };
          if (this.eat("=")) {
            target.defaultExpr = this.parseAssignment();
          }
        }
        props.push({ key, target });
        if (!this.eat(",")) break;
      }
      this.expect("}");
      base = { kind: "ObjectPat", props, rest };
    } else {
      throw new SyntaxError(`Expected identifier or pattern, got ${JSON.stringify(this.cur.value)}`);
    }

    if (allowDefault && this.eat("=")) {
      base.defaultExpr = this.parseAssignment();
    }
    return base;
  }

  private parseExpression(): Expr {
    const first = this.parseAssignment();
    if (!(this.cur.kind === "punc" && this.cur.value === ",")) return first;
    const exprs = [first];
    while (this.eat(",")) {
      exprs.push(this.parseAssignment());
    }
    return { type: "Sequence", exprs };
  }

  private parseAssignment(): Expr {
    const start = this.cur.start;

    // Single-ident arrow: `x => ...`
    if (this.cur.kind === "ident") {
      const savedIdx = this.lexer.i;
      const savedCur = this.cur;
      const savedPrevEnd = this.prevEnd;
      const savedDepth = [...this.lexer.templateDepth];
      const identName = this.cur.value;
      this.advance(false);
      const maybeArrow = this.tok();
      if (maybeArrow.kind === "op" && maybeArrow.value === "=>") {
        this.advance(true);
        const afterArrow = this.tok();
        const body = afterArrow.kind === "punc" && afterArrow.value === "{" ? this.parseBlock() : this.parseAssignment();
        return {
          type: "Arrow",
          params: [{ kind: "IdentPat", name: identName }],
          body,
          src: this.src.slice(start, this.prevEnd),
        };
      }
      this.lexer.i = savedIdx;
      this.cur = savedCur;
      this.prevEnd = savedPrevEnd;
      this.lexer.templateDepth = savedDepth;
    }

    // Parenthesized arrow: `(a, b = 1) => ...`
    if (this.cur.kind === "punc" && this.cur.value === "(") {
      const arrow = this.tryParseParenArrow(start);
      if (arrow) return arrow;
    }

    const left = this.parseConditional();
    if (
      this.cur.kind === "op" &&
      ["=", "+=", "-=", "*=", "/=", "%=", "??=", "||=", "&&="].includes(this.cur.value)
    ) {
      const op = this.cur.value;
      this.advance(true);
      const right = this.parseAssignment();
      return { type: "Assign", op, left, right };
    }
    return left;
  }

  private tryParseParenArrow(start: number): Expr | null {
    const savedIdx = this.lexer.i;
    const savedCur = this.cur;
    const savedPrevEnd = this.prevEnd;
    const savedDepth = [...this.lexer.templateDepth];
    try {
      const { params, restParam } = this.parseParamList();
      if (this.cur.kind === "op" && this.cur.value === "=>" && !this.hasNewlineBeforeCurrent()) {
        this.advance(true);
        const afterArrow = this.tok();
        const body = afterArrow.kind === "punc" && afterArrow.value === "{" ? this.parseBlock() : this.parseAssignment();
        return {
          type: "Arrow",
          params,
          restParam,
          body,
          src: this.src.slice(start, this.prevEnd),
        };
      }
    } catch {
      // Not an arrow parameter list; backtrack and parse as grouping `(expr)`
    }
    this.lexer.i = savedIdx;
    this.cur = savedCur;
    this.prevEnd = savedPrevEnd;
    this.lexer.templateDepth = savedDepth;
    return null;
  }

  private parseConditional(): Expr {
    const test = this.parseNullishOrLogical();
    if (this.cur.kind === "punc" && this.cur.value === "?") {
      this.advance(true);
      const consequent = this.parseAssignment();
      this.expect(":");
      const alternate = this.parseAssignment();
      return { type: "Conditional", test, consequent, alternate };
    }
    return test;
  }

  private parseNullishOrLogical(): Expr {
    let left = this.parseLogicalAnd();
    if (this.cur.kind === "op" && this.cur.value === "??") {
      while (this.cur.kind === "op" && this.cur.value === "??") {
        this.advance(true);
        const right = this.parseLogicalAnd();
        left = { type: "Logical", op: "??", left, right };
      }
      return left;
    }
    while (this.cur.kind === "op" && this.cur.value === "||") {
      this.advance(true);
      const right = this.parseLogicalAnd();
      left = { type: "Logical", op: "||", left, right };
    }
    return left;
  }

  private parseLogicalAnd(): Expr {
    let left = this.parseBitwiseOr();
    while (this.cur.kind === "op" && this.cur.value === "&&") {
      this.advance(true);
      const right = this.parseBitwiseOr();
      left = { type: "Logical", op: "&&", left, right };
    }
    return left;
  }

  private parseBitwiseOr(): Expr {
    let left = this.parseBitwiseXor();
    while (this.cur.kind === "op" && this.cur.value === "|") {
      this.advance(true);
      left = { type: "Binary", op: "|", left, right: this.parseBitwiseXor() };
    }
    return left;
  }

  private parseBitwiseXor(): Expr {
    let left = this.parseBitwiseAnd();
    while (this.cur.kind === "op" && this.cur.value === "^") {
      this.advance(true);
      left = { type: "Binary", op: "^", left, right: this.parseBitwiseAnd() };
    }
    return left;
  }

  private parseBitwiseAnd(): Expr {
    let left = this.parseEquality();
    while (this.cur.kind === "op" && this.cur.value === "&") {
      this.advance(true);
      left = { type: "Binary", op: "&", left, right: this.parseEquality() };
    }
    return left;
  }

  private parseEquality(): Expr {
    let left = this.parseRelational();
    while (this.cur.kind === "op" && ["===", "!==", "==", "!="].includes(this.cur.value)) {
      const op = this.cur.value;
      this.advance(true);
      left = { type: "Binary", op, left, right: this.parseRelational() };
    }
    return left;
  }

  private parseRelational(): Expr {
    let left = this.parseAdditive();
    while (
      (this.cur.kind === "op" && ["<", "<=", ">", ">="].includes(this.cur.value)) ||
      (this.cur.kind === "kw" && this.cur.value === "in")
    ) {
      const op = this.cur.value;
      this.advance(true);
      left = { type: "Binary", op, left, right: this.parseAdditive() };
    }
    return left;
  }

  private parseAdditive(): Expr {
    let left = this.parseMultiplicative();
    while (this.cur.kind === "op" && (this.cur.value === "+" || this.cur.value === "-")) {
      const op = this.cur.value;
      this.advance(true);
      left = { type: "Binary", op, left, right: this.parseMultiplicative() };
    }
    return left;
  }

  private parseMultiplicative(): Expr {
    let left = this.parseExponentiation();
    while (this.cur.kind === "op" && (this.cur.value === "*" || this.cur.value === "/" || this.cur.value === "%")) {
      const op = this.cur.value;
      this.advance(true);
      left = { type: "Binary", op, left, right: this.parseExponentiation() };
    }
    return left;
  }

  private parseExponentiation(): Expr {
    const left = this.parseUnary();
    if (this.cur.kind === "op" && this.cur.value === "**") {
      this.advance(true);
      return { type: "Binary", op: "**", left, right: this.parseExponentiation() };
    }
    return left;
  }

  private parseUnary(): Expr {
    if (this.cur.kind === "op" && (this.cur.value === "++" || this.cur.value === "--")) {
      const op = this.cur.value as "++" | "--";
      this.advance(true);
      return { type: "Update", op, prefix: true, arg: this.parseUnary() };
    }
    if (
      (this.cur.kind === "op" && ["!", "+", "-", "~"].includes(this.cur.value)) ||
      (this.cur.kind === "kw" && ["typeof", "void", "delete"].includes(this.cur.value))
    ) {
      const op = this.cur.value;
      this.advance(true);
      return { type: "Unary", op, arg: this.parseUnary() };
    }
    return this.parsePostfix();
  }

  private parsePostfix(): Expr {
    const expr = this.parseCallMember();
    if (
      this.cur.kind === "op" &&
      (this.cur.value === "++" || this.cur.value === "--") &&
      !this.hasNewlineBeforeCurrent()
    ) {
      const op = this.cur.value as "++" | "--";
      this.advance(false);
      return { type: "Update", op, prefix: false, arg: expr };
    }
    return expr;
  }

  private parseCallMember(): Expr {
    let expr = this.parsePrimary();
    while (true) {
      const t = this.tok();
      if (t.kind === "punc" && t.value === ".") {
        this.advance(false);
        const propTok = this.tok();
        if (propTok.kind !== "ident" && propTok.kind !== "kw") {
          throw new SyntaxError("Expected property name after '.'");
        }
        const prop = propTok.value;
        this.advance(false);
        expr = { type: "Member", object: expr, property: { type: "Literal", value: prop }, computed: false, optional: false };
        continue;
      }
      if (t.kind === "op" && t.value === "?.") {
        this.advance(true);
        const optNext = this.tok();
        if (optNext.kind === "punc" && optNext.value === "[") {
          this.advance(true);
          const prop = this.parseExpression();
          this.expect("]");
          expr = { type: "Member", object: expr, property: prop, computed: true, optional: true };
          continue;
        }
        if (optNext.kind === "punc" && optNext.value === "(") {
          const args = this.parseArgList();
          expr = { type: "Call", callee: expr, args, optional: true };
          continue;
        }
        if (optNext.kind !== "ident" && optNext.kind !== "kw") {
          throw new SyntaxError("Expected property name after '?.'");
        }
        const prop = optNext.value;
        this.advance(false);
        expr = { type: "Member", object: expr, property: { type: "Literal", value: prop }, computed: false, optional: true };
        continue;
      }
      if (t.kind === "punc" && t.value === "[") {
        this.advance(true);
        const prop = this.parseExpression();
        this.expect("]");
        expr = { type: "Member", object: expr, property: prop, computed: true, optional: false };
        continue;
      }
      if (t.kind === "punc" && t.value === "(") {
        const args = this.parseArgList();
        expr = { type: "Call", callee: expr, args, optional: false };
        continue;
      }
      break;
    }
    return expr;
  }

  private parseArgList(): Array<{ spread: boolean; expr: Expr }> {
    this.expect("(");
    const args: Array<{ spread: boolean; expr: Expr }> = [];
    while (this.cur.kind !== "eof" && !(this.cur.kind === "punc" && this.cur.value === ")")) {
      const spread = this.eat("...");
      const expr = this.parseAssignment();
      args.push({ spread, expr });
      if (!this.eat(",")) break;
    }
    this.expect(")");
    return args;
  }

  private parsePrimary(): Expr {
    const tok = this.cur;
    if (tok.kind === "num") {
      this.advance(false);
      return { type: "Literal", value: tok.num };
    }
    if (tok.kind === "str") {
      this.advance(false);
      return { type: "Literal", value: tok.value };
    }
    if (tok.kind === "regex") {
      this.advance(false);
      return { type: "Regex", pattern: tok.value, flags: tok.flags ?? "" };
    }
    if (tok.kind === "tmpl_no_sub") {
      this.advance(false);
      return { type: "Template", quasis: [tok.value], exprs: [] };
    }
    if (tok.kind === "tmpl_head") {
      return this.parseTemplate(tok.value);
    }
    if (tok.kind === "kw") {
      if (tok.value === "true") {
        this.advance(false);
        return { type: "Literal", value: true };
      }
      if (tok.value === "false") {
        this.advance(false);
        return { type: "Literal", value: false };
      }
      if (tok.value === "null") {
        this.advance(false);
        return { type: "Literal", value: null };
      }
      if (tok.value === "undefined") {
        this.advance(false);
        return { type: "Literal", value: undefined };
      }
      if (tok.value === "import") {
        this.advance(true);
        this.expect("(");
        const src = this.parseAssignment();
        this.expect(")");
        return { type: "Import", source: src };
      }
      if (tok.value === "new") {
        this.advance(true);
        const callee = this.parsePrimary();
        const args = this.cur.kind === "punc" && this.cur.value === "(" ? this.parseArgList() : [];
        return { type: "New", callee, args };
      }
      if (tok.value === "function") {
        const start = tok.start;
        this.advance(true);
        let name: string | undefined;
        if (this.cur.kind === "ident") {
          name = this.cur.value;
          this.advance(false);
        }
        const { params, restParam } = this.parseParamList();
        const body = this.parseBlock();
        return { type: "FnExpr", name, params, restParam, body, src: this.src.slice(start, this.prevEnd) };
      }
    }
    if (tok.kind === "ident") {
      this.advance(false);
      return { type: "Ident", name: tok.value };
    }
    if (tok.kind === "punc" && tok.value === "(") {
      this.advance(true);
      const expr = this.parseExpression();
      this.expect(")");
      return expr;
    }
    if (tok.kind === "punc" && tok.value === "[") {
      this.advance(true);
      const elements: Array<{ spread: boolean; expr: Expr }> = [];
      while (this.cur.kind !== "eof" && !(this.cur.kind === "punc" && this.cur.value === "]")) {
        if (this.eat(",")) {
          elements.push({ spread: false, expr: { type: "Literal", value: undefined } });
          continue;
        }
        const spread = this.eat("...");
        const expr = this.parseAssignment();
        elements.push({ spread, expr });
        if (!this.eat(",")) break;
      }
      this.expect("]");
      return { type: "Array", elements };
    }
    if (tok.kind === "punc" && tok.value === "{") {
      this.advance(true);
      const props: Extract<Expr, { type: "Object" }>["props"] = [];
      while (this.cur.kind !== "eof" && !(this.cur.kind === "punc" && this.cur.value === "}")) {
        if (this.eat("...")) {
          props.push({ kind: "spread", expr: this.parseAssignment() });
          if (!this.eat(",")) break;
          continue;
        }
        let key: Expr;
        let computed = false;
        let shorthandIdent: string | null = null;
        if (this.eat("[")) {
          computed = true;
          key = this.parseAssignment();
          this.expect("]");
        } else if (this.cur.kind === "ident") {
          shorthandIdent = this.cur.value;
          key = { type: "Literal", value: this.cur.value };
          this.advance(false);
        } else if (this.cur.kind === "kw" || this.cur.kind === "str") {
          key = { type: "Literal", value: this.cur.value };
          this.advance(false);
        } else if (this.cur.kind === "num") {
          key = { type: "Literal", value: String(this.cur.num) };
          this.advance(false);
        } else {
          throw new SyntaxError(`Unexpected token in object literal: ${JSON.stringify(this.cur.value)}`);
        }

        if (this.eat(":")) {
          const value = this.parseAssignment();
          props.push({ kind: "prop", key, computed, value });
        } else if (shorthandIdent) {
          props.push({ kind: "prop", key, computed: false, value: { type: "Ident", name: shorthandIdent } });
        } else {
          throw new SyntaxError("Expected ':' in object property");
        }
        if (!this.eat(",")) break;
      }
      this.expect("}");
      return { type: "Object", props };
    }
    throw new SyntaxError(`Unexpected token ${JSON.stringify(tok.value || "EOF")}`);
  }

  private parseTemplate(head: string): Expr {
    const quasis = [head];
    const exprs: Expr[] = [];
    this.advance(true);
    while (true) {
      exprs.push(this.parseExpression());
      const tok = this.cur;
      if (tok.kind === "tmpl_middle") {
        quasis.push(tok.value);
        this.advance(true);
        continue;
      }
      if (tok.kind === "tmpl_tail") {
        quasis.push(tok.value);
        this.advance(false);
        break;
      }
      throw new SyntaxError("Unterminated template expression");
    }
    return { type: "Template", quasis, exprs };
  }
}

// ---------------------------------------------------------------------------
// Public AST Parse & Static Security Scanner
// ---------------------------------------------------------------------------

export function parseSafeExpr(code: string): Expr {
  return new SafeParser(code).parseFullExpression();
}

export function parseSafeProgram(code: string): Stmt[] {
  return new SafeParser(code).parseProgram();
}

export function isValidExpressionSyntax(code: string): boolean {
  const trimmed = code.trim();
  if (!trimmed) return false;
  try {
    parseSafeExpr(trimmed);
    return true;
  } catch {
    return false;
  }
}

export type SecurityViolation = {
  code: "forbidden_identifier" | "forbidden_syntax";
  identifier: string;
  message: string;
};

export function scanAstSecurity(ast: Expr | Stmt[]): SecurityViolation[] {
  const violations: SecurityViolation[] = [];
  const seen = new Set<string>();
  const report = (code: SecurityViolation["code"], id: string, message: string) => {
    const key = `${code}:${id}`;
    if (seen.has(key)) return;
    seen.add(key);
    violations.push({ code, identifier: id, message });
  };

  const walkPattern = (pat: Pattern) => {
    if (pat.kind === "IdentPat" && FORBIDDEN_GLOBALS.has(pat.name)) {
      report("forbidden_identifier", pat.name, `forbidden identifier "${pat.name}"`);
    }
    if (pat.defaultExpr) walkExpr(pat.defaultExpr);
    if (pat.kind === "ArrayPat") pat.elements.forEach((el) => el && walkPattern(el));
    if (pat.kind === "ObjectPat") pat.props.forEach((p) => walkPattern(p.target));
  };

  const walkExpr = (expr: Expr) => {
    switch (expr.type) {
      case "Ident":
        if (FORBIDDEN_GLOBALS.has(expr.name)) {
          report("forbidden_identifier", expr.name, `forbidden identifier "${expr.name}"`);
        }
        break;
      case "Import":
        report("forbidden_identifier", "import", `dynamic import() is forbidden`);
        walkExpr(expr.source);
        break;
      case "Unary":
        if (expr.op === "delete") {
          report("forbidden_syntax", "delete", `delete operator is forbidden`);
        }
        walkExpr(expr.arg);
        break;
      case "New":
        if (!(expr.callee.type === "Ident" && ["Set", "Map", "Date", "RegExp"].includes(expr.callee.name))) {
          const label = expr.callee.type === "Ident" ? expr.callee.name : "new";
          report("forbidden_identifier", label, `constructor "new ${label}" is forbidden`);
        }
        walkExpr(expr.callee);
        expr.args.forEach((a) => walkExpr(a.expr));
        break;
      case "Member":
        walkExpr(expr.object);
        walkExpr(expr.property);
        if (expr.property.type === "Literal" && BLOCKED_MEMBER_NAMES.has(String(expr.property.value))) {
          const name = String(expr.property.value);
          report("forbidden_identifier", name, `forbidden property access ".${name}"`);
        }
        break;
      case "Call":
        walkExpr(expr.callee);
        expr.args.forEach((a) => walkExpr(a.expr));
        break;
      case "Template":
        expr.exprs.forEach(walkExpr);
        break;
      case "Array":
        expr.elements.forEach((e) => walkExpr(e.expr));
        break;
      case "Object":
        expr.props.forEach((p) => {
          if (p.kind === "spread") walkExpr(p.expr);
          else {
            if (p.computed) walkExpr(p.key);
            else if (p.key.type === "Literal" && p.key.value === "__proto__") {
              report("forbidden_identifier", "__proto__", `forbidden "__proto__" key`);
            }
            walkExpr(p.value);
          }
        });
        break;
      case "Update":
        walkExpr(expr.arg);
        break;
      case "Binary":
      case "Logical":
      case "Assign":
        walkExpr(expr.left);
        walkExpr(expr.right);
        break;
      case "Conditional":
        walkExpr(expr.test);
        walkExpr(expr.consequent);
        walkExpr(expr.alternate);
        break;
      case "Sequence":
        expr.exprs.forEach(walkExpr);
        break;
      case "Arrow":
        expr.params.forEach(walkPattern);
        if (Array.isArray(expr.body)) expr.body.forEach(walkStmt);
        else walkExpr(expr.body);
        break;
      case "FnExpr":
        expr.params.forEach(walkPattern);
        expr.body.forEach(walkStmt);
        break;
    }
  };

  const walkStmt = (stmt: Stmt) => {
    switch (stmt.type) {
      case "Block":
        stmt.body.forEach(walkStmt);
        break;
      case "VarDecl":
        stmt.decls.forEach((d) => {
          walkPattern(d.id);
          if (d.init) walkExpr(d.init);
        });
        break;
      case "FnDecl":
        stmt.params.forEach(walkPattern);
        stmt.body.forEach(walkStmt);
        break;
      case "ExprStmt":
        walkExpr(stmt.expr);
        break;
      case "Return":
        if (stmt.arg) walkExpr(stmt.arg);
        break;
      case "Throw":
        walkExpr(stmt.arg);
        break;
      case "If":
        walkExpr(stmt.test);
        walkStmt(stmt.consequent);
        if (stmt.alternate) walkStmt(stmt.alternate);
        break;
      case "While":
        walkExpr(stmt.test);
        walkStmt(stmt.body);
        break;
      case "For":
        if (stmt.init) {
          if ("decls" in stmt.init) walkStmt(stmt.init);
          else walkExpr(stmt.init);
        }
        if (stmt.test) walkExpr(stmt.test);
        if (stmt.update) walkExpr(stmt.update);
        walkStmt(stmt.body);
        break;
      case "ForOf":
        walkPattern(stmt.left);
        walkExpr(stmt.right);
        walkStmt(stmt.body);
        break;
      case "Try":
        stmt.block.forEach(walkStmt);
        stmt.handler?.forEach(walkStmt);
        stmt.finalizer?.forEach(walkStmt);
        break;
    }
  };

  if (Array.isArray(ast)) ast.forEach(walkStmt);
  else walkExpr(ast);

  return violations;
}

// ---------------------------------------------------------------------------
// Evaluator
// ---------------------------------------------------------------------------

type BindingCell = { value: unknown; mutable: boolean };

export class SafeEnv {
  private vars = new Map<string, BindingCell>();
  parent: SafeEnv | null;

  constructor(parent: SafeEnv | null = null) {
    this.parent = parent;
  }

  define(name: string, value: unknown, mutable = true) {
    this.vars.set(name, { value, mutable });
  }

  has(name: string): boolean {
    if (this.vars.has(name)) return true;
    return this.parent ? this.parent.has(name) : false;
  }

  get(name: string, strictRef = true): unknown {
    if (this.vars.has(name)) return this.vars.get(name)!.value;
    if (this.parent) return this.parent.get(name, strictRef);
    if (!strictRef) return undefined;
    throw new ReferenceError(`${name} is not defined`);
  }

  set(name: string, value: unknown) {
    if (this.vars.has(name)) {
      const cell = this.vars.get(name)!;
      if (!cell.mutable) throw new TypeError(`Assignment to constant variable "${name}"`);
      cell.value = value;
      return;
    }
    if (this.parent) {
      this.parent.set(name, value);
      return;
    }
    throw new ReferenceError(`${name} is not defined`);
  }

  snapshotOwn(): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [k, cell] of this.vars.entries()) out[k] = cell.value;
    return out;
  }
}

export type EvalOptions = {
  maxSteps?: number;
  maxCallDepth?: number;
  maxStringLength?: number;
  maxArrayLength?: number;
  strictReferences?: boolean;
};

type EvalContext = {
  steps: number;
  maxSteps: number;
  callDepth: number;
  maxCallDepth: number;
  maxStringLength: number;
  maxArrayLength: number;
  strictReferences: boolean;
};

const CTRL_RETURN = Symbol("return");
const CTRL_BREAK = Symbol("break");
const CTRL_CONTINUE = Symbol("continue");

type CtrlSignal =
  | { kind: typeof CTRL_RETURN; value: unknown }
  | { kind: typeof CTRL_BREAK }
  | { kind: typeof CTRL_CONTINUE };

function isCtrl(v: unknown): v is CtrlSignal {
  return Boolean(v && typeof v === "object" && "kind" in (v as CtrlSignal) && typeof (v as CtrlSignal).kind === "symbol");
}

export function createBaseSafeEnv(globals: Record<string, unknown> = {}): SafeEnv {
  const root = new SafeEnv(null);
  for (const [k, v] of Object.entries(BASE_INTRINSICS)) {
    root.define(k, v, false);
  }
  for (const [k, v] of Object.entries(globals)) {
    if (FORBIDDEN_GLOBALS.has(k)) continue;
    root.define(k, v, false);
  }
  return root;
}

const EXPR_CACHE = new Map<string, Expr>();
const PROG_CACHE = new Map<string, Stmt[]>();

function getCachedExpr(code: string): Expr {
  let ast = EXPR_CACHE.get(code);
  if (!ast) {
    ast = parseSafeExpr(code);
    if (EXPR_CACHE.size > 2000) EXPR_CACHE.clear();
    EXPR_CACHE.set(code, ast);
  }
  return ast;
}

function getCachedProgram(code: string): Stmt[] {
  let ast = PROG_CACHE.get(code);
  if (!ast) {
    ast = parseSafeProgram(code);
    if (PROG_CACHE.size > 500) PROG_CACHE.clear();
    PROG_CACHE.set(code, ast);
  }
  return ast;
}

export function evaluateSafeExpr(
  code: string,
  env: SafeEnv,
  options: EvalOptions = {},
): unknown {
  const ast = getCachedExpr(code);
  const violations = scanAstSecurity(ast);
  if (violations.length > 0) {
    throw new SafeSecurityError(violations[0].code, violations[0].message);
  }
  const ctx: EvalContext = {
    steps: 0,
    maxSteps: options.maxSteps ?? DEFAULT_SAFE_LIMITS.maxSteps,
    callDepth: 0,
    maxCallDepth: options.maxCallDepth ?? DEFAULT_SAFE_LIMITS.maxCallDepth,
    maxStringLength: options.maxStringLength ?? DEFAULT_SAFE_LIMITS.maxStringLength,
    maxArrayLength: options.maxArrayLength ?? DEFAULT_SAFE_LIMITS.maxArrayLength,
    strictReferences: options.strictReferences ?? true,
  };
  return evalExpr(ast, env, ctx);
}

export function executeSafeProgram(
  code: string,
  env: SafeEnv,
  options: EvalOptions = {},
): unknown {
  const ast = getCachedProgram(code);
  const violations = scanAstSecurity(ast);
  if (violations.length > 0) {
    throw new SafeSecurityError(violations[0].code, violations[0].message);
  }
  const ctx: EvalContext = {
    steps: 0,
    maxSteps: options.maxSteps ?? DEFAULT_SAFE_LIMITS.maxSteps,
    callDepth: 0,
    maxCallDepth: options.maxCallDepth ?? DEFAULT_SAFE_LIMITS.maxCallDepth,
    maxStringLength: options.maxStringLength ?? DEFAULT_SAFE_LIMITS.maxStringLength,
    maxArrayLength: options.maxArrayLength ?? DEFAULT_SAFE_LIMITS.maxArrayLength,
    strictReferences: options.strictReferences ?? true,
  };
  // Hoist top-level function declarations
  for (const stmt of ast) {
    if (stmt.type === "FnDecl") {
      env.define(stmt.name, buildClosure(stmt.params, stmt.restParam, stmt.body, stmt.src, env, ctx), true);
    }
  }
  let last: unknown;
  for (const stmt of ast) {
    if (stmt.type === "FnDecl") continue;
    const res = execStmt(stmt, env, ctx);
    if (isCtrl(res) && res.kind === CTRL_RETURN) return res.value;
    last = res;
  }
  return last;
}

function tick(ctx: EvalContext) {
  ctx.steps += 1;
  if (ctx.steps > ctx.maxSteps) {
    throw new WatchdogStepError("runtime watchdog: program timed out");
  }
}

function bindPattern(
  pat: Pattern,
  value: unknown,
  env: SafeEnv,
  mutable: boolean,
  ctx: EvalContext,
) {
  let resolved = value;
  if (resolved === undefined && pat.defaultExpr) {
    resolved = evalExpr(pat.defaultExpr, env, ctx);
  }
  if (pat.kind === "IdentPat") {
    if (FORBIDDEN_GLOBALS.has(pat.name)) {
      throw new SafeSecurityError("forbidden_identifier", `Forbidden identifier "${pat.name}"`);
    }
    env.define(pat.name, resolved, mutable);
    return;
  }
  if (pat.kind === "ArrayPat") {
    const arr = Array.isArray(resolved) ? resolved : Array.from((resolved as Iterable<unknown>) ?? []);
    for (let i = 0; i < pat.elements.length; i += 1) {
      const el = pat.elements[i];
      if (el) bindPattern(el, arr[i], env, mutable, ctx);
    }
    if (pat.rest) {
      env.define(pat.rest, arr.slice(pat.elements.length), mutable);
    }
    return;
  }
  if (pat.kind === "ObjectPat") {
    if (resolved == null) throw new TypeError("Cannot destructure null or undefined");
    const obj = resolved as Record<string, unknown>;
    const used = new Set<string>();
    for (const prop of pat.props) {
      if (BLOCKED_MEMBER_NAMES.has(prop.key)) continue;
      used.add(prop.key);
      const v = Object.prototype.hasOwnProperty.call(obj, prop.key) ? obj[prop.key] : undefined;
      bindPattern(prop.target, v, env, mutable, ctx);
    }
    if (pat.rest) {
      const restObj: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(obj)) {
        if (!used.has(k) && !BLOCKED_MEMBER_NAMES.has(k)) restObj[k] = v;
      }
      env.define(pat.rest, restObj, mutable);
    }
  }
}

function buildClosure(
  params: Pattern[],
  restParam: string | undefined,
  body: Expr | Stmt[],
  src: string,
   parentEnv: SafeEnv,
  parentCtx: EvalContext,
): (...args: unknown[]) => unknown {
  const fn = (...args: unknown[]): unknown => {
    // Each top-level user event dispatch gets a fresh step counter if previous finished,
    // while nested calls within the same evaluation share `activeCtx`!
    const activeCtx: EvalContext =
      parentCtx.steps > 0 && parentCtx.steps <= parentCtx.maxSteps
        ? parentCtx
        : {
            steps: 0,
            maxSteps: parentCtx.maxSteps,
            callDepth: 0,
            maxCallDepth: parentCtx.maxCallDepth,
            maxStringLength: parentCtx.maxStringLength,
            maxArrayLength: parentCtx.maxArrayLength,
            strictReferences: parentCtx.strictReferences,
          };
    tick(activeCtx);
    activeCtx.callDepth += 1;
    if (activeCtx.callDepth > activeCtx.maxCallDepth) {
      activeCtx.callDepth -= 1;
      throw new WatchdogStepError("runtime watchdog: call stack depth exceeded");
    }
    try {
      const callEnv = new SafeEnv(parentEnv);
      for (let i = 0; i < params.length; i += 1) {
        bindPattern(params[i], args[i], callEnv, true, activeCtx);
      }
      if (restParam) {
        callEnv.define(restParam, args.slice(params.length), true);
      }
      if (Array.isArray(body)) {
        for (const stmt of body) {
          if (stmt.type === "FnDecl") {
            callEnv.define(stmt.name, buildClosure(stmt.params, stmt.restParam, stmt.body, stmt.src, callEnv, activeCtx), true);
          }
        }
        for (const stmt of body) {
          if (stmt.type === "FnDecl") continue;
          const res = execStmt(stmt, callEnv, activeCtx);
          if (isCtrl(res)) {
            if (res.kind === CTRL_RETURN) return res.value;
            break;
          }
        }
        return undefined;
      }
      return evalExpr(body, callEnv, activeCtx);
    } finally {
      activeCtx.callDepth -= 1;
    }
  };
  return markSafeCallable(fn, src);
}

function execStmt(stmt: Stmt, env: SafeEnv, ctx: EvalContext): unknown {
  tick(ctx);
  switch (stmt.type) {
    case "Empty":
      return undefined;
    case "Block": {
      const blockEnv = new SafeEnv(env);
      for (const s of stmt.body) {
        if (s.type === "FnDecl") {
          blockEnv.define(s.name, buildClosure(s.params, s.restParam, s.body, s.src, blockEnv, ctx), true);
        }
      }
      for (const s of stmt.body) {
        if (s.type === "FnDecl") continue;
        const r = execStmt(s, blockEnv, ctx);
        if (isCtrl(r)) return r;
      }
      return undefined;
    }
    case "VarDecl": {
      const mutable = stmt.kind !== "const";
      for (const d of stmt.decls) {
        const val = d.init ? evalExpr(d.init, env, ctx) : undefined;
        bindPattern(d.id, val, env, mutable, ctx);
      }
      return undefined;
    }
    case "FnDecl":
      env.define(stmt.name, buildClosure(stmt.params, stmt.restParam, stmt.body, stmt.src, env, ctx), true);
      return undefined;
    case "ExprStmt":
      return evalExpr(stmt.expr, env, ctx);
    case "Return":
      return { kind: CTRL_RETURN, value: stmt.arg ? evalExpr(stmt.arg, env, ctx) : undefined };
    case "Throw":
      throw evalExpr(stmt.arg, env, ctx);
    case "Break":
      return { kind: CTRL_BREAK };
    case "Continue":
      return { kind: CTRL_CONTINUE };
    case "If":
      if (evalExpr(stmt.test, env, ctx)) return execStmt(stmt.consequent, env, ctx);
      if (stmt.alternate) return execStmt(stmt.alternate, env, ctx);
      return undefined;
    case "While": {
      while (evalExpr(stmt.test, env, ctx)) {
        tick(ctx);
        const r = execStmt(stmt.body, env, ctx);
        if (isCtrl(r)) {
          if (r.kind === CTRL_RETURN) return r;
          if (r.kind === CTRL_BREAK) break;
          if (r.kind === CTRL_CONTINUE) continue;
        }
      }
      return undefined;
    }
    case "For": {
      const loopEnv = new SafeEnv(env);
      if (stmt.init) {
        if ("decls" in stmt.init) execStmt(stmt.init, loopEnv, ctx);
        else evalExpr(stmt.init, loopEnv, ctx);
      }
      while (stmt.test ? Boolean(evalExpr(stmt.test, loopEnv, ctx)) : true) {
        tick(ctx);
        const r = execStmt(stmt.body, loopEnv, ctx);
        if (isCtrl(r)) {
          if (r.kind === CTRL_RETURN) return r;
          if (r.kind === CTRL_BREAK) break;
        }
        if (stmt.update) evalExpr(stmt.update, loopEnv, ctx);
      }
      return undefined;
    }
    case "ForOf": {
      const target = evalExpr(stmt.right, env, ctx);
      if (target == null) return undefined;
      const items: unknown[] = stmt.isIn
        ? Object.keys(target as Record<string, unknown>).filter((k) => !BLOCKED_MEMBER_NAMES.has(k))
        : Array.from(target as Iterable<unknown>);
      for (const item of items) {
        tick(ctx);
        const iterEnv = new SafeEnv(env);
        bindPattern(stmt.left, item, iterEnv, stmt.kind !== "const", ctx);
        const r = execStmt(stmt.body, iterEnv, ctx);
        if (isCtrl(r)) {
          if (r.kind === CTRL_RETURN) return r;
          if (r.kind === CTRL_BREAK) break;
        }
      }
      return undefined;
    }
    case "Try": {
      try {
        const blockEnv = new SafeEnv(env);
        for (const s of stmt.block) {
          const r = execStmt(s, blockEnv, ctx);
          if (isCtrl(r)) return r;
        }
      } catch (err) {
        // Watchdog step errors & security errors must NEVER be swallowed by user try/catch!
        if (err instanceof WatchdogStepError || err instanceof SafeSecurityError) throw err;
        if (!stmt.handler) throw err;
        const catchEnv = new SafeEnv(env);
        if (stmt.param) catchEnv.define(stmt.param, err, true);
        for (const s of stmt.handler) {
          const r = execStmt(s, catchEnv, ctx);
          if (isCtrl(r)) return r;
        }
      } finally {
        if (stmt.finalizer) {
          const finEnv = new SafeEnv(env);
          for (const s of stmt.finalizer) {
            execStmt(s, finEnv, ctx);
          }
        }
      }
      return undefined;
    }
  }
}

function evalExpr(expr: Expr, env: SafeEnv, ctx: EvalContext): unknown {
  tick(ctx);
  switch (expr.type) {
    case "Literal":
      return expr.value;
    case "Regex":
      assertSafeRegex(expr.pattern);
      return new RegExp(expr.pattern, expr.flags);
    case "Ident":
      if (FORBIDDEN_GLOBALS.has(expr.name)) {
        throw new SafeSecurityError("forbidden_identifier", `Forbidden identifier "${expr.name}"`);
      }
      return env.get(expr.name, ctx.strictReferences);
    case "Import":
      throw new SafeSecurityError("forbidden_identifier", "Dynamic import() is forbidden");
    case "Template": {
      let out = expr.quasis[0] ?? "";
      for (let i = 0; i < expr.exprs.length; i += 1) {
        const v = evalExpr(expr.exprs[i], env, ctx);
        out += String(v ?? (v === null ? "null" : "undefined"));
        out += expr.quasis[i + 1] ?? "";
        if (out.length > ctx.maxStringLength) {
          throw new WatchdogStepError("runtime watchdog: string allocation limit exceeded");
        }
      }
      return out;
    }
    case "Array": {
      const out: unknown[] = [];
      for (const el of expr.elements) {
        const val = evalExpr(el.expr, env, ctx);
        if (el.spread) {
          if (val != null) {
            const arr = Array.from(val as Iterable<unknown>);
            if (out.length + arr.length > ctx.maxArrayLength) {
              throw new WatchdogStepError("runtime watchdog: array allocation limit exceeded");
            }
            out.push(...arr);
          }
        } else {
          if (out.length + 1 > ctx.maxArrayLength) {
            throw new WatchdogStepError("runtime watchdog: array allocation limit exceeded");
          }
          out.push(val);
        }
      }
      return out;
    }
    case "Object": {
      const out: Record<string, unknown> = {};
      for (const p of expr.props) {
        if (p.kind === "spread") {
          const val = evalExpr(p.expr, env, ctx);
          if (val && typeof val === "object") {
            for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
              if (!BLOCKED_MEMBER_NAMES.has(k)) out[k] = v;
            }
          }
        } else {
          const key = String(evalExpr(p.key, env, ctx));
          if (BLOCKED_MEMBER_NAMES.has(key)) {
            throw new SafeSecurityError("forbidden_identifier", `Blocked object property "${key}"`);
          }
          out[key] = evalExpr(p.value, env, ctx);
        }
      }
      return out;
    }
    case "Member":
      return resolveMember(expr, env, ctx).value;
    case "Call": {
      if (expr.callee.type === "Member") {
        const resolved = resolveMember(expr.callee, env, ctx);
        if (resolved.shortCircuited) return undefined;
        const fn = resolved.value;
        if (fn == null && expr.optional) return undefined;
        return invokeCallable(fn, resolved.receiver, evalArgs(expr.args, env, ctx));
      }
      const fn = evalExpr(expr.callee, env, ctx);
      if (fn == null && expr.optional) return undefined;
      return invokeCallable(fn, undefined, evalArgs(expr.args, env, ctx));
    }
    case "New": {
      if (expr.callee.type === "Ident") {
        const args = evalArgs(expr.args, env, ctx);
        if (expr.callee.name === "Set") return new Set(args[0] as Iterable<unknown>);
        if (expr.callee.name === "Map") return new Map(args[0] as Iterable<[unknown, unknown]>);
        if (expr.callee.name === "Date") return new (Date as unknown as new (...a: unknown[]) => Date)(...args);
        if (expr.callee.name === "RegExp") {
          const pat = String(args[0] ?? "");
          assertSafeRegex(pat);
          return new RegExp(pat, args[1] != null ? String(args[1]) : undefined);
        }
      }
      throw new SafeSecurityError("forbidden_syntax", "Arbitrary `new` constructors are forbidden");
    }
    case "Unary": {
      if (expr.op === "typeof") {
        if (expr.arg.type === "Ident") {
          if (FORBIDDEN_GLOBALS.has(expr.arg.name) || !env.has(expr.arg.name)) return "undefined";
        }
        return typeof evalExpr(expr.arg, env, ctx);
      }
      if (expr.op === "delete") {
        throw new SafeSecurityError("forbidden_syntax", "delete operator is forbidden");
      }
      const v = evalExpr(expr.arg, env, ctx);
      if (expr.op === "!") return !v;
      if (expr.op === "+") return Number(v);
      if (expr.op === "-") return -Number(v);
      if (expr.op === "~") return ~Number(v);
      if (expr.op === "void") return undefined;
      return undefined;
    }
    case "Update": {
      if (expr.arg.type !== "Ident") {
        throw new TypeError("Update operator only supported on local identifiers");
      }
      const prev = Number(env.get(expr.arg.name));
      const next = expr.op === "++" ? prev + 1 : prev - 1;
      env.set(expr.arg.name, next);
      return expr.prefix ? next : prev;
    }
    case "Assign": {
      if (expr.left.type === "Ident") {
        const prev = expr.op === "=" ? undefined : env.get(expr.left.name);
        if (expr.op === "??=" && prev != null) return prev;
        if (expr.op === "||=" && Boolean(prev)) return prev;
        if (expr.op === "&&=" && !prev) return prev;
        const rhs = evalExpr(expr.right, env, ctx);
        const next = applyAssignOp(expr.op, prev, rhs, ctx);
        env.set(expr.left.name, next);
        return next;
      }
      if (expr.left.type === "Member") {
        const target = evalExpr(expr.left.object, env, ctx);
        if (!target || typeof target !== "object" || Object.isFrozen(target)) {
          throw new TypeError("Cannot mutate read-only or non-object value");
        }
        const key = String(evalExpr(expr.left.property, env, ctx));
        if (BLOCKED_MEMBER_NAMES.has(key)) {
          throw new SafeSecurityError("forbidden_identifier", `Blocked property "${key}"`);
        }
        const rec = target as Record<string, unknown>;
        const prev = rec[key];
        const rhs = evalExpr(expr.right, env, ctx);
        const next = applyAssignOp(expr.op, prev, rhs, ctx);
        rec[key] = next;
        return next;
      }
      throw new SyntaxError("Invalid assignment target");
    }
    case "Binary": {
      const l = evalExpr(expr.left, env, ctx) as any;
      const r = evalExpr(expr.right, env, ctx) as any;
      switch (expr.op) {
        case "+": {
          const res = l + r;
          if (typeof res === "string" && res.length > ctx.maxStringLength) {
            throw new WatchdogStepError("runtime watchdog: string allocation limit exceeded");
          }
          return res;
        }
        case "-":
          return l - r;
        case "*":
          return l * r;
        case "/":
          return l / r;
        case "%":
          return l % r;
        case "**":
          return l ** r;
        case "===":
          return l === r;
        case "!==":
          return l !== r;
        case "==":
          // eslint-disable-next-line eqeqeq
          return l == r;
        case "!=":
          // eslint-disable-next-line eqeqeq
          return l != r;
        case "<":
          return l < r;
        case "<=":
          return l <= r;
        case ">":
          return l > r;
        case ">=":
          return l >= r;
        case "|":
          return l | r;
        case "&":
          return l & r;
        case "^":
          return l ^ r;
        case "in":
          if (!r || typeof r !== "object") throw new TypeError("Cannot use 'in' operator on non-object");
          if (BLOCKED_MEMBER_NAMES.has(String(l))) return false;
          return Object.prototype.hasOwnProperty.call(r, String(l));
      }
      return undefined;
    }
    case "Logical": {
      const l = evalExpr(expr.left, env, ctx);
      if (expr.op === "&&") return l ? evalExpr(expr.right, env, ctx) : l;
      if (expr.op === "||") return l ? l : evalExpr(expr.right, env, ctx);
      return l ?? evalExpr(expr.right, env, ctx);
    }
    case "Conditional":
      return evalExpr(expr.test, env, ctx)
        ? evalExpr(expr.consequent, env, ctx)
        : evalExpr(expr.alternate, env, ctx);
    case "Sequence": {
      let last: unknown;
      for (const e of expr.exprs) last = evalExpr(e, env, ctx);
      return last;
    }
    case "Arrow":
      return buildClosure(expr.params, expr.restParam, expr.body, expr.src, env, ctx);
    case "FnExpr":
      return buildClosure(expr.params, expr.restParam, expr.body, expr.src, env, ctx);
  }
}

function evalArgs(args: Array<{ spread: boolean; expr: Expr }>, env: SafeEnv, ctx: EvalContext): unknown[] {
  const out: unknown[] = [];
  for (const a of args) {
    const val = evalExpr(a.expr, env, ctx);
    if (a.spread) {
      if (val != null) out.push(...Array.from(val as Iterable<unknown>));
    } else {
      out.push(val);
    }
  }
  return out;
}

function resolveMember(
  expr: Extract<Expr, { type: "Member" }>,
  env: SafeEnv,
  ctx: EvalContext,
): { receiver: unknown; value: unknown; shortCircuited?: boolean } {
  const obj = evalExpr(expr.object, env, ctx);
  if (obj == null) {
    if (expr.optional) return { receiver: undefined, value: undefined, shortCircuited: true };
    const label = expr.property.type === "Literal" ? String(expr.property.value) : "property";
    throw new TypeError(`Cannot read properties of ${String(obj)} (reading '${label}')`);
  }
  const rawProp = evalExpr(expr.property, env, ctx);
  const prop = String(rawProp);

  if (BLOCKED_MEMBER_NAMES.has(prop)) {
    throw new SafeSecurityError("forbidden_identifier", `Blocked property access "${prop}"`);
  }

  if (typeof obj === "string") {
    if (prop === "length") return { receiver: obj, value: obj.length };
    if (/^\d+$/.test(prop)) return { receiver: obj, value: obj[Number(prop)] };
    if (ALLOWED_STRING_METHODS.has(prop)) {
      if (prop === "repeat") {
        return {
          receiver: obj,
          value: markSafeCallable((count: number) => {
            const n = Math.max(0, Math.floor(Number(count) || 0));
            if (obj.length * n > ctx.maxStringLength) {
              throw new WatchdogStepError("runtime watchdog: string allocation limit exceeded");
            }
            return obj.repeat(n);
          }),
        };
      }
      if (prop === "padStart" || prop === "padEnd") {
        return {
          receiver: obj,
          value: markSafeCallable((targetLen: number, padStr?: string) => {
            const n = Math.floor(Number(targetLen) || 0);
            if (n > ctx.maxStringLength) {
              throw new WatchdogStepError("runtime watchdog: string allocation limit exceeded");
            }
            return prop === "padStart" ? obj.padStart(n, padStr) : obj.padEnd(n, padStr);
          }),
        };
      }
      const fn = (String.prototype as unknown as Record<string, Function>)[prop];
      return { receiver: obj, value: markSafeCallable(fn.bind(obj)) };
    }
    return { receiver: obj, value: undefined };
  }

  if (typeof obj === "number") {
    if (ALLOWED_NUMBER_METHODS.has(prop)) {
      const fn = (Number.prototype as unknown as Record<string, Function>)[prop];
      return { receiver: obj, value: markSafeCallable(fn.bind(obj)) };
    }
    return { receiver: obj, value: undefined };
  }

  if (Array.isArray(obj)) {
    if (prop === "length") return { receiver: obj, value: obj.length };
    if (/^\d+$/.test(prop)) return { receiver: obj, value: obj[Number(prop)] };
    if (ALLOWED_ARRAY_METHODS.has(prop)) {
      if (prop === "join") {
        return {
          receiver: obj,
          value: markSafeCallable((sep?: string) => {
            const res = obj.join(sep);
            if (res.length > ctx.maxStringLength) {
              throw new WatchdogStepError("runtime watchdog: string allocation limit exceeded");
            }
            return res;
          }),
        };
      }
      if (prop === "concat") {
        return {
          receiver: obj,
          value: markSafeCallable((...parts: unknown[]) => {
            const res = obj.concat(...parts);
            if (res.length > ctx.maxArrayLength) {
              throw new WatchdogStepError("runtime watchdog: array allocation limit exceeded");
            }
            return res;
          }),
        };
      }
      // Safe non-mutating fallback if `.sort()` or `.reverse()` is called on a frozen binding array
      if ((prop === "sort" || prop === "reverse") && Object.isFrozen(obj)) {
        const clone = [...obj];
        const fn = (Array.prototype as unknown as Record<string, Function>)[prop];
        return { receiver: clone, value: markSafeCallable(fn.bind(clone)) };
      }
      const fn = (Array.prototype as unknown as Record<string, Function>)[prop];
      return { receiver: obj, value: markSafeCallable(fn.bind(obj)) };
    }
    return { receiver: obj, value: undefined };
  }

  if (obj instanceof RegExp) {
    if (ALLOWED_REGEXP_METHODS.has(prop)) {
      const fn = (RegExp.prototype as unknown as Record<string, Function>)[prop];
      return { receiver: obj, value: markSafeCallable(fn.bind(obj)) };
    }
    return { receiver: obj, value: undefined };
  }

  if (obj instanceof Set) {
    if (prop === "size") return { receiver: obj, value: obj.size };
    if (["has", "add", "delete", "values", "keys"].includes(prop)) {
      const fn = (Set.prototype as unknown as Record<string, Function>)[prop];
      return { receiver: obj, value: markSafeCallable(fn.bind(obj)) };
    }
    return { receiver: obj, value: undefined };
  }

  if (obj instanceof Map) {
    if (prop === "size") return { receiver: obj, value: obj.size };
    if (["has", "get", "set", "delete", "keys", "values", "entries"].includes(prop)) {
      const fn = (Map.prototype as unknown as Record<string, Function>)[prop];
      return { receiver: obj, value: markSafeCallable(fn.bind(obj)) };
    }
    return { receiver: obj, value: undefined };
  }

  if (obj instanceof Date) {
    if (["getTime", "getFullYear", "getMonth", "getDate", "toISOString", "toLocaleDateString", "toLocaleTimeString", "toLocaleString"].includes(prop)) {
      const fn = (Date.prototype as unknown as Record<string, Function>)[prop];
      return { receiver: obj, value: markSafeCallable(fn.bind(obj)) };
    }
    return { receiver: obj, value: undefined };
  }

  if (typeof obj === "object" || typeof obj === "function") {
    // Allow Proxy-backed host objects (like GenUI) or own properties on plain objects/namespaces (Math, DIL, JSON)
    if (obj === Math || Object.prototype.hasOwnProperty.call(obj, prop) || prop in (obj as object)) {
      // Do NOT walk into Object.prototype / Function.prototype methods unless it's an own property or Proxy trap
      if (
        obj !== Math &&
        !Object.prototype.hasOwnProperty.call(obj, prop) &&
        (prop in Object.prototype || prop in Function.prototype)
      ) {
        return { receiver: obj, value: undefined };
      }
      const val = (obj as Record<string, unknown>)[prop];
      return { receiver: obj, value: val };
    }
  }

  return { receiver: obj, value: undefined };
}

function invokeCallable(fn: unknown, receiver: unknown, args: unknown[]): unknown {
  if (typeof fn !== "function") {
    throw new TypeError(`${String(fn)} is not a function`);
  }
  if (!SAFE_CALLABLES.has(fn)) {
    throw new SafeSecurityError("untrusted_callable", "Blocked invocation of untrusted function");
  }
  return fn.apply(receiver, args);
}

function applyAssignOp(op: string, prev: unknown, rhs: unknown, ctx: EvalContext): unknown {
  switch (op) {
    case "=":
    case "??=":
    case "||=":
    case "&&=":
      return rhs;
    case "+=": {
      const res = (prev as any) + (rhs as any);
      if (typeof res === "string" && res.length > ctx.maxStringLength) {
        throw new WatchdogStepError("runtime watchdog: string allocation limit exceeded");
      }
      return res;
    }
    case "-=":
      return Number(prev) - Number(rhs);
    case "*=":
      return Number(prev) * Number(rhs);
    case "/=":
      return Number(prev) / Number(rhs);
    case "%=":
      return Number(prev) % Number(rhs);
    default:
      return rhs;
  }
}
