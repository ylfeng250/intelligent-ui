import { CATALOG } from "../shared/catalog.ts";
import type {
  AppData,
  AsyncRequest,
  CompiledProgram,
  ComponentCatalog,
  Diagnostic,
  ResourceLimits,
  SourceFormat,
} from "../shared/types.ts";
import { emptyAppData } from "../shared/types.ts";
import type { Node } from "./ast.ts";
import {
  assembleCompiledProgram,
  checkAstBudget,
  compileAstFragment,
  createFallbackSession,
  DEFAULT_COMPILER_LIMITS,
  programFingerprint,
  type FallbackSession,
} from "./compile.ts";
import { parseDil } from "./parse.ts";
import { prepareMdx, type PreparedMdx } from "./prepare-mdx.ts";
import { readTag, repairPartial } from "./repair.ts";
import { matchBalanced } from "./scan.ts";

export type IncrementalCompilerOptions = {
  format?: SourceFormat;
  catalog?: ComponentCatalog;
  limits?: ResourceLimits;
};

export type IncrementalStats = {
  committedBlocks: number;
  committedBytes: number;
  tailBytes: number;
  totalBytes: number;
  committedConstants: number;
};

export type IncrementalCompileStep = {
  compiled: CompiledProgram;
  codeChanged: boolean;
  constDelta: Record<string, string>;
  insideIncomplete: boolean;
  stats: IncrementalStats;
};

export type IncrementalPrepareStep = {
  prepared: PreparedMdx;
  repairedChanged: boolean;
  insideIncomplete: boolean;
  stats: IncrementalStats;
};

type FenceState = {
  markerChar: "`" | "~";
  markerLen: number;
};

type CommittedBlock = {
  nodes: Node[];
  repairedSource: string;
  bodyLines: string[];
  nodeExprs: string[];
  constants: Record<string, string>;
  diagnostics: Diagnostic[];
  recoveryDiagnostics: Diagnostic[];
  asyncRequests: AsyncRequest[];
  nodeCount: number;
  maxDepth: number;
};

/**
 * Prefix-committed incremental streaming compiler (`O(N)` across long streams instead of `O(N^2)`).
 *
 * Maintains a resumable depth-0 boundary scanner over appended tokens. Whenever a top-level
 * Markdown/MDX block finishes (blank line at depth 0, closed top-level JSX tag, closed `{/if}`/`{/each}`,
 * closed code fence, closed `<AppBlock>`, or completed top-level `const`/`let`/`var` line),
 * that span is repaired, parsed, sanitized, and compiled ONCE into immutable prefix state.
 * Subsequent token pushes only repair/parse/compile the small active tail.
 */
export class IncrementalCompiler {
  private readonly format: SourceFormat;
  private readonly catalog: ComponentCatalog;
  private readonly maxSourceLength: number;
  private readonly maxAstDepth: number;
  private readonly maxNodes: number;

  private fullSource = "";
  private sourceLengthExceeded = false;
  private committedOffset = 0;

  // Resumable scanner cursor & nesting state
  private scanPos = 0;
  private openTags: string[] = [];
  private controlDepth = 0;
  private fence: FenceState | null = null;
  private inAppBlock = false;
  private commitCandidate = 0;

  // Committed immutable prefix state
  private committedBlocks: CommittedBlock[] = [];
  private committedVersion = 0;
  private committedSlotOffset = 0;
  private committedConstOffset = 0;
  private committedStateSeqOffset = 0;
  private committedAsyncOffset = 0;
  private committedAstNodes = 0;
  private committedMaxDepth = 0;

  private committedBodyLines: string[] = [];
  private committedNodeExprs: string[] = [];
  private committedConstants: Record<string, string> = {};
  private committedDiagnostics: Diagnostic[] = [];
  private committedRecoveryDiagnostics: Diagnostic[] = [];
  private committedAsyncRequests: AsyncRequest[] = [];
  private committedRepairedParts: string[] = [];
  private committedRepairedJoined = "";

  // Incremental fallback session (invalidated only if bindings change)
  private fallbackSession: FallbackSession | null = null;
  private committedFallbackRaw = "";
  private fallbackBindingsRef: Record<string, unknown> | null = null;
  private fallbackBindingsVersion = -1;
  private bindingsVersion = 0;

