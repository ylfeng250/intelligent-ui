import type { Diagnostic } from "../shared/types.ts";
import type { ExprValue, Node } from "./ast.ts";
import { matchBalanced, matchQuoted, readIdent, skipWs } from "./scan.ts";

export type ParseResult = {
  nodes: Node[];
  diagnostics: Diagnostic[];
};

export function parseDil(source: string): ParseResult {
  const parser = new Parser(source);
  const nodes = parser.parseNodes(() => parser.eof());
  return { nodes, diagnostics: parser.diagnostics };
}

class Parser {
  i = 0;
  diagnostics: Diagnostic[] = [];
  src: string;

  constructor(src: string) {
    this.src = src;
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
      if (this.startsWith("</")) break;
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
    if (this.startsWith("{/if}") || this.startsWith("{/each}") || this.startsWith("{:else") || this.startsWith("</")) return null;
    if (this.startsWith("{@body")) return this.parseBody();
    if (this.startsWith("{#if")) return this.parseIf();
    if (this.startsWith("{#each")) return this.parseEach();
    if (this.startsWith("{")) return this.parseInterp();
    if (this.looksLikeTag()) return this.parseElement();
    if (this.looksLikeBareJs()) return this.parseBareJs();
    if (this.looksLikeHeading()) return this.parseHeading();
    if (this.looksLikeList()) return this.parseList();
    return this.parseParagraph();
  }

  parseBody(): Node {
    const end = matchBalanced(this.src, this.i, "{", "}");
    const raw = this.src.slice(this.i + 6, end - 1).trim();
    this.i = end;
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
        branches.push({ test: marker.replace(/^:else if\s*/, "").trim(), children: this.parseNodes(() => false) });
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
    while (!this.eof()) {
      this.i = skipWs(this.src, this.i);
      if (this.src[this.i] === ">") {
        this.i += 1;
        break;
      }
      if (this.src[this.i] === "/" && this.src[this.i + 1] === ">") {
        this.i += 2;
        return { type: "element", tag: ident.name, props, children: [], selfClosing: true };
      }
      const attr = readIdent(this.src, this.i);
      if (!attr) break;
      this.i = skipWs(this.src, attr.end);
      if (this.src[this.i] !== "=") {
        props[attr.name] = { kind: "literal", value: true };
        continue;
      }
      this.i = skipWs(this.src, this.i + 1);
      props[attr.name] = this.parseAttrValue();
    }
    if (ident.name === "AppBlock") {
      const closeMarker = "</AppBlock>";
      const closeIdx = this.src.indexOf(closeMarker, this.i);
      const rawHtml = (closeIdx >= 0 ? this.src.slice(this.i, closeIdx) : this.src.slice(this.i)).trim();
      this.i = closeIdx >= 0 ? closeIdx + closeMarker.length : this.src.length;
      props.html = { kind: "literal", value: rawHtml };
      if (!props.status) props.status = { kind: "literal", value: "ready" };
      return { type: "element", tag: ident.name, props, children: [], selfClosing: true };
    }
    const children = this.parseNodes(() => false);
    if (this.startsWith(`</${ident.name}`)) {
      const close = this.src.indexOf(">", this.i);
      this.i = close >= 0 ? close + 1 : this.src.length;
    }
    return { type: "element", tag: ident.name, props, children, selfClosing: false };
  }

