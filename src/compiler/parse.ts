import { KNOWN_COMPONENTS } from "../shared/catalog.ts";
import type { ComponentCatalog, Diagnostic } from "../shared/types.ts";
import type { ExprValue, Node } from "./ast.ts";
import { readTag } from "./repair.ts";
import { matchBalanced, matchQuoted, readIdent, skipWs } from "./scan.ts";

export type ParseResult = {
  nodes: Node[];
  diagnostics: Diagnostic[];
};

export function parseDil(source: string, catalog?: ComponentCatalog): ParseResult {
  const parser = new Parser(source, catalog);
  const nodes = parser.parseNodes(() => parser.eof());
  return { nodes, diagnostics: parser.diagnostics };
}

class Parser {
  i = 0;
  diagnostics: Diagnostic[] = [];
  src: string;
  catalog?: ComponentCatalog;

  constructor(src: string, catalog?: ComponentCatalog) {
    this.src = src;
    this.catalog = catalog;
  }

  private isKnownTag(name: string): boolean {
    return this.catalog ? name in this.catalog : KNOWN_COMPONENTS.has(name);
  }

  eof(): boolean {
    return this.i >= this.src.length;
  }

  parseNodes(stop: () => boolean): Node[] {
    const nodes: Node[] = [];
    while (!this.eof() && !stop()) {
      this.skipBlankKeepNewlines();
      if (this.eof() || stop()) break;
      if (this.startsWith("{/if}") || this.startsWith("{/each}") || this.startsWith("{:else")) break;
      if (this.looksLikeClosingTag()) break;
      const node = this.parseOne();
      if (!node) break;
      if (Array.isArray(node)) nodes.push(...node);
      else nodes.push(node);
    }
    return collapseParagraphs(nodes);
  }

  parseOne(): Node | Node[] | null {
    this.skipBlankKeepNewlines();
    if (this.eof()) return null;
    if (
      this.startsWith("{/if}") ||
      this.startsWith("{/each}") ||
      this.startsWith("{:else") ||
      this.looksLikeClosingTag()
    ) {
      return null;
    }
    if (this.looksLikeCodeFence()) return this.parseCodeFence();
    if (this.startsWith("{@body")) return this.parseBody();
    if (this.startsWith("{#if")) return this.parseIf();
    if (this.startsWith("{#each")) return this.parseEach();
    if (this.startsWith("{") && this.isBalancedNonJsonInterp()) return this.parseInterp();
    if (this.looksLikeTag()) return this.parseElement();
    if (this.looksLikeBareJs()) return this.parseBareJs();
    if (this.looksLikeHr()) return this.parseHr();
    if (this.looksLikeHeading()) return this.parseHeading();
    if (this.looksLikeBlockquote()) return this.parseBlockquote();
    if (this.looksLikeMarkdownTable()) return this.parseMarkdownTable();
    if (this.looksLikeList()) return this.parseList(this.currentLineIndent());
    return this.parseParagraph();
  }

  private atLineStart(): boolean {
    if (this.i === 0) return true;
    let k = this.i - 1;
    while (k >= 0 && (this.src[k] === " " || this.src[k] === "\t")) k -= 1;
    return k < 0 || this.src[k] === "\n";
  }

  private currentLineIndent(): number {
    let k = this.i - 1;
    let indent = 0;
    while (k >= 0 && this.src[k] !== "\n") {
      if (this.src[k] === " ") indent += 1;
      else if (this.src[k] === "\t") indent += 2;
      else return 0;
      k -= 1;
    }
    return indent;
  }

