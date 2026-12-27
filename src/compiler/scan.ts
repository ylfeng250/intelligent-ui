export function isIdentStart(ch: string): boolean {
  return /[A-Za-z_]/.test(ch);
}

export function isIdent(ch: string): boolean {
  return /[A-Za-z0-9_-]/.test(ch);
}

export function skipWs(src: string, i: number): number {
  while (i < src.length && /\s/.test(src[i])) i += 1;
  return i;
}

export function matchQuoted(src: string, i: number): number {
  const quote = src[i];
  if (quote !== '"' && quote !== "'") return -1;
  i += 1;
  while (i < src.length) {
    if (src[i] === "\\") {
      i += 2;
      continue;
    }
    if (src[i] === quote) return i + 1;
    i += 1;
  }
  return -1;
}

export function matchBalanced(src: string, i: number, open: string, close: string): number {
  if (src[i] !== open) return -1;
  let depth = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '"' || ch === "'") {
      const next = matchQuoted(src, i);
      if (next < 0) return -1;
      i = next;
      continue;
    }
    if (ch === "`") {
      i += 1;
      while (i < src.length && src[i] !== "`") {
        if (src[i] === "\\") i += 1;
        i += 1;
      }
      if (i >= src.length) return -1;
      i += 1;
      continue;
    }
    if (ch === open) depth += 1;
    else if (ch === close) {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
    i += 1;
  }
  return -1;
}

export function readIdent(src: string, i: number): { name: string; end: number } | null {
  if (!isIdentStart(src[i] ?? "")) return null;
  let j = i + 1;
  while (j < src.length && isIdent(src[j])) j += 1;
  return { name: src.slice(i, j), end: j };
}
