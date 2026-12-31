# Changelog

All notable changes to **KinetUI** (formerly *Intelligent UI*) are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.6.1] - 2026-12-31

### Changed
- Updated package metadata (`homepage`, `repository`, `bugs`, `keywords`) and README/docs for the renamed `ylfeng250/kinetui` repository and `https://kinetui.yelao.workers.dev` live playground so npmjs.com displays the latest KinetUI documentation and provenance repository URL.

## [0.6.0] - 2026-12-31

### Added
- **Declarative one-shot locking (`<button once>` & `<form lockOnSubmit>`)**: buttons with `once` and forms with `lockOnSubmit` automatically disable while in-flight, preserve all field values and permanently lock upon success (persisted across reloads via `stateAdapter` / `IntelligentUIArchive`), and automatically unlock for retry if declarative validation (`GenUI.validate`) or the host `onAction` fails or is cancelled.
- **Persistent action completion & true idempotency**: `GenUI.status(name) === "ok"` and `idempotencyKey` completions persist through `viewState` (`stateAdapter` / `loadArchive`), blocking duplicate invocations during both `pending` and completed `ok` states (while allowing retries after `error`/`cancelled`). Internal `__iui_*` persistence keys are automatically stripped from `<genui_state_snapshots>` in `buildModelMessages()`.
- **Surface-level read-only mode**: added `SurfaceOptions.readOnly`, `surface.setReadOnly(boolean)`, `surface.isReadOnly()`, and `surface.loadArchive(archive, { readOnly })` so hosts can freeze historical or archived interactive cards while keeping all submitted values intact.
- **Prompt & doc updates**: updated bilingual `buildSystemPrompt` (`zh` / `en`), `docs/syntax*.md`, and `docs/protocol-v1.md` with one-shot button, form submit locking, and persistent idempotency guidance.

### Fixed
- **True `<form disabled>` disabling**: wrapped `<form>` children in a native `<fieldset class="dil-form-fieldset">` synced to `disabled` (plus descendant fieldset guards in event handlers) so disabled forms truly block mouse, keyboard `Tab`, and assistive-tech interaction across all nested controls while preserving field values.

## [0.5.0] - 2026-12-31

### Added
- **Initial `kinetui` npm release**: published package as `kinetui` (`kinetui`, `kinetui/catalog`, `kinetui/prompt`, `kinetui/validate`, `kinetui/server`, `kinetui/client`, `kinetui/styles.css`) with CLI binary `kinetui` (`bin/kinetui.mjs`) and automated GitHub Actions npm release workflow (OIDC Trusted Publishing + `NPM_TOKEN` support with provenance).
- **Node 20 LTS compatibility & zero-dependency SDK build**: pure TypeScript 5.8 build pipeline (`tsconfig.sdk.json`, `scripts/build-sdk.mjs`) emitting standard ESM `.js` + `.d.ts` + source maps into `dist-sdk/`, unified Node 20/22/24 runner (`scripts/run-ts.mjs`), and `workerUrl` / `workerFactory` host overrides.
- **Protocol v1.1 structured schemas & Standard Schema v1**: `PropSchema` support for nested `array`/`object`/`union`, `required`, numeric/length/pattern bounds, custom validators, zero-dependency `fromStandardSchema()` adapter (Zod / Valibot / ArkType), plus `ActionCatalog` (`defineAction` / `defineActionCatalog`) and `QueryCatalog` (`defineQuery` / `defineQueryCatalog`).
- **Reactive read-only `useQuery` & declarative form validation**: `useQuery(name, params, fallback)` across both `compile` and `mdx` modes with stale `queryId` race protection and schema validation; built-in `GenUI.validate(values, rules, locale?)` and `GenUI.<action>(payload, { validate })` submission gating.
- **Anti-DoS security quotas**: `safe-expr` execution limits (`maxCallDepth`, `maxStringLength`, `maxArrayLength`, ReDoS regex guards, uncatchable `SafeSecurityError` / `WatchdogStepError`) and compiler/validator `ResourceLimits` (`maxSourceLength`, `maxAstDepth`, `maxNodes`).
- **Prefix-committed incremental stream compiler**: `src/compiler/incremental.ts` eliminates `O(N^2)` full-document reparsing on long streams (~38x speedup on 31 KB streams) while preserving identical `UIOp[]`, `fallbackMarkdown`, and diagnostics.
- **Bilingual Prompt/Validator & telemetry**: `locale: "en" | "zh"` in `buildSystemPrompt` / `validateMdx`, `onTelemetry` hook and `getStats()` in `createStreamCompiler`, and formal protocol specification in `docs/protocol-v1.md`.

## [0.4.1] - 2026-12-30

