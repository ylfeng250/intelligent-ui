#!/usr/bin/env node
/**
 * Zero-dependency SDK builder targeting Node 20 LTS+ & standard ESM bundlers.
 *
 * 1. Compiles `src/{sdk,compiler,runtime,renderer,shared}` via TypeScript 5.8 (`tsconfig.sdk.json`)
 *    emitting ESM `.js`, `.js.map`, `.d.ts`, and `.d.ts.map` into `dist-sdk/`.
 * 2. Rewrites the static Worker URL literal (`./worker.ts` -> `./worker.js`) in `dist-sdk/runtime/host.js`.
 * 3. Copies static SDK assets (`styles.css`, `appblock-sandbox.html`).
 */
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, "..");
const outDir = resolve(rootDir, "dist-sdk");
const tscBin = resolve(rootDir, "node_modules/typescript/bin/tsc");

if (!existsSync(tscBin)) {
  console.error(`[build-sdk] TypeScript compiler not found at ${tscBin}. Run 'npm install' first.`);
  process.exit(1);
}

rmSync(outDir, { recursive: true, force: true });

const res = spawnSync(process.execPath, [tscBin, "-p", resolve(rootDir, "tsconfig.sdk.json")], {
  cwd: rootDir,
  stdio: "inherit",
});
if (res.status !== 0) {
  process.exit(res.status ?? 1);
}

// Rewrite static Worker module URL from `.ts` to `.js` so Webpack/Vite/Rollup/browsers resolve cleanly
const hostJsPath = resolve(outDir, "runtime/host.js");
if (!existsSync(hostJsPath)) {
  console.error(`[build-sdk] Expected compiled host file missing: ${hostJsPath}`);
  process.exit(1);
}
const hostSource = readFileSync(hostJsPath, "utf8");
const rewrittenHost = hostSource.replaceAll('new URL("./worker.ts", import.meta.url)', 'new URL("./worker.js", import.meta.url)');
if (rewrittenHost === hostSource) {
  console.error('[build-sdk] Failed to rewrite Worker URL literal "./worker.ts" in dist-sdk/runtime/host.js');
  process.exit(1);
}
writeFileSync(hostJsPath, rewrittenHost, "utf8");

// Copy static assets referenced by SDK exports and `import.meta.url`
const assets = [
  ["src/sdk/styles.css", "dist-sdk/sdk/styles.css"],
  ["src/renderer/appblock-sandbox.html", "dist-sdk/renderer/appblock-sandbox.html"],
];
for (const [fromRel, toRel] of assets) {
  const from = resolve(rootDir, fromRel);
  const to = resolve(rootDir, toRel);
  mkdirSync(dirname(to), { recursive: true });
  copyFileSync(from, to);
}

// Smoke check every public export target exists
const requiredOutputs = [
  "sdk/index.js",
  "sdk/index.d.ts",
  "sdk/catalog.js",
  "sdk/catalog.d.ts",
  "sdk/prompt.js",
  "sdk/prompt.d.ts",
  "sdk/validate.js",
  "sdk/validate.d.ts",
  "sdk/server.js",
  "sdk/server.d.ts",
  "sdk/client.js",
  "sdk/client.d.ts",
  "sdk/styles.css",
  "runtime/worker.js",
  "renderer/appblock-sandbox.html",
];
for (const rel of requiredOutputs) {
  const full = resolve(outDir, rel);
  if (!existsSync(full)) {
    console.error(`[build-sdk] Missing expected build artifact: ${rel}`);
    process.exit(1);
  }
}

console.log("[build-sdk] Built dist-sdk/ (ESM + .d.ts + assets) cleanly.");
