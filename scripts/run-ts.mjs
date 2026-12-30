#!/usr/bin/env node
/**
 * Zero-dependency TypeScript runner compatible with Node 20 LTS, Node 22, and Node 24.
 *
 * - On Node >= 22.18 (unless `IUI_FORCE_COMPILED=1`), runs `.ts` files directly via native type stripping.
 * - On Node 20 LTS (or when `IUI_FORCE_COMPILED=1`), incrementally compiles via `tsconfig.node.json`
 *   into `.build/` and runs the emitted `.js` files natively.
 *
 * Usage:
 *   node scripts/run-ts.mjs --test [extra node:test args...]
 *   node scripts/run-ts.mjs <path/to/file.ts> [args...]
 */
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, "..");
const buildDir = resolve(rootDir, ".build");
const tscBin = resolve(rootDir, "node_modules/typescript/bin/tsc");

const [major, minor] = process.versions.node.split(".").map((n) => Number.parseInt(n, 10) || 0);
const hasNativeTs = major > 22 || (major === 22 && minor >= 18);
const forceCompiled = process.env.IUI_FORCE_COMPILED === "1";
const useCompiled = forceCompiled || !hasNativeTs;

const args = process.argv.slice(2);
if (args.length === 0) {
  console.error("Usage: node scripts/run-ts.mjs --test | <file.ts> [...args]");
  process.exit(2);
}

function compileForNode() {
  if (!existsSync(tscBin)) {
    console.error(`[run-ts] TypeScript compiler not found at ${tscBin}. Run 'npm install' first.`);
    process.exit(1);
  }
  const res = spawnSync(process.execPath, [tscBin, "-p", resolve(rootDir, "tsconfig.node.json")], {
    cwd: rootDir,
    stdio: "inherit",
  });
  if (res.status !== 0) {
    process.exit(res.status ?? 1);
  }

  const hostJsPath = resolve(buildDir, "src/runtime/host.js");
  if (existsSync(hostJsPath)) {
    const src = readFileSync(hostJsPath, "utf8");
    const next = src.replaceAll('new URL("./worker.ts", import.meta.url)', 'new URL("./worker.js", import.meta.url)');
    if (next !== src) writeFileSync(hostJsPath, next, "utf8");
  }

  const sandboxSrc = resolve(rootDir, "src/renderer/appblock-sandbox.html");
  const sandboxDst = resolve(buildDir, "src/renderer/appblock-sandbox.html");
  if (existsSync(sandboxSrc)) {
    mkdirSync(dirname(sandboxDst), { recursive: true });
    copyFileSync(sandboxSrc, sandboxDst);
  }
}

if (args[0] === "--test") {
  const extraArgs = args.slice(1);
  let testFiles;
  if (useCompiled) {
    compileForNode();
    const testsDir = resolve(buildDir, "tests");
    testFiles = readdirSync(testsDir)
      .filter((f) => f.endsWith(".test.js"))
      .sort()
      .map((f) => resolve(testsDir, f));
  } else {
    const testsDir = resolve(rootDir, "tests");
    testFiles = readdirSync(testsDir)
      .filter((f) => f.endsWith(".test.ts"))
      .sort()
      .map((f) => resolve(testsDir, f));
  }
  const res = spawnSync(process.execPath, ["--test", ...extraArgs, ...testFiles], {
    cwd: rootDir,
    stdio: "inherit",
    env: process.env,
  });
  process.exit(res.status ?? 1);
}

const entryArg = args[0];
const forwardArgs = args.slice(1);
let targetPath = resolve(rootDir, entryArg);

if (useCompiled) {
  compileForNode();
  const rel = relative(rootDir, targetPath).replace(/\.ts$/, ".js");
  targetPath = resolve(buildDir, rel);
}

const res = spawnSync(process.execPath, [targetPath, ...forwardArgs], {
  cwd: rootDir,
  stdio: "inherit",
  env: process.env,
});
process.exit(res.status ?? 1);
