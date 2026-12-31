import { KNOWN_COMPONENTS } from "../shared/catalog.ts";
import type { ComponentCatalog, Diagnostic } from "../shared/types.ts";
import { matchBalanced, matchQuoted, readIdent, skipWs } from "./scan.ts";

type OpenTag = {
  name: string;
  openStart: number;
  afterOpen: number;
};

export type RepairResult = {
  source: string;
  diagnostics: Diagnostic[];
  incomplete: boolean;
};

export type RepairOptions = {
  implicitClose?: boolean;
  streaming?: boolean;
  catalog?: ComponentCatalog;
};

export function repairPartial(input: string, options: RepairOptions = {}): RepairResult {
  const diagnostics: Diagnostic[] = [];
  const openTags: OpenTag[] = [];
  let i = 0;
  let out = "";
  let incomplete = false;

  const isKnownTag = (name: string) =>
    options.catalog ? name in options.catalog : KNOWN_COMPONENTS.has(name);

  const dropRest = (code: string, message: string) => {
    diagnostics.push({ code, message });
    incomplete = true;
  };

  while (i < input.length) {
    // 1. Fenced Markdown code blocks (```lang ... ``` or ~~~lang ... ~~~) at line start:
    //    Never treat `{...}`, `<tag>`, or `const ...` inside code fences as MDX constructs!
    if (i === 0 || input[i - 1] === "\n") {
      const fence = matchFenceStart(input, i);
      if (fence) {
        const closeFence = findClosingFence(input, fence.afterHeader, fence.markerChar, fence.markerLen);
        if (closeFence >= 0) {
          out += input.slice(i, closeFence);
          i = closeFence;
          continue;
        }
        // Still streaming an unclosed fenced code block: auto-close fence cleanly
        const body = input.slice(i);
        out += body.endsWith("\n")
          ? `${body}${fence.markerChar.repeat(fence.markerLen)}\n`
          : `${body}\n${fence.markerChar.repeat(fence.markerLen)}\n`;
        incomplete = true;
        break;
      }
    }

    // 1b. Top-level single-line bare JS declarations (`const` / `let` / `var ...`):
    //     Never scan `<` inside bare JS lines as JSX tags (so `const ok = a<box` works cleanly).
    if (
      (i === 0 || input[i - 1] === "\n") &&
      openTags.length === 0 &&
      /^[ \t]*(?:const|let|var)\s/.test(input.slice(i, i + 20))
    ) {
      const nl = input.indexOf("\n", i);
      if (nl >= 0) {
        out += input.slice(i, nl + 1);
        i = nl + 1;
        continue;
      }
      out += input.slice(i);
      i = input.length;
      break;
    }

    // 2. Inline backtick code spans (`...`): protect `<tag>` and `{` inside inline code
    if (input[i] === "`") {
      let tickLen = 1;
      while (input[i + tickLen] === "`") tickLen += 1;
      const needle = "`".repeat(tickLen);
      const closeIdx = findInlineCodeEnd(input, i + tickLen, needle);
      if (closeIdx >= 0) {
        out += input.slice(i, closeIdx + tickLen);
        i = closeIdx + tickLen;
        continue;
      }
      // Unclosed inline backtick on current line at EOF during streaming: auto-close backtick
      if (!input.slice(i + tickLen).includes("\n") && options.streaming !== false) {
        out += `${input.slice(i)}${needle}`;
        incomplete = true;
        break;
      }
      out += needle;
      i += tickLen;
      continue;
    }

    // 3. Control / DIL body blocks
    if (
      input.startsWith("{@body", i) ||
      input.startsWith("{#if", i) ||
      input.startsWith("{#each", i) ||
      input.startsWith("{:else", i) ||
      input.startsWith("{/if", i) ||
      input.startsWith("{/each", i)
    ) {
      const end = matchBalanced(input, i, "{", "}");
      if (end < 0) {
        dropRest(
          input.startsWith("{@body", i) ? "unclosed_block" : "unterminated_braced_value",
          "unterminated braced construct",
        );
        break;
      }
      out += input.slice(i, end);
      i = end;
      continue;
    }

    // 4. `${expr}` template interpolation
    if (input.startsWith("${", i)) {
      const end = matchBalanced(input, i + 1, "{", "}");
      if (end < 0) {
        dropRest("unterminated_braced_value", "unterminated template interpolation");
        break;
      }
      out += input.slice(i, end);
      i = end;
      continue;
    }

    // 5. Bare `{...}` interpolation vs literal `{` in prose
    if (input[i] === "{") {
      const end = matchBalanced(input, i, "{", "}");
      if (end < 0) {
        if (looksLikeLiteralOpenBraceInProse(input, i, options.streaming !== false)) {
          out += "{";
          i += 1;
          continue;
        }
        dropRest("unterminated_braced_value", "unterminated interpolation");
        break;
      }
      out += input.slice(i, end);
      i = end;
      continue;
    }

    // 6. JSX tags `<Tag ...>` vs TypeScript generics `List<String>` / `Map<string, number>`
    if (input[i] === "<" && i === input.length - 1 && options.streaming !== false) {
      dropRest("unterminated_tag", "dangling < at stream boundary");
      break;
    }
    if (input[i] === "<" && (input[i + 1] === "/" || /[A-Za-z]/.test(input[i + 1] ?? ""))) {
      const tag = readTag(input, i);
      if (tag.status === "not_a_tag") {
        out += "<";
        i += 1;
        continue;
      }
      if (tag.status === "incomplete_eof") {
        // Guard prose like `List<Str` at EOF when immediately attached to an identifier
        if (i > 0 && /[A-Za-z0-9_$]/.test(input[i - 1]) && tag.name && !isKnownTag(tag.name)) {
          out += "<";
          i += 1;
          continue;
        }
        dropRest("unterminated_tag", "unterminated tag");
        break;
      }

      // Guard complete generic type annotations like `List<String>` or `Promise<void>` in prose:
      // Immediately preceded by an identifier char, no attributes, not in catalog, and no matching `</Name>`
      if (
        !tag.closing &&
        !tag.selfClosing &&
        !tag.hasAttrs &&
        i > 0 &&
        /[A-Za-z0-9_$]/.test(input[i - 1]) &&
        !isKnownTag(tag.name) &&
        !input.includes(`</${tag.name}>`, tag.end)
      ) {
        out += input.slice(i, tag.end);
        i = tag.end;
        continue;
      }

      if (tag.closing) {
        const idx = findLast(openTags, tag.name);
        if (idx >= 0) {
          while (openTags.length - 1 > idx) {
            const dangling = openTags.pop()!;
            closeOrDrop(dangling);
          }
          openTags.pop();
        }
        out += input.slice(i, tag.end);
        i = tag.end;
        continue;
      }
      if (!tag.selfClosing && tag.name === "AppBlock") {
        const closeMarker = "</AppBlock>";
        const closeIdx = input.indexOf(closeMarker, tag.end);
        if (closeIdx < 0) {
          const openTagText = input.slice(i, tag.end);
          out += `${openTagText.slice(0, -1)} status="streaming"/>`;
          dropRest("unterminated_tag", "streaming <AppBlock>");
          break;
        }
        out += input.slice(i, closeIdx + closeMarker.length);
        i = closeIdx + closeMarker.length;
        continue;
      }
      out += input.slice(i, tag.end);
      if (!tag.selfClosing) {
        openTags.push({
          name: tag.name,
          openStart: out.length - (tag.end - i),
          afterOpen: out.length,
        });
      }
      i = tag.end;
      continue;
    }

    out += input[i];
    i += 1;
  }

  function closeOrDrop(tag: OpenTag) {
    const inner = out.slice(tag.afterOpen).trim();
    if (!inner && !options.implicitClose) {
      out = out.slice(0, tag.openStart);
      diagnostics.push({ code: "unterminated_tag", message: `dropped empty <${tag.name}>` });
    } else {
      out += `</${tag.name}>`;
      diagnostics.push({
        code: "unterminated_tag",
        message: options.implicitClose
          ? `implicit-closed <${tag.name}>`
          : `auto-closed <${tag.name}>`,
      });
    }
    incomplete = true;
  }

  while (openTags.length) {
    closeOrDrop(openTags.pop()!);
  }

  if (options.streaming !== false) {
    const trimmed = dropIncompleteJsLine(out);
    if (trimmed !== out) {
      diagnostics.push({ code: "unclosed_block", message: "dropped incomplete JS statement" });
      incomplete = true;
      out = trimmed;
    }
  }

  return { source: out, diagnostics, incomplete };
}

