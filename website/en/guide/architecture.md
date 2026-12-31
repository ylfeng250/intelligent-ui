# Architecture & Incremental Streaming

## Core Boundary: Interactive MDX Engine, Not an Agent Protocol

KinetUI is scoped strictly as an **enhanced Markdown / MDX interactive UI engine** that drops into your chat app where `<ReactMarkdown />` sits. It intentionally never owns thinking traces, tool execution protocols, authentication, or top-level transport envelopes.

| Layer | Owner | Responsibilities |
| --- | --- | --- |
| **Agent & Transport** | Host App | LLM calls, tool execution, thinking/citation frames, auth, DB storage |
| **Catalog & Prompt** | `kinetui/catalog` + `prompt` | Component/Action/Query schemas, bilingual prompt compilation, Prompt-Cache-safe `buildModelMessages` |
| **Stream Compiler** | `kinetui/server` | Prefix-committed `O(N)` incremental compilation, partial tag repair, `fallbackMarkdown`, SSE replay (`getEventsSince`), `toArchive()` |
| **Sandbox & Renderer** | `kinetui/client` | Multiplexed zero-`eval` Web Worker, 5 minimal `UIOp`s (`CREATE`/`SET`/`PLACE`/`REMOVE`/`TEXT`), keyed DOM reconciliation |

## Prefix-Committed Incremental Streaming (`O(N)`)

Instead of reparsing the entire document on every token (`O(N²)`), `IncrementalCompiler` tracks depth-0 block boundaries incrementally and commits closed top-level blocks into immutable fragments. Only the tiny active tail is repaired and compiled on each chunk.

| Document Size | Chunks (32 chars) | Incremental Time | Legacy Full Recompile | Speedup |
| --- | --- | --- | --- | --- |
| 40 sections (~7.7 KB) | 241 | **12.1 ms** | 81.5 ms | **6.7x** |
| 80 sections (~15.4 KB) | 482 | **11.1 ms** | 252.0 ms | **22.6x** |
| 160 sections (~31.1 KB) | 973 | **25.1 ms** | 956.9 ms | **38.2x** |
