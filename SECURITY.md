# Security Policy

## Defense-in-Depth Sandbox Model

Intelligent UI executes LLM-generated interactive templates using five independent security layers:

1. **Strict Component Catalog Allowlist** (`src/shared/catalog.ts`, `src/compiler/compile.ts`):
   Unknown tags (such as `<script>`, `<iframe>`, `<img>` with arbitrary handlers), unknown props, mismatched literal types, and invalid enum tokens are stripped at compile time.
2. **Static Security Linting** (`src/sdk/validate.ts`):
   `validateMdx()` rejects forbidden host/network/DOM/timer identifiers (`fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `BroadcastChannel`, `localStorage`, `sessionStorage`, `indexedDB`, `document`, `window`, `globalThis`, `importScripts`, `setTimeout`, `setInterval`, `eval`, `Function`, `process`, `__proto__`), including inside template-literal `${...}` expressions.
3. **Locked-Down Web Worker Runtime** (`src/runtime/lockdown.ts`, `src/runtime/worker.ts`):
   Compiled programs run off the main thread inside a Web Worker with network/storage/timer globals shadowed and core prototypes frozen via `Object.freeze`. The Worker never has DOM access; it emits only 5 structured UI operations (`CREATE`, `SET`, `APPEND`, `REMOVE`, `TEXT`).
4. **Execution Watchdog & Markdown Fallback** (`src/runtime/host.ts`):
   An 800ms watchdog terminates runaway or infinite-loop scripts and automatically degrades to `fallbackMarkdown` or the last healthy UI snapshot.
5. **Isolated `<AppBlock>` Escape Hatch** (`src/renderer/renderer.ts`):
   Custom HTML/Canvas/SVG/Web Audio blocks render inside a `srcdoc` iframe with `sandbox="allow-scripts"` (no `allow-same-origin`) and an explicit `CSP: default-src 'none'` policy blocking all network egress.

## Host Responsibilities

Host applications integrating `intelligent-ui` are responsible for:
- Validating URLs passed to `onAction({ name: "openUrl" })` before navigating (e.g., allowing only `https:` URLs and rejecting `javascript:`).
- Serving `<image src=...>` only from authoritative tool bindings or trusted origins, and enforcing strong HTTP security headers (CSP, `X-Frame-Options`, `X-Content-Type-Options`).

## Reporting a Vulnerability

If you discover a sandbox escape, XSS vector, or security vulnerability, **please do not open a public GitHub issue**.

Instead:
- Use GitHub's **Security Advisories** ("Report a vulnerability") tab on this repository, or
- Contact the repository maintainer directly with reproduction steps and minimal MDX/DIL input.

We aim to acknowledge reports within 48 hours and provide a fix promptly.