  // Delta tracking for O(tail) text-only frames
  private prevCommittedVersion = -1;
  private prevBindingKeySig = "";
  private prevTailStructureFp = "";
  private prevTailConstants: Record<string, string> = {};
  private prevFullCode = "";
  private prevRepairedTail = "";
  private prevRepairedCommittedVer = -1;
  private lastFlushedConstOffset = 0;

  constructor(options: IncrementalCompilerOptions = {}) {
    this.format = options.format ?? "mdx";
    this.catalog = options.catalog ?? CATALOG;
    this.maxSourceLength = options.limits?.maxSourceLength ?? DEFAULT_COMPILER_LIMITS.maxSourceLength;
    this.maxAstDepth = options.limits?.maxAstDepth ?? DEFAULT_COMPILER_LIMITS.maxAstDepth;
    this.maxNodes = options.limits?.maxNodes ?? DEFAULT_COMPILER_LIMITS.maxNodes;
  }

  getSource(): string {
    return this.fullSource;
  }

  markBindingsChanged(): void {
    this.bindingsVersion += 1;
  }

  getStats(): IncrementalStats {
    const effectiveLen = Math.min(this.fullSource.length, this.maxSourceLength);
    return {
      committedBlocks: this.committedBlocks.length,
      committedBytes: this.committedOffset,
      tailBytes: Math.max(0, effectiveLen - this.committedOffset),
      totalBytes: this.fullSource.length,
      committedConstants: this.committedConstOffset,
    };
  }

  append(delta: string): void {
    if (!delta) return;
    this.fullSource += delta;
    if (this.fullSource.length > this.maxSourceLength) {
      this.sourceLengthExceeded = true;
    }
    this.advanceScanner();
    if (this.commitCandidate > this.committedOffset) {
      this.commitPrefixUpTo(this.commitCandidate);
    }
  }