  looksLikeCodeFence(): boolean {
    if (!this.atLineStart()) return false;
    return /^(`{3,}|~{3,})/.test(this.src.slice(this.i));
  }

  parseCodeFence(): Node {
    const ch = this.src[this.i] as "`" | "~";
    let len = 0;
    while (this.src[this.i + len] === ch) len += 1;
    this.i += len;
    const headerLine = this.readLine();
    const lang = headerLine.trim().split(/\s+/)[0] ?? "";
    const codeLines: string[] = [];
    const closeRe = new RegExp(`^\\s{0,3}${ch}{${len},}\\s*$`);
    while (!this.eof()) {
      const lineStart = this.i;
      const line = this.readLine();
      if (closeRe.test(line)) {
        break;
      }
      // Keep raw line without trailing \r
      codeLines.push(line.replace(/\r$/, ""));
      if (this.i === lineStart) break;
    }
    return { type: "codeblock", lang, code: codeLines.join("\n") };
  }

  looksLikeHr(): boolean {
    if (!this.atLineStart()) return false;
    const nl = this.src.indexOf("\n", this.i);
    const line = (nl >= 0 ? this.src.slice(this.i, nl) : this.src.slice(this.i)).trim();
    return /^(?:-\s*){3,}$|^(?:\*\s*){3,}$|^(?:_\s*){3,}$/.test(line);
  }

  parseHr(): Node {
    this.readLine();
    return { type: "hr" };
  }

  looksLikeBlockquote(): boolean {
    if (!this.atLineStart()) return false;
    return this.src[this.i] === ">" && (this.src[this.i + 1] === " " || this.src[this.i + 1] === "\n" || this.src[this.i + 1] === ">");
  }

  parseBlockquote(): Node {
    const lines: string[] = [];
    while (!this.eof()) {
      let j = this.i;
      while (j < this.src.length && (this.src[j] === " " || this.src[j] === "\t")) j += 1;
      if (this.src[j] !== ">") break;
      this.i = j + 1;
      if (this.src[this.i] === " ") this.i += 1;
      lines.push(this.readLine());
    }
    const inner = parseDil(lines.join("\n"), this.catalog);
    return { type: "blockquote", children: inner.nodes };
  }

  looksLikeMarkdownTable(): boolean {
    if (!this.atLineStart()) return false;
    const firstNl = this.src.indexOf("\n", this.i);
    if (firstNl < 0) return false;
    const headerLine = this.src.slice(this.i, firstNl).trim();
    if (!headerLine.includes("|") || headerLine.startsWith("<")) return false;
    const secondNl = this.src.indexOf("\n", firstNl + 1);
    const delimLine = (secondNl >= 0 ? this.src.slice(firstNl + 1, secondNl) : this.src.slice(firstNl + 1)).trim();
    return /^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?$/.test(delimLine);
  }

  parseMarkdownTable(): Node {
    const headerLine = this.readLine();
    this.readLine(); // consume separator row `|---|---|`
    const columns = splitMarkdownTableRow(headerLine).map((cell) => parseInline(cell));
    const rows: Node[][][] = [];
    while (!this.eof()) {
      const saved = this.i;
      let j = this.i;
      while (j < this.src.length && (this.src[j] === " " || this.src[j] === "\t")) j += 1;
      const nl = this.src.indexOf("\n", j);
      const line = (nl >= 0 ? this.src.slice(j, nl) : this.src.slice(j)).trim();
      if (!line || !line.includes("|") || line.startsWith("<") || line.startsWith("{#") || line.startsWith("{/")) {
        this.i = saved;
        break;
      }
      this.i = j;
      const rawRow = this.readLine();
      const cells = splitMarkdownTableRow(rawRow);
      // Normalize row length to header column count
      const normalized = columns.map((_, idx) => parseInline(cells[idx] ?? ""));
      rows.push(normalized);
    }
    return { type: "md_table", columns, rows };
  }

  parseBody(): Node {
    const end = matchBalanced(this.src, this.i, "{", "}");
    const close = end > 0 ? end : this.src.length;
    const raw = this.src.slice(this.i + 6, close - (end > 0 ? 1 : 0)).trim();
    this.i = close;
    return { type: "body", code: raw };
  }

  parseBareJs(): Node {
    const start = this.i;
    while (!this.eof() && this.src[this.i] !== "\n") this.i += 1;
    const code = this.src.slice(start, this.i).trim();
    return { type: "body", code };
  }

  parseIf(): Node {
    const branches: { test: string | null; children: Node[] }[] = [];
    const first = this.readBraced();
    const test = first.replace(/^#if\s*/, "").trim();
    branches.push({ test, children: this.parseNodes(() => false) });
    while (this.startsWith("{:else")) {
      const marker = this.readBraced();
      if (marker.startsWith(":else if")) {
        branches.push({
          test: marker.replace(/^:else if\s*/, "").trim(),
          children: this.parseNodes(() => false),
        });
      } else {
        branches.push({ test: null, children: this.parseNodes(() => false) });
      }
    }
    if (this.startsWith("{/if}")) this.readBraced();
    return { type: "if", branches };
  }

  parseEach(): Node {
    const raw = this.readBraced().replace(/^#each\s*/, "").trim();
    const match = raw.match(/^(.+?)\s+as\s+([A-Za-z_][\w]*)\s*(?:,\s*([A-Za-z_][\w]*))?$/);
    const list = match?.[1]?.trim() ?? "[]";
    const item = match?.[2] ?? "item";
    const index = match?.[3] ?? null;
    const children = this.parseNodes(() => false);
    if (this.startsWith("{/each}")) this.readBraced();
    return { type: "each", list, item, index, children };
  }

  private isBalancedNonJsonInterp(): boolean {
    const end = matchBalanced(this.src, this.i, "{", "}");
    if (end < 0) return false;
    const slice = this.src.slice(this.i, end);
    if (isJsonObjectProse(slice)) return false;
    return true;
  }

  parseInterp(): Node {
    const end = matchBalanced(this.src, this.i, "{", "}");
    const expr = this.src.slice(this.i + 1, end - 1).trim();
    this.i = end;
    return { type: "interp", expr };
  }

  parseElement(): Node {
    this.i += 1;
    const ident = readIdent(this.src, this.i)!;
    this.i = ident.end;
    const props: Record<string, ExprValue> = {};
    let keyProp: ExprValue | undefined;
    while (!this.eof()) {
      this.i = skipWs(this.src, this.i);
      if (this.src[this.i] === ">") {
        this.i += 1;
        break;
      }
      if (this.src[this.i] === "/" && this.src[this.i + 1] === ">") {
        this.i += 2;
        return { type: "element", tag: ident.name, keyProp, props, children: [], selfClosing: true };
      }
      const attr = readIdent(this.src, this.i);
      if (!attr) break;
      this.i = skipWs(this.src, attr.end);
      let val: ExprValue;
      if (this.src[this.i] !== "=") {
        val = { kind: "literal", value: true };
      } else {
        this.i = skipWs(this.src, this.i + 1);
        val = this.parseAttrValue();
      }
      if (attr.name === "key") keyProp = val;
      else props[attr.name] = val;
    }
    if (ident.name === "AppBlock") {
      const closeMarker = "</AppBlock>";
      const closeIdx = this.src.indexOf(closeMarker, this.i);
      const rawHtml = (closeIdx >= 0 ? this.src.slice(this.i, closeIdx) : this.src.slice(this.i)).trim();
      this.i = closeIdx >= 0 ? closeIdx + closeMarker.length : this.src.length;
      props.html = { kind: "literal", value: rawHtml };
      if (!props.status) props.status = { kind: "literal", value: "ready" };
      return { type: "element", tag: ident.name, keyProp, props, children: [], selfClosing: true };
    }
    const children = this.parseNodes(() => false);
    if (this.startsWith(`</${ident.name}`)) {
      const close = this.src.indexOf(">", this.i);
      this.i = close >= 0 ? close + 1 : this.src.length;
    }
    return { type: "element", tag: ident.name, keyProp, props, children, selfClosing: false };
  }

  parseAttrValue(): ExprValue {
    if (this.src[this.i] === '"' || this.src[this.i] === "'") {
      const end = matchQuoted(this.src, this.i);
      const close = end > 0 ? end : this.src.length;
      const value = this.src.slice(this.i + 1, close - (end > 0 ? 1 : 0));
      this.i = close;
      if (value === "true") return { kind: "literal", value: true };
      if (value === "false") return { kind: "literal", value: false };
      return { kind: "literal", value };
    }
    if (this.src[this.i] === "{") {
      const end = matchBalanced(this.src, this.i, "{", "}");
      const close = end > 0 ? end : this.src.length;
      const code = this.src.slice(this.i + 1, close - (end > 0 ? 1 : 0)).trim();
      this.i = close;
      if (code === "true") return { kind: "literal", value: true };
      if (code === "false") return { kind: "literal", value: false };
      if (code === "null") return { kind: "literal", value: null };
      if (/^-?\d+(\.\d+)?$/.test(code)) return { kind: "literal", value: Number(code) };
      if ((code.startsWith('"') && code.endsWith('"')) || (code.startsWith("'") && code.endsWith("'"))) {
        return { kind: "literal", value: code.slice(1, -1) };
      }
      return { kind: "expr", code };
    }
    return { kind: "literal", value: true };
  }

  parseHeading(): Node {
    let level = 0;
    while (this.src[this.i] === "#") {
      level += 1;
      this.i += 1;
    }
    this.i = skipWs(this.src, this.i);
    const line = this.readLine();
    return { type: "heading", level, children: parseInline(line) };
  }

  parseList(baseIndent = 0): Node {
    const ordered = /^\d+\.\s/.test(this.src.slice(this.i));
    const items: Node[][] = [];

    while (!this.eof()) {
      const lineStart = this.i;
      if (ordered) {
        if (!/^\d+\.\s/.test(this.src.slice(this.i))) break;
        while (!this.eof() && this.src[this.i] !== " ") this.i += 1;
        this.i = skipWs(this.src, this.i);
      } else {
        if (!((this.src[this.i] === "-" || this.src[this.i] === "*" || this.src[this.i] === "+") && this.src[this.i + 1] === " ")) {
          break;
        }
        this.i += 2;
      }

      const itemNodes: Node[] = [...parseInline(this.readLine())];

      // Check for indented nested sub-list lines right below this item
      while (!this.eof()) {
        const peek = this.peekNextListLine();
        if (!peek || peek.indent <= baseIndent) break;
        this.i = peek.contentStart;
        itemNodes.push(this.parseList(peek.indent));
      }

      items.push(itemNodes);

      // Advance to next sibling item at same indent, or stop
      const nextSibling = this.peekNextListLine();
      if (!nextSibling || nextSibling.indent < baseIndent) {
        this.skipBlankKeepNewlines();
        break;
      }
      if (nextSibling.indent === baseIndent && nextSibling.ordered === ordered) {
        this.i = nextSibling.contentStart;
        if (this.i === lineStart) break;
        continue;
      }
      break;
    }
    return { type: "list", ordered, items };
  }

  private peekNextListLine(): { indent: number; ordered: boolean; contentStart: number } | null {
    let j = this.i;
    // Allow optional blank horizontal whitespace before newline, not double blank line
    if (this.src[j] === "\r") j += 1;
    if (this.src[j] === "\n" && this.src[j + 1] !== "\n") j += 1;
    let indent = 0;
    while (j < this.src.length && (this.src[j] === " " || this.src[j] === "\t")) {
      indent += this.src[j] === "\t" ? 2 : 1;
      j += 1;
    }
    const rest = this.src.slice(j);
    if (/^(-|\*|\+)\s/.test(rest)) {
      return { indent, ordered: false, contentStart: j };
    }
    if (/^\d+\.\s/.test(rest)) {
      return { indent, ordered: true, contentStart: j };
    }
    return null;
  }

  parseParagraph(): Node {
    const chunks: string[] = [];
    while (!this.eof()) {
      if (this.src[this.i] === "\n" && this.src[this.i + 1] === "\n") break;
      // Protect inline code spans inside paragraphs from triggering tag breaks
      if (this.src[this.i] === "`") {
        let tickLen = 1;
        while (this.src[this.i + tickLen] === "`") tickLen += 1;
        const needle = "`".repeat(tickLen);
        const endIdx = this.src.indexOf(needle, this.i + tickLen);
        if (endIdx >= 0 && !this.src.slice(this.i, endIdx).includes("\n\n")) {
          chunks.push(this.src.slice(this.i, endIdx + tickLen));
          this.i = endIdx + tickLen;
          continue;
        }
      }
      // Protect `${...}` template interpolations inside paragraphs so `a<box>0` or HTML strings never trigger tag breaks
      if (this.src[this.i] === "$" && this.src[this.i + 1] === "{") {
        const end = matchBalanced(this.src, this.i + 1, "{", "}");
        if (end > 0) {
          chunks.push(this.src.slice(this.i, end));
          this.i = end;
          continue;
        }
      }
      // Protect non-control `{expr}` interpolations inside paragraphs from triggering tag breaks
      if (
        this.src[this.i] === "{" &&
        !this.startsWith("{@body") &&
        !this.startsWith("{#") &&
        !this.startsWith("{/") &&
        !this.startsWith("{:")
      ) {
        const end = matchBalanced(this.src, this.i, "{", "}");
        if (end > 0) {
          chunks.push(this.src.slice(this.i, end));
          this.i = end;
          continue;
        }
      }
      if (
        this.looksLikeTag() ||
        this.looksLikeClosingTag() ||
        this.startsWith("{@body") ||
        this.startsWith("{#") ||
        this.startsWith("{/") ||
        this.startsWith("{:")
      ) {
        break;
      }
      if (this.src[this.i] === "\n") {
        const nextLineIdx = skipHorizontalWs(this.src, this.i + 1);
        if (
          this.looksLikeCodeFenceAt(nextLineIdx) ||
          this.looksLikeHeadingAt(nextLineIdx) ||
          this.looksLikeHrAt(nextLineIdx) ||
          this.looksLikeBlockquoteAt(nextLineIdx) ||
          this.looksLikeListAt(nextLineIdx) ||
          this.looksLikeBareJsAt(nextLineIdx)
        ) {
          this.i += 1;
          break;
        }
      }
      chunks.push(this.src[this.i]);
      this.i += 1;
    }
    const text = chunks.join("").replace(/^\n+/, "").replace(/\n+$/, "");
    return { type: "paragraph", children: parseInline(text) };
  }

  readLine(): string {
    const start = this.i;
    while (!this.eof() && this.src[this.i] !== "\n") this.i += 1;
    if (this.src[this.i] === "\n") this.i += 1;
    return this.src.slice(start, this.i).replace(/\r?\n$/, "");
  }

  readBraced(): string {
    const end = matchBalanced(this.src, this.i, "{", "}");
    if (end < 0) {
      const raw = this.src.slice(this.i + 1);
      this.i = this.src.length;
      return raw;
    }
    const raw = this.src.slice(this.i + 1, end - 1);
    this.i = end;
    return raw;
  }

  startsWith(s: string): boolean {
    return this.src.startsWith(s, this.i);
  }

  looksLikeClosingTag(): boolean {
    if (!this.startsWith("</")) return false;
    const tag = readTag(this.src, this.i);
    return tag.status === "complete" && tag.closing;
  }

  looksLikeTag(): boolean {
    if (this.src[this.i] !== "<" || !/[A-Za-z]/.test(this.src[this.i + 1] ?? "")) return false;
    const tag = readTag(this.src, this.i);
    if (tag.status !== "complete" || tag.closing) return false;
    // Ignore TypeScript generics in prose like `List<String>` or `Promise<void>`
    if (
      !tag.selfClosing &&
      !tag.hasAttrs &&
      this.i > 0 &&
      /[A-Za-z0-9_$]/.test(this.src[this.i - 1]) &&
      !this.isKnownTag(tag.name) &&
      !this.src.includes(`</${tag.name}>`, tag.end)
    ) {
      return false;
    }
    return true;
  }

  private looksLikeCodeFenceAt(pos: number): boolean {
    return /^(`{3,}|~{3,})/.test(this.src.slice(pos));
  }

  private looksLikeHeadingAt(pos: number): boolean {
    return /^#{1,6}\s/.test(this.src.slice(pos));
  }

  private looksLikeHrAt(pos: number): boolean {
    const nl = this.src.indexOf("\n", pos);
    const line = (nl >= 0 ? this.src.slice(pos, nl) : this.src.slice(pos)).trim();
    return /^(?:-\s*){3,}$|^(?:\*\s*){3,}$|^(?:_\s*){3,}$/.test(line);
  }

  private looksLikeBlockquoteAt(pos: number): boolean {
    return this.src[pos] === ">" && (this.src[pos + 1] === " " || this.src[pos + 1] === "\n");
  }

  private looksLikeListAt(pos: number): boolean {
    const s = this.src.slice(pos);
    return /^(-|\*|\+)\s/.test(s) || /^\d+\.\s/.test(s);
  }

  private looksLikeBareJsAt(pos: number): boolean {
    return /^(const|let|var)\s/.test(this.src.slice(pos));
  }

  looksLikeHeading(): boolean {
    return this.atLineStart() && /^#{1,6}\s/.test(this.src.slice(this.i));
  }

  looksLikeList(): boolean {
    if (!this.atLineStart()) return false;
    const s = this.src.slice(this.i);
    return /^(-|\*|\+)\s/.test(s) || /^\d+\.\s/.test(s);
  }

  looksLikeBareJs(): boolean {
    if (!this.atLineStart()) return false;
    return /^(const|let|var)\s/.test(this.src.slice(this.i));
  }

  skipBlankKeepNewlines() {
    while (!this.eof()) {
      const before = this.i;
      while (!this.eof() && (this.src[this.i] === " " || this.src[this.i] === "\t" || this.src[this.i] === "\r")) {
        this.i += 1;
      }
      while (this.src[this.i] === "\n" && this.src[this.i + 1] === "\n") this.i += 1;
      if (this.src[this.i] === "\n" && this.looksAheadStructural()) {
        this.i += 1;
        while (!this.eof() && (this.src[this.i] === " " || this.src[this.i] === "\t" || this.src[this.i] === "\r")) {
          this.i += 1;
        }
      }
      if (this.i === before) break;
    }
  }

  looksAheadStructural(): boolean {
    const j = skipHorizontalWs(this.src, this.i + 1);
    return (
      this.src[j] === "<" ||
      this.src[j] === "{" ||
      this.src[j] === "#" ||
      this.src[j] === ">" ||
      this.src[j] === "|" ||
      this.looksLikeCodeFenceAt(j) ||
      this.looksLikeListAt(j) ||
      this.looksLikeHrAt(j) ||
      /^(const|let|var)\s/.test(this.src.slice(j))
    );
  }
}

function skipHorizontalWs(src: string, i: number): number {
  while (i < src.length && (src[i] === " " || src[i] === "\t" || src[i] === "\r")) i += 1;
  return i;
}

function splitMarkdownTableRow(raw: string): string[] {
  let trimmed = raw.trim();
  if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
  if (trimmed.endsWith("|") && !trimmed.endsWith("\\|")) trimmed = trimmed.slice(0, -1);
  const cells: string[] = [];
  let cur = "";
  let i = 0;
  while (i < trimmed.length) {
    if (trimmed[i] === "\\" && trimmed[i + 1] === "|") {
      cur += "|";
      i += 2;
      continue;
    }
    if (trimmed[i] === "`") {
      const end = trimmed.indexOf("`", i + 1);
      if (end >= 0) {
        cur += trimmed.slice(i, end + 1);
        i = end + 1;
        continue;
      }
    }
    if (trimmed[i] === "|") {
      cells.push(cur.trim());
      cur = "";
      i += 1;
      continue;
    }
    cur += trimmed[i];
    i += 1;
  }
  cells.push(cur.trim());
  return cells;
}

/**
 * Detects JSON object examples written directly in prose (e.g. `返回 {"code": 0} 即成功`)
 * so they render as literal text instead of failing as a JSX `{ "code": 0 }` SyntaxError.
 */
function isJsonObjectProse(bracedText: string): boolean {
  return /^\{\s*"(?:[^"\\]|\\.)*"\s*:/.test(bracedText);
}

export function parseInline(text: string): Node[] {
  const nodes: Node[] = [];
  let i = 0;
  let buf = "";
  const flush = () => {
    if (buf) {
      nodes.push({ type: "text", value: buf });
      buf = "";
    }
  };

  while (i < text.length) {
    // Escaped punctuation `\{`, `\}`, `\[`, `\*`, `` \` ``
    if (text[i] === "\\" && i + 1 < text.length && "{}[]*`\\".includes(text[i + 1])) {
      buf += text[i + 1];
      i += 2;
      continue;
    }

    // Multi-backtick or single-backtick inline code
    if (text[i] === "`") {
      let tickLen = 1;
      while (text[i + tickLen] === "`") tickLen += 1;
      const needle = "`".repeat(tickLen);
      const end = text.indexOf(needle, i + tickLen);
      if (end >= 0) {
        flush();
        const rawCode = text.slice(i + tickLen, end);
        nodes.push({
          type: "code",
          value: tickLen > 1 && rawCode.startsWith(" ") && rawCode.endsWith(" ") ? rawCode.slice(1, -1) : rawCode,
        });
        i = end + tickLen;
        continue;
      }
    }

    // Inline Markdown image `![alt](src)`
    if (text[i] === "!" && text[i + 1] === "[") {
      const link = matchMarkdownLink(text, i + 1);
      if (link) {
        flush();
        nodes.push({
          type: "element",
          tag: "image",
          props: {
            src: { kind: "literal", value: link.href },
            alt: { kind: "literal", value: link.label },
          },
          children: [],
          selfClosing: true,
        });
        i = link.end;
        continue;
      }
    }

    // Inline Markdown link `[label](href "title")`
    if (text[i] === "[") {
      const link = matchMarkdownLink(text, i);
      if (link) {
        flush();
        nodes.push({
          type: "link",
          href: link.href,
          ...(link.title ? { title: link.title } : {}),
          children: parseInline(link.label),
        });
        i = link.end;
        continue;
      }
    }

    // Bold `**...**`
    if (text.startsWith("**", i)) {
      const end = text.indexOf("**", i + 2);
      if (end >= 0) {
        flush();
        nodes.push({ type: "bold", children: parseInline(text.slice(i + 2, end)) });
        i = end + 2;
        continue;
      }
    }

    // Italic `*...*`
    if (text[i] === "*" && text[i + 1] !== "*") {
      const end = text.indexOf("*", i + 1);
      if (end >= 0) {
        flush();
        nodes.push({ type: "italic", children: parseInline(text.slice(i + 1, end)) });
        i = end + 1;
        continue;
      }
    }

    // `${expr}` interpolation
    if (text.startsWith("${", i)) {
      const end = matchBalanced(text, i + 1, "{", "}");
      if (end > 0) {
        flush();
        nodes.push({ type: "interp", expr: text.slice(i + 2, end - 1).trim() });
        i = end;
        continue;
      }
    }

    // `{expr}` interpolation (excluding JSON prose literals like `{"code": 0}`)
    if (text[i] === "{") {
      const end = matchBalanced(text, i, "{", "}");
      if (end > 0) {
        const rawSlice = text.slice(i, end);
        if (!isJsonObjectProse(rawSlice)) {
          const inner = rawSlice.slice(1, -1).trim();
          if (inner.length > 0) {
            flush();
            nodes.push({ type: "interp", expr: inner });
            i = end;
            continue;
          }
        }
        buf += rawSlice;
        i = end;
        continue;
      }
    }

    buf += text[i];
    i += 1;
  }
  flush();
  return nodes;
}

function matchMarkdownLink(
  text: string,
  openBracketIdx: number,
): { label: string; href: string; title?: string; end: number } | null {
  if (text[openBracketIdx] !== "[") return null;
  let depth = 0;
  let closeBracket = -1;
  for (let j = openBracketIdx; j < text.length; j += 1) {
    if (text[j] === "\\") {
      j += 1;
      continue;
    }
    if (text[j] === "[") depth += 1;
    else if (text[j] === "]") {
      depth -= 1;
      if (depth === 0) {
        closeBracket = j;
        break;
      }
    }
  }
  if (closeBracket < 0 || text[closeBracket + 1] !== "(") return null;
  let parenDepth = 0;
  let closeParen = -1;
  for (let j = closeBracket + 1; j < text.length; j += 1) {
    if (text[j] === "\\") {
      j += 1;
      continue;
    }
    if (text[j] === '"' || text[j] === "'") {
      const qEnd = matchQuoted(text, j);
      if (qEnd > 0) {
        j = qEnd - 1;
        continue;
      }
    }
    if (text[j] === "(") parenDepth += 1;
    else if (text[j] === ")") {
      parenDepth -= 1;
      if (parenDepth === 0) {
        closeParen = j;
        break;
      }
    }
  }
  if (closeParen < 0) return null;
  const label = text.slice(openBracketIdx + 1, closeBracket);
  const rawDest = text.slice(closeBracket + 2, closeParen).trim();
  const titleMatch = rawDest.match(/^(\S+)\s+(?:"([^"]*)"|'([^']*)')$/);
  const href = titleMatch ? titleMatch[1] : rawDest;
  const title = titleMatch ? (titleMatch[2] ?? titleMatch[3]) : undefined;
  return { label, href, title, end: closeParen + 1 };
}

function collapseParagraphs(nodes: Node[]): Node[] {
  return nodes.filter((node) => {
    if (node.type === "paragraph") {
      const text = node.children.map((c) => (c.type === "text" ? c.value : "x")).join("").trim();
      return text.length > 0 || node.children.some((c) => c.type !== "text");
    }
    if (node.type === "text") return node.value.trim().length > 0;
    return true;
  });
}
