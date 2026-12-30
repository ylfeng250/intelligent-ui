import { compileDil, type CompileOptions } from "./compile.ts";

export {
  assembleCompiledProgram,
  checkAstBudget,
  compileAstFragment,
  compileDil,
  createFallbackSession,
  DEFAULT_COMPILER_LIMITS,
  programFingerprint,
  type AstFragmentOptions,
  type CompiledAstFragment,
  type CompileOptions,
  type FallbackSession,
} from "./compile.ts";
export {
  IncrementalCompiler,
  type IncrementalCompileStep,
  type IncrementalCompilerOptions,
  type IncrementalPrepareStep,
  type IncrementalStats,
} from "./incremental.ts";
export { parseDil } from "./parse.ts";
export { repairPartial, isInsideIncompleteTag } from "./repair.ts";
export { prepareMdx } from "./prepare-mdx.ts";

export function compileMdx(source: string, options: CompileOptions = {}) {
  return compileDil(source, { ...options, format: "mdx" });
}
