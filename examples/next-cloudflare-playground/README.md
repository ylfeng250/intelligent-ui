# KinetUI × Next.js on Cloudflare Workers (BYOK OpenAI-Compatible Playground)

Live deployment: **[https://kinetui.yelao.workers.dev](https://kinetui.yelao.workers.dev)**

A full-stack Next.js App Router playground powered by **[`kinetui`](https://www.npmjs.com/package/kinetui)** and deployed on **Cloudflare Workers** via `vinext` + `cf deploy`. Includes **zero-key free trial mode** powered by Cloudflare Workers AI (`env.AI` with `@cf/qwen/qwen3.8-27b` & `@cf/qwen/qwen2.5-coder-32b-instruct`, rate-limited per IP), plus optional BYOK OpenAI-compatible API key configuration (OpenAI, DeepSeek, OpenRouter, SiliconFlow, Groq, or any custom `/chat/completions` endpoint) stored only in browser `localStorage`.

## Features

- **Zero-Key Free Experience (Cloudflare Workers AI · Qwen)**: Works out of the box via `bindings.ai()` (`@cf/qwen/qwen3.8-27b` with function calling & `@cf/qwen/qwen2.5-coder-32b-instruct`) with built-in per-IP rate limiting.
- **BYOK OpenAI-Compatible Settings Modal**: 6 one-click provider presets, custom Base URL & Model input, built-in **Test Connection** latency check, and HTTPS/SSRF protection on `/api/chat`.
- **Host Tools + Pure SDK Boundary**: Demonstrates real Function Calling (`search_products`, `search_hotels`) injecting read-only `bindings` into `createStreamCompiler` without coupling the SDK to host Agent protocols.
- **Zero-Dependency Default Theme**: Imports `kinetui/styles.css` directly with Light & Dark mode switching.
- **Dual Wire Modes**: Toggle between `wireMode: "compile"` (server-compiled JS + incremental constants) and `wireMode: "mdx"` (zero-JS repaired MDX) live.

## Run Locally

```bash
cd examples/next-cloudflare-playground
npm install
npm run dev          # Next.js dev server on http://localhost:3099
# or test locally on Cloudflare's workerd runtime:
npm run dev:vinext
```

## Deploy Your Own Copy to Cloudflare Workers

```bash
cd examples/next-cloudflare-playground
npm install
npx cf auth login
npm run build:vinext
npx cf deploy --prebuilt
```