  compileCurrent(
    bindings: Record<string, unknown>,
    componentResults: Record<string, unknown>,
    options: { isFinal?: boolean } = {},
  ): IncrementalCompileStep {
    const effectiveSource = this.sourceLengthExceeded
      ? this.fullSource.slice(0, this.maxSourceLength)
      : this.fullSource;
    const tailSource = effectiveSource.slice(this.committedOffset);

    const tailRepaired = repairPartial(tailSource, {
      implicitClose: this.format === "mdx",
      streaming: !options.isFinal,
      catalog: this.catalog,
    });
    const tailParsed = parseDil(tailRepaired.source, this.catalog);
    const tailFrag = compileAstFragment(tailParsed.nodes, {
      catalog: this.catalog,
      slotOffset: this.committedSlotOffset,
      constOffset: this.committedConstOffset,
      stateSeqOffset: this.committedStateSeqOffset,
      asyncOffset: this.committedAsyncOffset,
    });

    const tailBudget = checkAstBudget(tailParsed.nodes, this.maxAstDepth, this.maxNodes);
    const totalNodes = this.committedAstNodes + tailBudget.nodeCount;
    const maxDepth = Math.max(this.committedMaxDepth, tailBudget.maxDepth);

    const diagnostics: Diagnostic[] = [];
    if (this.sourceLengthExceeded) {
      diagnostics.push({
        code: "resource_limit",
        message: `source length (${this.fullSource.length}) exceeds maxSourceLength (${this.maxSourceLength})`,
      });
    }
    if (maxDepth > this.maxAstDepth) {
      diagnostics.push({
        code: "resource_limit",
        message: `AST nesting depth (${maxDepth}) exceeds maxAstDepth (${this.maxAstDepth})`,
      });
    }
    if (totalNodes > this.maxNodes) {
      diagnostics.push({
        code: "resource_limit",
        message: `AST node count (${totalNodes}) exceeds maxNodes (${this.maxNodes})`,
      });
    }
    diagnostics.push(
      ...this.committedDiagnostics,
      ...tailParsed.diagnostics,
      ...tailFrag.diagnostics,
    );

    const bindingKeys = Object.keys(bindings);
    const bindingKeySig = bindingKeys.join("\0");
    const tailStructureFp = programFingerprint(
      `${tailFrag.bodyLines.join(";")}||${tailFrag.nodeExprs.join(",")}`,
    );

    const structureChanged =
      !this.prevFullCode ||
      this.committedVersion !== this.prevCommittedVersion ||
      bindingKeySig !== this.prevBindingKeySig ||
      tailStructureFp !== this.prevTailStructureFp;

    let code = this.prevFullCode;
    if (structureChanged) {
      const allBody =
        tailFrag.bodyLines.length > 0
          ? [...this.committedBodyLines, ...tailFrag.bodyLines]
          : this.committedBodyLines;
      const allExprs =
        tailFrag.nodeExprs.length > 0
          ? [...this.committedNodeExprs, ...tailFrag.nodeExprs]
          : this.committedNodeExprs;
      code = assembleCompiledProgram(bindingKeys, allBody, allExprs);
      this.prevFullCode = code;
      this.prevCommittedVersion = this.committedVersion;
      this.prevBindingKeySig = bindingKeySig;
      this.prevTailStructureFp = tailStructureFp;
    }

    // Build constant delta in O(newlyCommitted + tail) without scanning old committed constants!
    const constDelta: Record<string, string> = {};
    if (this.lastFlushedConstOffset < this.committedConstOffset) {
      for (let i = this.lastFlushedConstOffset; i < this.committedConstOffset; i += 1) {
        const k = String(i);
        constDelta[k] = this.committedConstants[k];
      }
      this.lastFlushedConstOffset = this.committedConstOffset;
    }
    for (const [k, v] of Object.entries(tailFrag.constants)) {
      if (this.prevTailConstants[k] !== v) {
        constDelta[k] = v;
      }
    }
    this.prevTailConstants = { ...tailFrag.constants };

    const allConstants: Record<string, string> =
      this.committedConstOffset === 0
        ? tailFrag.constants
        : { ...this.committedConstants, ...tailFrag.constants };

    const fallbackMarkdown = this.renderIncrementalFallback(tailParsed.nodes, bindings);

    const recoveryDiagnostics =
      this.committedRecoveryDiagnostics.length > 0
        ? [...this.committedRecoveryDiagnostics, ...tailRepaired.diagnostics]
        : tailRepaired.diagnostics;

    const asyncRequests =
      tailFrag.asyncRequests.length > 0
        ? [...this.committedAsyncRequests, ...tailFrag.asyncRequests]
        : this.committedAsyncRequests;

    const appData = emptyAppData();
    appData.opGenui.modelDataBindings = bindings;
    appData.opGenui.componentResults = componentResults;

    const insideIncomplete =
      tailRepaired.incomplete &&
      tailRepaired.diagnostics.some(
        (d) =>
          d.code === "unterminated_tag" ||
          d.code === "unclosed_block" ||
          d.code === "unterminated_braced_value",
      );

    return {
      compiled: {
        code,
        constants: allConstants,
        fallbackMarkdown,
        diagnostics,
        recoveryDiagnostics,
        appData,
        repairedSource: this.committedRepairedJoined + tailRepaired.source,
        asyncRequests,
      },
      codeChanged: structureChanged,
      constDelta,
      insideIncomplete,
      stats: this.getStats(),
    };
  }

  prepareCurrent(
    bindings: Record<string, unknown>,
    componentResults: Record<string, unknown>,
  ): IncrementalPrepareStep {
    const effectiveSource = this.sourceLengthExceeded
      ? this.fullSource.slice(0, this.maxSourceLength)
      : this.fullSource;
    const tailSource = effectiveSource.slice(this.committedOffset);

    const tailPrepared = prepareMdx(tailSource, {
      bindings,
      componentResults,
      catalog: this.catalog,
      limits: {
        maxSourceLength: this.maxSourceLength,
        maxAstDepth: this.maxAstDepth,
        maxNodes: this.maxNodes,
      },
    });

    const repairedChanged =
      this.prevRepairedCommittedVer !== this.committedVersion ||
      tailPrepared.repairedSource !== this.prevRepairedTail;
    this.prevRepairedCommittedVer = this.committedVersion;
    this.prevRepairedTail = tailPrepared.repairedSource;

    const tailParsed = parseDil(tailPrepared.repairedSource, this.catalog);
    const fallbackMarkdown = this.renderIncrementalFallback(tailParsed.nodes, bindings);

    const diagnostics: Diagnostic[] = [];
    if (this.sourceLengthExceeded) {
      diagnostics.push({
        code: "resource_limit",
        message: `source length (${this.fullSource.length}) exceeds maxSourceLength (${this.maxSourceLength})`,
      });
    }
    diagnostics.push(...this.committedDiagnostics, ...tailPrepared.diagnostics);

    const recoveryDiagnostics =
      this.committedRecoveryDiagnostics.length > 0
        ? [...this.committedRecoveryDiagnostics, ...tailPrepared.recoveryDiagnostics]
        : tailPrepared.recoveryDiagnostics;

    const asyncRequests =
      tailPrepared.asyncRequests.length > 0
        ? [...this.committedAsyncRequests, ...tailPrepared.asyncRequests]
        : this.committedAsyncRequests;

    const appData = emptyAppData();
    appData.opGenui.modelDataBindings = bindings;
    appData.opGenui.componentResults = componentResults;

    return {
      prepared: {
        repairedSource: this.committedRepairedJoined + tailPrepared.repairedSource,
        recoveryDiagnostics,
        diagnostics,
        appData,
        asyncRequests,
        fallbackMarkdown,
      },
      repairedChanged,
      insideIncomplete: tailPrepared.recoveryDiagnostics.length > 0,
      stats: this.getStats(),
    };
  }