  parseAttrValue(): ExprValue {
    if (this.src[this.i] === '"' || this.src[this.i] === "'") {
      const end = matchQuoted(this.src, this.i);
      const value = this.src.slice(this.i + 1, end - 1);
      this.i = end;
      if (value === "true") return { kind: "literal", value: true };
      if (value === "false") return { kind: "literal", value: false };
      return { kind: "literal", value };
    }
    if (this.src[this.i] === "{") {
      const end = matchBalanced(this.src, this.i, "{", "}");
      const code = this.src.slice(this.i + 1, end - 1).trim();
      this.i = end;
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

  parseList(): Node {
    const ordered = /^\d+\.\s/.test(this.src.slice(this.i));
    const items: Node[][] = [];
    while (!this.eof()) {
      const lineStart = this.i;
      if (ordered) {
        if (!/^\d+\.\s/.test(this.src.slice(this.i))) break;
        while (this.src[this.i] !== " ") this.i += 1;
        this.i = skipWs(this.src, this.i);
      } else {
        if (!(this.src[this.i] === "-" || this.src[this.i] === "*") || this.src[this.i + 1] !== " ") break;
        this.i += 2;
      }
      items.push(parseInline(this.readLine()));
      this.skipBlankKeepNewlines();
      if (this.eof() || this.looksLikeTag() || this.startsWith("{")) break;
      if (this.i === lineStart) break;
    }
    return { type: "list", ordered, items };
  }

  parseParagraph(): Node {
    const chunks: string[] = [];
    while (!this.eof()) {
      if (this.src[this.i] === "\n" && this.src[this.i + 1] === "\n") break;
      if (this.looksLikeTag() || this.startsWith("</") || this.startsWith("{@body") || this.startsWith("{#") || this.startsWith("{/") || this.startsWith("{:")) break;
      if (this.looksLikeHeading() && (this.i === 0 || this.src[this.i - 1] === "\n")) break;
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
    return this.src.slice(start, this.i).replace(/\n$/, "");
  }

  readBraced(): string {
    const end = matchBalanced(this.src, this.i, "{", "}");
    const raw = this.src.slice(this.i + 1, end - 1);
    this.i = end;
    return raw;
  }

  startsWith(s: string): boolean {
    return this.src.startsWith(s, this.i);
  }

  looksLikeTag(): boolean {
    return this.src[this.i] === "<" && /[A-Za-z]/.test(this.src[this.i + 1] ?? "");
  }

  looksLikeHeading(): boolean {
    return this.src[this.i] === "#" && (this.i === 0 || this.src[this.i - 1] === "\n");
  }

  looksLikeList(): boolean {
    if (this.i !== 0 && this.src[this.i - 1] !== "\n") return false;
    return /^(-|\*)\s/.test(this.src.slice(this.i)) || /^\d+\.\s/.test(this.src.slice(this.i));
  }

  looksLikeBareJs(): boolean {
    if (this.i !== 0 && this.src[this.i - 1] !== "\n") return false;
    return /^(const|let|var)\s/.test(this.src.slice(this.i));
  }

  skipBlankKeepNewlines() {
    while (!this.eof()) {
      const before = this.i;
      while (!this.eof() && (this.src[this.i] === " " || this.src[this.i] === "\t" || this.src[this.i] === "\r")) this.i += 1;
      while (this.src[this.i] === "\n" && this.src[this.i + 1] === "\n") this.i += 1;
      if (this.src[this.i] === "\n" && this.looksAheadStructural()) {
        this.i += 1;
        while (!this.eof() && (this.src[this.i] === " " || this.src[this.i] === "\t" || this.src[this.i] === "\r")) this.i += 1;
      }
      if (this.i === before) break;
    }
  }

  looksAheadStructural(): boolean {
    const j = skipWs(this.src, this.i + 1);
    return this.src[j] === "<" || this.src[j] === "{" || this.src[j] === "#" || /^(const|let|var)\s/.test(this.src.slice(j));
  }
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
    if (text.startsWith("**", i)) {
      const end = text.indexOf("**", i + 2);
      if (end >= 0) {
        flush();
        nodes.push({ type: "bold", children: parseInline(text.slice(i + 2, end)) });
        i = end + 2;
        continue;
      }
    }
    if (text[i] === "*" && text[i + 1] !== "*") {
      const end = text.indexOf("*", i + 1);
      if (end >= 0) {
        flush();
        nodes.push({ type: "italic", children: parseInline(text.slice(i + 1, end)) });
        i = end + 1;
        continue;
      }
    }
    if (text[i] === "`") {
      const end = text.indexOf("`", i + 1);
      if (end >= 0) {
        flush();
        nodes.push({ type: "code", value: text.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }
    if (text.startsWith("${", i)) {
      const end = matchBalanced(text, i + 1, "{", "}");
      if (end > 0) {
        flush();
        nodes.push({ type: "interp", expr: text.slice(i + 2, end - 1).trim() });
        i = end;
        continue;
      }
    }
    if (text[i] === "{") {
      const end = matchBalanced(text, i, "{", "}");
      if (end > 0) {
        flush();
        nodes.push({ type: "interp", expr: text.slice(i + 1, end - 1).trim() });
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