function matchFenceStart(
  src: string,
  lineStart: number,
): { markerChar: "`" | "~"; markerLen: number; afterHeader: number } | null {
  let j = lineStart;
  let spaces = 0;
  while (j < src.length && src[j] === " " && spaces < 3) {
    j += 1;
    spaces += 1;
  }
  const ch = src[j];
  if (ch !== "`" && ch !== "~") return null;
  let len = 0;
  while (src[j + len] === ch) len += 1;
  if (len < 3) return null;
  const nl = src.indexOf("\n", j + len);
  const header = (nl >= 0 ? src.slice(j + len, nl) : src.slice(j + len)).trim();
  // Backtick fence info string cannot contain backticks per CommonMark
  if (ch === "`" && header.includes("`")) return null;
  return {
    markerChar: ch,
    markerLen: len,
    afterHeader: nl >= 0 ? nl + 1 : src.length,
  };
}

function findClosingFence(
  src: string,
  from: number,
  markerChar: "`" | "~",
  markerLen: number,
): number {
  let pos = from;
  while (pos < src.length) {
    const nl = src.indexOf("\n", pos);
    const lineEnd = nl >= 0 ? nl : src.length;
    const line = src.slice(pos, lineEnd);
    const m = line.match(/^ {0,3}(`{3,}|~{3,})\s*$/);
    if (m && m[1][0] === markerChar && m[1].length >= markerLen) {
      return nl >= 0 ? nl + 1 : src.length;
    }
    if (nl < 0) break;
    pos = nl + 1;
  }
  return -1;
}

function findInlineCodeEnd(src: string, from: number, needle: string): number {
  let pos = from;
  while (pos < src.length) {
    if (src[pos] === "\n" && src[pos + 1] === "\n") return -1;
    if (src.startsWith(needle, pos) && src[pos + needle.length] !== "`") {
      return pos;
    }
    pos += 1;
  }
  return -1;
}

function looksLikeLiteralOpenBraceInProse(src: string, braceIdx: number, isStreaming: boolean): boolean {
  const rest = src.slice(braceIdx + 1);
  if (!rest) return false;
  // Prose brace followed by space + CJK/prose or punctuation, or spanning past a newline/sentence end
  if (/^\s+[\u4e00-\u9fff，。！？；：、）】》]/.test(rest)) return true;
  if (/^[^\n}]*[。！？；]/.test(rest)) return true;
  if (rest.includes("\n")) {
    const firstLine = rest.slice(0, rest.indexOf("\n"));
    // Single-line bare `{` followed by newline in prose (not `{#`, `{@`, `{:`, `{/`)
    if (/^\s/.test(firstLine) || /[\u4e00-\u9fff。，！？；：.!?;]$/.test(firstLine.trim())) {
      return true;
    }
  }
  if (!isStreaming && /^\s/.test(rest)) return true;
  return false;
}

