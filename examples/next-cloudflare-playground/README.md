# KinetUI × Next.js on Cloudflare Workers (BYOK OpenAI-Compatible Playground)

Live deployment: **[https://intelligent-ui-playground.bike-bike.workers.dev](https://intelligent-ui-playground.bike-bike.workers.dev)**

A full-stack Next.js App Router playground powered by **[`kinetui`](https://www.npmjs.com/package/kinetui)** and deployed on **Cloudflare Workers** via `vinext` + `cf deploy`. Users bring their own OpenAI-compatible API key (OpenAI, DeepSeek, OpenRouter, SiliconFlow, Groq, or any custom `/chat/completions` endpoint) — keys are stored **only** in the browser's `localStorage` and never persisted on Workers.

## Features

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