  private renderIncrementalFallback(tailNodes: Node[], bindings: Record<string, unknown>): string {
    if (
      !this.fallbackSession ||
      this.fallbackBindingsRef !== bindings ||
      this.fallbackBindingsVersion !== this.bindingsVersion
    ) {
      this.fallbackSession = createFallbackSession(bindings);
      this.fallbackBindingsRef = bindings;
      this.fallbackBindingsVersion = this.bindingsVersion;
      let raw = "";
      for (const blk of this.committedBlocks) {
        raw += this.fallbackSession.commit(blk.nodes);
      }
      this.committedFallbackRaw = raw;
    }
    const tailMd = this.fallbackSession.renderTail(tailNodes);
    return (this.committedFallbackRaw + tailMd).replace(/\n{3,}/g, "\n\n").trim();
  }

  private commitPrefixUpTo(endOffset: number): void {
    const slice = this.fullSource.slice(this.committedOffset, endOffset);
    if (!slice) return;

    const repaired = repairPartial(slice, {
      implicitClose: this.format === "mdx",
      streaming: false,
      catalog: this.catalog,
    });
    const parsed = parseDil(repaired.source, this.catalog);
    const budget = checkAstBudget(parsed.nodes, this.maxAstDepth, this.maxNodes);
    const frag = compileAstFragment(parsed.nodes, {
      catalog: this.catalog,
      slotOffset: this.committedSlotOffset,
      constOffset: this.committedConstOffset,
      stateSeqOffset: this.committedStateSeqOffset,
      asyncOffset: this.committedAsyncOffset,
    });

    const block: CommittedBlock = {
      nodes: parsed.nodes,
      repairedSource: repaired.source,
      bodyLines: frag.bodyLines,
      nodeExprs: frag.nodeExprs,
      constants: frag.constants,
      diagnostics: [...parsed.diagnostics, ...frag.diagnostics],
      recoveryDiagnostics: repaired.diagnostics,
      asyncRequests: frag.asyncRequests,
      nodeCount: budget.nodeCount,
      maxDepth: budget.maxDepth,
    };

    this.committedBlocks.push(block);
    this.committedOffset = endOffset;
    this.committedVersion += 1;
    this.committedSlotOffset = frag.nextSlotOffset;
    this.committedConstOffset = frag.nextConstOffset;
    this.committedStateSeqOffset = frag.nextStateSeqOffset;
    this.committedAsyncOffset = frag.nextAsyncOffset;
    this.committedAstNodes += budget.nodeCount;
    if (budget.maxDepth > this.committedMaxDepth) this.committedMaxDepth = budget.maxDepth;

    this.committedBodyLines.push(...frag.bodyLines);
    this.committedNodeExprs.push(...frag.nodeExprs);
    Object.assign(this.committedConstants, frag.constants);
    this.committedDiagnostics.push(...block.diagnostics);
    this.committedRecoveryDiagnostics.push(...block.recoveryDiagnostics);
    this.committedAsyncRequests.push(...block.asyncRequests);
    this.committedRepairedParts.push(repaired.source);
    this.committedRepairedJoined += repaired.source;

    if (this.fallbackSession) {
      this.committedFallbackRaw += this.fallbackSession.commit(parsed.nodes);
    }
    // Tail constants shifted past the newly committed block
    this.prevTailConstants = {};
  }