function findLast(tags: OpenTag[], name: string): number {
  for (let i = tags.length - 1; i >= 0; i -= 1) {
    if (tags[i].name === name) return i;
  }
  return -1;
}

export type TagScanResult = {
  status: "complete" | "incomplete_eof" | "not_a_tag";
  closing: boolean;
  selfClosing: boolean;
  hasAttrs: boolean;
  name: string;
  end: number;
};

export function readTag(src: string, start: number): TagScanResult {
  let i = start + 1;
  const closing = src[i] === "/";
  if (closing) i += 1;
  if (i >= src.length) {
    return { status: "incomplete_eof", closing, selfClosing: false, hasAttrs: false, name: "", end: start };
  }
  const ident = readIdent(src, i);
  if (!ident) {
    return { status: "not_a_tag", closing, selfClosing: false, hasAttrs: false, name: "", end: start };
  }
  i = ident.end;
  if (closing) {
    i = skipWs(src, i);
    if (i >= src.length) {
      return { status: "incomplete_eof", closing, selfClosing: false, hasAttrs: false, name: ident.name, end: start };
    }
    if (src[i] !== ">") {
      return { status: "not_a_tag", closing, selfClosing: false, hasAttrs: false, name: ident.name, end: start };
    }
    return { status: "complete", closing: true, selfClosing: false, hasAttrs: false, name: ident.name, end: i + 1 };
  }

  let hasAttrs = false;
  let hadDelimiter = false;
  while (i < src.length) {
    const wsStart = i;
    i = skipWs(src, i);
    const sawWs = i > wsStart || hadDelimiter;
    hadDelimiter = false;
    if (i >= src.length) {
      return { status: "incomplete_eof", closing: false, selfClosing: false, hasAttrs, name: ident.name, end: start };
    }
    if (src[i] === ">") {
      return { status: "complete", closing: false, selfClosing: false, hasAttrs, name: ident.name, end: i + 1 };
    }
    if (src[i] === "/" && src[i + 1] === ">") {
      return { status: "complete", closing: false, selfClosing: true, hasAttrs, name: ident.name, end: i + 2 };
    }
    if (src[i] === "/" && i + 1 >= src.length) {
      return { status: "incomplete_eof", closing: false, selfClosing: true, hasAttrs, name: ident.name, end: start };
    }
    // Attributes must be separated from tag name / previous attribute by whitespace
    if (!sawWs) {
      return { status: "not_a_tag", closing: false, selfClosing: false, hasAttrs, name: ident.name, end: start };
    }
    const attr = readIdent(src, i);
    if (!attr) {
      // e.g. `<string, number>` hits `,` after whitespace or `<a < b>` hits `<`
      return { status: "not_a_tag", closing: false, selfClosing: false, hasAttrs, name: ident.name, end: start };
    }
    hasAttrs = true;
    const afterAttr = attr.end;
    i = skipWs(src, afterAttr);
    if (i >= src.length) {
      return { status: "incomplete_eof", closing: false, selfClosing: false, hasAttrs, name: ident.name, end: start };
    }
    if (src[i] === "=") {
      i = skipWs(src, i + 1);
      if (i >= src.length) {
        return { status: "incomplete_eof", closing: false, selfClosing: false, hasAttrs, name: ident.name, end: start };
      }
      if (src[i] === '"' || src[i] === "'") {
        const end = matchQuoted(src, i);
        if (end < 0) {
          return { status: "incomplete_eof", closing: false, selfClosing: false, hasAttrs, name: ident.name, end: start };
        }
        i = end;
        hadDelimiter = true;
      } else if (src[i] === "{") {
        const end = matchBalanced(src, i, "{", "}");
        if (end < 0) {
          return { status: "incomplete_eof", closing: false, selfClosing: false, hasAttrs, name: ident.name, end: start };
        }
        i = end;
        hadDelimiter = true;
      } else {
        return { status: "not_a_tag", closing: false, selfClosing: false, hasAttrs, name: ident.name, end: start };
      }
    } else if (i > afterAttr) {
      // Boolean attribute followed by whitespace (e.g. `<box border padding={3}>`)
      hadDelimiter = true;
    }
  }
  return { status: "incomplete_eof", closing: false, selfClosing: false, hasAttrs, name: ident.name, end: start };
}

export function isInsideIncompleteTag(source: string): boolean {
  const repaired = repairPartial(source);
  return (
    repaired.incomplete &&
    repaired.diagnostics.some(
      (d) =>
        d.code === "unterminated_tag" ||
        d.code === "unclosed_block" ||
        d.code === "unterminated_braced_value",
    )
  );
}

function dropIncompleteJsLine(source: string): string {
  if (source.endsWith("\n")) return source;
  const lastBreak = source.lastIndexOf("\n");
  const lastLine = lastBreak >= 0 ? source.slice(lastBreak + 1) : source;
  if (!/^(const|let|var)\b/.test(lastLine.trim())) return source;
  return lastBreak >= 0 ? source.slice(0, lastBreak + 1) : "";
}
