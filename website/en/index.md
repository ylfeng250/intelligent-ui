---
layout: home

hero:
  name: "KinetUI"
  text: "Streaming Markdown / MDX Generative UI Protocol & Zero-eval Sandbox SDK"
  tagline: A drop-in upgrade for <ReactMarkdown /> that lets any LLM stream interactive, validated, lockable, zero-latency UI cards inside chat — with zero runtime dependencies and full Node 20 LTS & Cloudflare Workers support.
  image:
    src: /logo.svg
    alt: KinetUI
  actions:
    - theme: brand
      text: Get Started →
      link: /en/guide/getting-started
    - theme: alt
      text: Live AI Playground (Free Qwen)
      link: https://kinetui.yelao.workers.dev
    - theme: alt
      text: Protocol v1.1 Spec
      link: /en/protocol/spec
    - theme: alt
      text: GitHub
      link: https://github.com/ylfeng250/kinetui

features:
  - icon: ⚡
    title: Prefix-Committed O(N) Streaming Compiler
    details: Closed top-level blocks commit permanently instead of reparsing O(N²) per chunk — 38.2x faster on 31 KB streams with zero blank frames.
  - icon: 🛡️
    title: Seven-Layer Zero-eval Sandbox
    details: Pure TypeScript AST interpreter with no eval or new Function, strict CSP compatibility, prototype lockdown, and anti-DoS step/memory/ReDoS quotas.
  - icon: 🔒
    title: One-Shot Locking & Read-Only Surfaces
    details: Built-in <button once>, <form lockOnSubmit> (native fieldset disabled), GenUI.validate, persisted idempotency keys, and Surface-level readOnly mode.
  - icon: 🔄
    title: Local State & Reactive useQuery
    details: Instant useState interactions with 0 LLM calls, plus declarative read-only useQuery(name, params, fallback) with stale-response race protection.
  - icon: 🧩
    title: A2UI Superset & Standard Schema v1
    details: All 18 Google A2UI Basic Catalog primitives plus 18 extensions, structured PropSchema, ActionCatalog, QueryCatalog, and zero-dependency Zod/Valibot/ArkType interop.
  - icon: 🎨
    title: Zero-Dep Theme & Isolated AppBlock
    details: One-line kinetui/styles.css default light/dark theme, custom component mount/update/unmount/childrenSlot lifecycle, and isolated <AppBlock> iframe escape hatch.
---

## Install in Seconds

```bash
npm install kinetui
```

## Live Screenshots

<div class="showcase-grid">
  <div class="showcase-card">
    <img src="/images/desktop-preview.png" alt="KinetUI Light Theme Desktop Playground" />
    <div class="showcase-caption">Default Light Theme: Flagship headphone SKU card, live state snapshots, and MDX inspector</div>
  </div>
  <div class="showcase-card">
    <img src="/images/mobile-preview.png" alt="KinetUI Dark Theme Mobile View" />
    <div class="showcase-caption">Dark Mode & Mobile Responsive Layout: Custom business components seamlessly mixed with built-in primitives</div>
  </div>
  <div class="showcase-card wide">
    <img src="/images/workers-playground.png" alt="Cloudflare Workers Live AI Playground" />
    <div class="showcase-caption">Cloudflare Workers Live AI Playground (zero-key free Qwen via Workers AI, thinking toggle, and BYOK support)</div>
  </div>
</div>

Explore the **[Getting Started Guide](/en/guide/getting-started)**, try the **[Live Cloudflare Workers Playground](https://kinetui.yelao.workers.dev)** (free zero-key Qwen mode + BYOK), or read the **[Protocol v1.1 Specification](/en/protocol/spec)**.