  private advanceScanner(): void {
    const src = this.sourceLengthExceeded
      ? this.fullSource.slice(0, this.maxSourceLength)
      : this.fullSource;
    const len = src.length;
    const isKnownTag = (name: string) => name in this.catalog;

    while (this.scanPos < len) {
      // 1. Inside `<AppBlock>...</AppBlock>` raw HTML region
      if (this.inAppBlock) {
        const searchFrom = Math.max(this.committedOffset, this.scanPos - 11);
        const closeIdx = src.indexOf("</AppBlock>", searchFrom);
        if (closeIdx < 0) {
          this.scanPos = Math.max(this.scanPos, len - 11);
          break;
        }
        this.inAppBlock = false;
        this.scanPos = closeIdx + 11;
        if (this.openTags.length === 0 && this.controlDepth === 0) {
          if (src[this.scanPos] === "\r") this.scanPos += 1;
          if (src[this.scanPos] === "\n") this.scanPos += 1;
          this.commitCandidate = this.scanPos;
        }
        continue;
      }

      // 2. Inside fenced Markdown code block
      if (this.fence) {
        const nl = src.indexOf("\n", this.scanPos);
        if (nl < 0) break;
        const line = src.slice(this.scanPos, nl).replace(/\r$/, "");
        const m = line.match(/^ {0,3}(`{3,}|~{3,})\s*$/);
        this.scanPos = nl + 1;
        if (m && m[1][0] === this.fence.markerChar && m[1].length >= this.fence.markerLen) {
          this.fence = null;
          if (this.openTags.length === 0 && this.controlDepth === 0) {
            this.commitCandidate = this.scanPos;
          }
        }
        continue;
      }

      const atLineStart = this.scanPos === 0 || src[this.scanPos - 1] === "\n";

      // 3. Fenced code block start at line start
      if (atLineStart) {
        const fenceStart = matchFenceStartAt(src, this.scanPos);
        if (fenceStart === "incomplete_eof") break;
        if (fenceStart) {
          this.fence = { markerChar: fenceStart.markerChar, markerLen: fenceStart.markerLen };
          this.scanPos = fenceStart.afterHeader;
          continue;
        }
      }

      // 4. Top-level single-line bare JS declaration (`const`/`let`/`var ... \n`)
      if (
        atLineStart &&
        this.openTags.length === 0 &&
        this.controlDepth === 0 &&
        /^(?:const|let|var)\s/.test(src.slice(this.scanPos, this.scanPos + 6))
      ) {
        const nl = src.indexOf("\n", this.scanPos);
        if (nl < 0) break;
        this.scanPos = nl + 1;
        this.commitCandidate = this.scanPos;
        continue;
      }

      // 5. Inline backtick code spans (`...`): protect `<tag>` and `{` from being scanned as JSX
      if (src[this.scanPos] === "`") {
        let tickLen = 1;
        while (src[this.scanPos + tickLen] === "`") tickLen += 1;
        // Wait if a backtick run at line start might still become a ``` fence
        if (atLineStart && this.scanPos + tickLen >= len && tickLen < 3) break;
        const needle = "`".repeat(tickLen);
        const closeIdx = findInlineCodeEnd(src, this.scanPos + tickLen, needle);
        if (closeIdx < 0) {
          // If no blank line yet, this span might close on upcoming tokens on the same line
          if (!src.slice(this.scanPos + tickLen).includes("\n\n")) break;
          this.scanPos += tickLen;
          continue;
        }
        this.scanPos = closeIdx + tickLen;
        continue;
      }

      // 6. Control / body braced constructs (`{@body`, `{#if`, `{#each`, `{:else`, `{/if`, `{/each`)
      if (src[this.scanPos] === "{") {
        const nextCh = src[this.scanPos + 1];
        if (nextCh === undefined) break;
        if (nextCh === "@" || nextCh === "#" || nextCh === ":" || nextCh === "/") {
          const end = matchBalanced(src, this.scanPos, "{", "}");
          if (end < 0) break;
          const head = src.slice(this.scanPos, Math.min(end, this.scanPos + 8));
          const isOpen = head.startsWith("{#if") || head.startsWith("{#each");
          const isClose = head.startsWith("{/if") || head.startsWith("{/each");
          const isBody = head.startsWith("{@body");
          if (isOpen) this.controlDepth += 1;
          else if (isClose) this.controlDepth = Math.max(0, this.controlDepth - 1);
          this.scanPos = end;
          if (
            (isClose || isBody) &&
            this.openTags.length === 0 &&
            this.controlDepth === 0
          ) {
            if (src[this.scanPos] === "\r") this.scanPos += 1;
            if (src[this.scanPos] === "\n") {
              this.scanPos += 1;
              this.commitCandidate = this.scanPos;
            }
          }
          continue;
        }
        const end = matchBalanced(src, this.scanPos, "{", "}");
        if (end < 0) {
          // Could be an unclosed interpolation at EOF unless a blank line follows
          if (!src.slice(this.scanPos + 1).includes("\n\n")) break;
          this.scanPos += 1;
          continue;
        }
        this.scanPos = end;
        continue;
      }

      // 7. `${...}` template interpolation
      if (src[this.scanPos] === "$" && src[this.scanPos + 1] === "{") {
        const end = matchBalanced(src, this.scanPos + 1, "{", "}");
        if (end < 0) break;
        this.scanPos = end;
        continue;
      }

      // 8. JSX tags `<Tag ...>` / `</Tag>`
      if (src[this.scanPos] === "<") {
        const nextCh = src[this.scanPos + 1];
        if (nextCh === undefined) break;
        if (nextCh === "/" || /[A-Za-z]/.test(nextCh)) {
          const tag = readTag(src, this.scanPos);
          if (tag.status === "incomplete_eof") break;
          if (tag.status === "not_a_tag") {
            this.scanPos += 1;
            continue;
          }
          // Skip TypeScript generics like `List<String>` in prose
          if (
            !tag.closing &&
            !tag.selfClosing &&
            !tag.hasAttrs &&
            this.scanPos > 0 &&
            /[A-Za-z0-9_$]/.test(src[this.scanPos - 1]) &&
            !isKnownTag(tag.name) &&
            !src.includes(`</${tag.name}>`, tag.end)
          ) {
            this.scanPos = tag.end;
            continue;
          }
          if (tag.closing) {
            const idx = this.openTags.lastIndexOf(tag.name);
            if (idx >= 0) this.openTags.length = idx;
            this.scanPos = tag.end;
            if (this.openTags.length === 0 && this.controlDepth === 0) {
              if (src[this.scanPos] === "\r") this.scanPos += 1;
              if (src[this.scanPos] === "\n") {
                this.scanPos += 1;
                this.commitCandidate = this.scanPos;
              }
            }
            continue;
          }
          if (!tag.selfClosing && tag.name === "AppBlock") {
            this.inAppBlock = true;
            this.scanPos = tag.end;
            continue;
          }
          this.scanPos = tag.end;
          if (tag.selfClosing) {
            if (this.openTags.length === 0 && this.controlDepth === 0) {
              if (src[this.scanPos] === "\r") this.scanPos += 1;
              if (src[this.scanPos] === "\n") {
                this.scanPos += 1;
                this.commitCandidate = this.scanPos;
              }
            }
          } else {
            this.openTags.push(tag.name);
          }
          continue;
        }
        this.scanPos += 1;
        continue;
      }

      // 9. Depth-0 blank line (`\n\n` or `\r\n\r\n`) permanently finishes prose/lists/tables/blockquotes
      if (src[this.scanPos] === "\n" && this.openTags.length === 0 && this.controlDepth === 0) {
        if (this.scanPos + 1 >= len) break;
        const nextIdx = src[this.scanPos + 1] === "\r" ? this.scanPos + 2 : this.scanPos + 1;
        if (nextIdx >= len) break;
        if (src[nextIdx] === "\n") {
          this.scanPos = nextIdx + 1;
          while (this.scanPos < len && (src[this.scanPos] === "\n" || src[this.scanPos] === "\r")) {
            this.scanPos += 1;
          }
          this.commitCandidate = this.scanPos;
          continue;
        }
      }

      this.scanPos += 1;
    }
  }
}

function matchFenceStartAt(
  src: string,
  lineStart: number,
): { markerChar: "`" | "~"; markerLen: number; afterHeader: number } | "incomplete_eof" | null {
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
  if (len < 3) {
    return j + len >= src.length ? "incomplete_eof" : null;
  }
  const nl = src.indexOf("\n", j + len);
  if (nl < 0) return "incomplete_eof";
  const header = src.slice(j + len, nl).trim();
  if (ch === "`" && header.includes("`")) return null;
  return { markerChar: ch, markerLen: len, afterHeader: nl + 1 };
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
