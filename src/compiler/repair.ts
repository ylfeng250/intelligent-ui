import type { Diagnostic } from "../shared/types.ts";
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

export function repairPartial(input: string, options: { implicitClose?: boolean; streaming?: boolean } = {}): RepairResult {
  const diagnostics: Diagnostic[] = [];
  const openTags: OpenTag[] = [];
  let i = 0;
  let out = "";
  let incomplete = false;

  const dropRest = (code: string, message: string) => {
    diagnostics.push({ code, message });
    incomplete = true;
  };

  while (i < input.length) {
    if (input.startsWith("{@body", i) || input.startsWith("{#if", i) || input.startsWith("{#each", i) || input.startsWith("{:else", i) || input.startsWith("{/if", i) || input.startsWith("{/each", i)) {
      const end = matchBalanced(input, i, "{", "}");
      if (end < 0) {
        dropRest(input.startsWith("{@body", i) ? "unclosed_block" : "unterminated_braced_value", "unterminated braced construct");
        break;
      }
      out += input.slice(i, end);
      i = end;
      continue;
    }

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

    if (input[i] === "{") {
      const end = matchBalanced(input, i, "{", "}");
      if (end < 0) {
        dropRest("unterminated_braced_value", "unterminated interpolation");
        break;
      }
      out += input.slice(i, end);
      i = end;
      continue;
    }

    if (input[i] === "<" && (input[i + 1] === "/" || /[A-Za-z]/.test(input[i + 1] ?? ""))) {
      const tag = readTag(input, i);
      if (!tag.complete) {
        dropRest("unterminated_tag", "unterminated tag");
        break;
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
        openTags.push({ name: tag.name, openStart: out.length - (tag.end - i), afterOpen: out.length });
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
        message: options.implicitClose ? `implicit-closed <${tag.name}>` : `auto-closed <${tag.name}>`,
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

function findLast(tags: OpenTag[], name: string): number {
  for (let i = tags.length - 1; i >= 0; i -= 1) {
    if (tags[i].name === name) return i;
  }
  return -1;
}

function readTag(src: string, start: number): {
  complete: boolean;
  closing: boolean;
  selfClosing: boolean;
  name: string;
  end: number;
} {
  let i = start + 1;
  const closing = src[i] === "/";
  if (closing) i += 1;
  const ident = readIdent(src, i);
  if (!ident) return { complete: false, closing, selfClosing: false, name: "", end: start };
  i = ident.end;
  if (closing) {
    i = skipWs(src, i);
    if (src[i] !== ">") return { complete: false, closing, selfClosing: false, name: ident.name, end: start };
    return { complete: true, closing: true, selfClosing: false, name: ident.name, end: i + 1 };
  }
  while (i < src.length) {
    i = skipWs(src, i);
    if (src[i] === ">") return { complete: true, closing: false, selfClosing: false, name: ident.name, end: i + 1 };
    if (src[i] === "/" && src[i + 1] === ">") return { complete: true, closing: false, selfClosing: true, name: ident.name, end: i + 2 };
    const attr = readIdent(src, i);
    if (!attr) return { complete: false, closing: false, selfClosing: false, name: ident.name, end: start };
    i = skipWs(src, attr.end);
    if (src[i] === "=") {
      i = skipWs(src, i + 1);
      if (src[i] === '"' || src[i] === "'") {
        const end = matchQuoted(src, i);
        if (end < 0) return { complete: false, closing: false, selfClosing: false, name: ident.name, end: start };
        i = end;
      } else if (src[i] === "{") {
        const end = matchBalanced(src, i, "{", "}");
        if (end < 0) return { complete: false, closing: false, selfClosing: false, name: ident.name, end: start };
        i = end;
      } else {
        return { complete: false, closing: false, selfClosing: false, name: ident.name, end: start };
      }
    }
  }
  return { complete: false, closing: false, selfClosing: false, name: ident.name, end: start };
}

export function isInsideIncompleteTag(source: string): boolean {
  const repaired = repairPartial(source);
  return repaired.incomplete && repaired.diagnostics.some((d) => d.code === "unterminated_tag" || d.code === "unclosed_block" || d.code === "unterminated_braced_value");
}

function dropIncompleteJsLine(source: string): string {
  if (source.endsWith("\n")) return source;
  const lastBreak = source.lastIndexOf("\n");
  const lastLine = lastBreak >= 0 ? source.slice(lastBreak + 1) : source;
  if (!/^(const|let|var)\b/.test(lastLine.trim())) return source;
  // A JS declaration at EOF without a trailing newline may still be streaming
  // (e.g. `const [n, setN] = useS` is valid JS syntax but throws ReferenceError at runtime).
  return lastBreak >= 0 ? source.slice(0, lastBreak + 1) : "";
}

function isCompleteJsStatement(line: string): boolean {
  try {
    new Function(line);
    return true;
  } catch {
    return false;
  }
}
