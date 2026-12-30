#!/usr/bin/env node
/**
 * intelligent-ui CLI
 *
 * Commands:
 *   intelligent-ui validate [file] [--stdin] [--format mdx|dil] [--strict] [--json] [--fix] [--write]
 *   intelligent-ui prompt [--format mdx|dil] [--no-appblock] [--no-examples]
 *   intelligent-ui --version | --help
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(readFileSync(resolve(__dirname, "../package.json"), "utf8"));

async function loadSdk() {
  const compiledEntry = resolve(__dirname, "../dist-sdk/sdk/index.js");
  if (existsSync(compiledEntry)) {
    return import(pathToFileURL(compiledEntry).href);
  }
  const [major, minor] = process.versions.node.split(".").map((n) => Number.parseInt(n, 10) || 0);
  if (major > 22 || (major === 22 && minor >= 18)) {
    return import(pathToFileURL(resolve(__dirname, "../src/sdk/index.ts")).href);
  }
  console.error(
    `intelligent-ui CLI requires compiled SDK artifacts on Node ${process.versions.node}. Run 'npm run build:sdk' first.`,
  );
  process.exit(1);
}

const { autoFixMdx, validateMdx, buildSystemPrompt, CATALOG } = await loadSdk();

const args = process.argv.slice(2);
const cmd = args[0];

if (!cmd || cmd === "-h" || cmd === "--help" || cmd === "help") {
  printHelp();
  process.exit(0);
}

if (cmd === "-v" || cmd === "--version" || cmd === "version") {
  console.log(pkg.version);
  process.exit(0);
}

if (cmd === "prompt") {
  let format = "mdx";
  let allowAppBlock = true;
  let includeExamples = true;
  for (let i = 1; i < args.length; i += 1) {
    const a = args[i];
    if (a === "--format" && args[i + 1]) {
      format = args[++i];
    } else if (a === "--no-appblock") {
      allowAppBlock = false;
    } else if (a === "--no-examples") {
      includeExamples = false;
    } else if (a === "-h" || a === "--help") {
      printHelp();
      process.exit(0);
    }
  }
  if (format !== "mdx" && format !== "dil") {
    console.error(`Invalid --format "${format}". Expected "mdx" or "dil".`);
    process.exit(2);
  }
  process.stdout.write(
    `${buildSystemPrompt({ catalog: CATALOG, format, allowAppBlock, includeExamples })}\n`,
  );
  process.exit(0);
}

if (cmd === "validate") {
  let filePath = "";
  let useStdin = false;
  let format = "mdx";
  let strict = false;
  let jsonOut = false;
  let fix = false;
  let writeBack = false;

  for (let i = 1; i < args.length; i += 1) {
    const a = args[i];
    if (a === "--stdin" || a === "-") useStdin = true;
    else if (a === "--format" && args[i + 1]) format = args[++i];
    else if (a === "--strict") strict = true;
    else if (a === "--json") jsonOut = true;
    else if (a === "--fix") fix = true;
    else if (a === "--write") {
      fix = true;
      writeBack = true;
    } else if (a === "-h" || a === "--help") {
      printHelp();
      process.exit(0);
    } else if (!a.startsWith("-")) {
      filePath = a;
    } else {
      console.error(`Unknown option: ${a}`);
      process.exit(2);
    }
  }

  if (format !== "mdx" && format !== "dil") {
    console.error(`Invalid --format "${format}". Expected "mdx" or "dil".`);
    process.exit(2);
  }

  let source = "";
  if (useStdin || (!filePath && !process.stdin.isTTY)) {
    source = readFileSync(0, "utf8");
  } else if (filePath) {
    source = readFileSync(resolve(filePath), "utf8");
  } else {
    console.error("Usage: intelligent-ui validate <file> | --stdin");
    process.exit(2);
  }

  let fixes = [];
  if (fix) {
    const fixed = autoFixMdx(source, { format });
    source = fixed.source;
    fixes = fixed.fixes;
    if (writeBack && filePath && fixed.changed) {
      writeFileSync(resolve(filePath), source, "utf8");
    }
  }

  const result = validateMdx(source, { format, strict });

  if (jsonOut) {
    console.log(JSON.stringify({ ...result, fixes }, null, 2));
  } else {
    const label = filePath || "<stdin>";
    if (fixes.length) {
      console.error(`[fix] Applied ${fixes.length} fix(es) to ${label}: ${fixes.join("; ")}`);
    }
    if (result.ok && result.warnings.length === 0) {
      console.log(
        `OK ${label} (${result.stats.components.length} components, ${result.stats.stateKeys.length} state keys)`,
      );
    } else {
      for (const issue of result.issues) {
        const prefix = issue.severity === "error" ? "ERROR" : "WARN ";
        console.error(`${prefix} [${issue.code}] ${issue.message}`);
      }
      if (result.ok) {
        console.log(
          `OK with ${result.warnings.length} warning(s): ${label} (${result.stats.components.length} components)`,
        );
      } else {
        console.error(
          `FAIL ${label}: ${result.errors.length} error(s), ${result.warnings.length} warning(s)`,
        );
      }
    }
  }

  process.exit(result.ok ? 0 : 1);
}

console.error(`Unknown command: ${cmd}`);
printHelp();
process.exit(2);

function printHelp() {
  console.log(`intelligent-ui v${pkg.version}

Usage:
  intelligent-ui validate <file> [options]
  intelligent-ui validate --stdin [options]
  intelligent-ui prompt [options]

Validate options:
  --stdin              Read MDX/DIL source from stdin
  --format <mdx|dil>   Source syntax format (default: mdx)
  --strict             Fail on warnings (e.g. outer code fence, invalid enum)
  --fix                Run autoFixMdx before validating
  --write              Write auto-fixed output back to <file> (implies --fix)
  --json               Print structured JSON report

Prompt options:
  --format <mdx|dil>   Prompt syntax format (default: mdx)
  --no-appblock        Exclude <AppBlock> instructions
  --no-examples        Exclude few-shot examples`);
}
