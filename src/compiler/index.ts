import { compileDil, type CompileOptions } from "./compile.ts";

export { compileDil, programFingerprint } from "./compile.ts";
export { parseDil } from "./parse.ts";
export { repairPartial, isInsideIncompleteTag } from "./repair.ts";

export { prepareMdx } from "./prepare-mdx.ts";

export function compileMdx(source: string, options: CompileOptions = {}) {
  return compileDil(source, { ...options, format: "mdx" });
}