### Added
- Full Next.js + Cloudflare Workers BYOK OpenAI-compatible live playground in `examples/next-cloudflare-playground/` (deployed at `https://intelligent-ui-playground.bike-bike.workers.dev` via `vinext` + `cf deploy`), supporting OpenAI, DeepSeek, OpenRouter, SiliconFlow, Groq, and custom `/chat/completions` endpoints with browser-only `localStorage` keys and SSRF protection.
- Refreshed README preview visuals (`docs/images/`) showcasing the new Light/Dark theme, custom components, and Cloudflare Workers playground.

### Fixed
- Fixed `--iui-accent` and dark theme variable inheritance into `.dil-root` in `src/sdk/styles.css` so `[data-iui-accent]` and `[data-iui-theme="dark"]` set on ancestor elements apply consistently across all components, and enabled mobile wrapping on `.dil-card-head`.

## [0.4.0] - 2026-12-30

### Added
- Standalone, zero-dependency default SDK stylesheet exported at `intelligent-ui/styles.css` (`src/sdk/styles.css`) featuring a modern `--iui-*` design token system, built-in dark theme (`data-iui-theme="dark"`), accent presets (`emerald`, `violet`, `amber`, `rose`), custom-styled range sliders, tabular numbers, shimmer skeletons, and refreshed playground Light/Dark UI.
- Full custom component lifecycle in `NativeRenderer` (`mount` / `update` / `unmount`), `childrenSlot` support for wrapping nested MDX children, zero-prop custom component mounting, and recursive subtree cleanup on `REMOVE` / `reset` / `destroy`.
- `defineComponent()` helper in `intelligent-ui/catalog` and `SurfaceOptions.catalog` propagation into the Web Worker runtime so custom components work seamlessly in both `wireMode: "compile"` and `wireMode: "mdx"`.
- Live custom-component playground scenario (`mdx-custom-components` with `CouponTicket` & `BrandCallout`), runnable React/DOM/override example (`examples/custom-component.tsx`), and bilingual theming & custom-component guides (`docs/custom-components.md`, `docs/custom-components.zh-CN.md`).

## [0.3.1] - 2026-12-30

### Added
- Bilingual English & Chinese documentation: English default `README.md` with `README.zh-CN.md`, plus complete MDX/DIL language & catalog references (`docs/syntax.md`, `docs/syntax.zh-CN.md`).
- Strict TypeScript typechecking (`npm run typecheck` via `tsc --noEmit`) and Node.js 22 & 24 CI matrix with CLI smoke checks.
- Open-source community files: `CHANGELOG.md`, `CONTRIBUTING.md`, `SECURITY.md`, `.editorconfig`, GitHub Issue Forms, and Pull Request template.
- Desktop & mobile preview visuals (`docs/images/`), architecture Mermaid diagram, ecosystem comparison matrix, and live benchmark results in `README.md`.

### Fixed
- Enabled `allowImportingTsExtensions` and `@types/node` dev types in `tsconfig.json` and resolved strict type mismatches in `src/app/main.ts` and `tests/validate.test.ts`.

## [0.3.0] - 2026-12-29

### Added
- Static MDX/DIL validator and auto-fix module (`intelligent-ui/validate`): `validateMdx()`, `autoFixMdx()`, `formatValidationFeedback()`, and `stripOuterCodeFence()`.
- Zero-dependency CLI (`bin/intelligent-ui.mjs`) supporting `validate` (with `--stdin`, `--fix`, `--write`, `--strict`, `--json`, CI exit codes) and `prompt`.
- Compile-time `invalid_enum` diagnostics in `src/compiler/compile.ts`.
- 12-brief industry-aligned live LLM benchmark suite (`scripts/eval-benchmark.ts` / `npm run eval`).

### Fixed
- Streaming partial repair (`src/compiler/repair.ts`) now defers incomplete trailing `const`/`let`/`var` lines without a newline, eliminating mid-stream `ReferenceError` crashes during chunked streaming.

## [0.2.1] - 2026-12-29

### Fixed
- Handled indented `{/each}`, `{:else}`, and `{/if}` closing tags in `src/compiler/parse.ts` without misparsing them as regex literals.
- Preserved custom `useState` setter names and nested call parentheses in `injectStateKey`.
- Added `label` prop support to `<select>` in catalog and renderer.

## [0.2.0] - 2026-12-27

### Added
- Strict Google A2UI Basic Catalog superset (all 18 A2UI primitives + `grid`, `table`, `chart`, `stat`, `progress`, `badge`, `switch`, `cite`, `AsyncImage`, `AppBlock`).
- Pure transport-agnostic SDK boundary (`intelligent-ui/catalog`, `prompt`, `server`, `client`) decoupled from host Agent thinking/tool protocols (`docs/architecture.md`).
- `<AppBlock>` isolated `srcdoc` iframe escape hatch with `sandbox="allow-scripts"` and `CSP: default-src 'none'`.
- Flicker-free in-place DOM patching, view-state persistence/rehydration, and responsive mobile layout.
- MIT License, GitHub Actions CI & Release workflows, and runnable OpenAI/React integration examples.
