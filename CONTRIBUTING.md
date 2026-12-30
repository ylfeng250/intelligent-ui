# Contributing to Intelligent UI

Thank you for your interest in contributing to **Intelligent UI**!

## Core Design Principle (Please Read Before Opening a PR)

`intelligent-ui` is strictly scoped as an **interactive Markdown / MDX UI engine** — a drop-in replacement for `<ReactMarkdown />`.

- **Do** keep `src/sdk/` focused on: Component Catalog, Prompt generation, Static Validation, Streaming Compilation, Sandboxed Execution, and In-Place DOM Rendering.
- **Do NOT** couple `src/sdk/` to upstream Agent protocols (`thinking`, `tool_call`, `tool_result`, citations, auth, or framework-specific SSE envelopes). Host integration examples belong in `examples/` or `src/app/`. See [`docs/architecture.md`](./docs/architecture.md).
- **Zero runtime dependencies**: Keep `package.json` `"dependencies"` empty. Development tooling belongs strictly in `"devDependencies"`.

## Local Development Setup

Requires **Node.js >= 22.18** (native TypeScript execution).

```bash
git clone https://github.com/ylfeng250/intelligent-ui.git
cd intelligent-ui
npm install
npm run dev
```

Open `http://127.0.0.1:5178` to launch the interactive playground.

## Verification Checklist

Before opening a Pull Request, make sure all checks pass locally:

```bash
npm run typecheck   # Strict TypeScript check (tsc --noEmit)
npm test            # Unit & CLI test suite
npm run boundary    # 19 boundary cases across 6 categories
npm run edge        # Edge-case & watchdog recovery checks
npm run build       # Production bundle build
```

When adding or modifying components in `src/shared/catalog.ts`:
1. Update the DOM renderer (`src/renderer/renderer.ts`) to support flicker-free in-place updates.
2. Add or update unit tests in `tests/`.
3. Keep [`docs/syntax.md`](./docs/syntax.md) and [`docs/syntax.zh-CN.md`](./docs/syntax.zh-CN.md) in sync with catalog changes.

## Commit Style

Use concise [Conventional Commits](https://www.conventionalcommits.org/):
- `feat: ...`
- `fix: ...`
- `docs: ...`
- `test: ...`
- `chore: ...`

## License

By contributing, you agree that your contributions will be licensed under the [MIT License](./LICENSE).
