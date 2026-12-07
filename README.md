# Co-Tray Monorepo

A pnpm + Turborepo monorepo containing a Vite+ React web app, an Electrobun + React desktop app, shared workspace packages, and unified Oxlint + Oxfmt tooling via Vite+.

## Workspace Layout

- `apps/web` (`@co-tray/web`): Web frontend built with Vite+, React 19, and TypeScript (dev server on `http://localhost:5173`).
- `apps/desktop` (`@co-tray/desktop`): Desktop application built with Electrobun 2 (Bun main process), React 19, Vite+, and TypeScript (renderer HMR on `http://localhost:5174`).
- `packages/utils` (`@co-tray/utils`): Shared TypeScript utility library bundled with `vp pack` and tested with Vitest (`vite-plus/test`).
- `packages/tsconfig` (`@co-tray/tsconfig`): Shared TypeScript presets (`base.json`, `react.json`, `library.json`, `bun.json`).

## Prerequisites

- Node.js `>=22.18.0`
- pnpm `12.26.0`
- Bun (used for Electrobun desktop main process development and builds)

## Setup

```bash
pnpm install
pnpm --filter @co-tray/desktop prepare:devkit
```

`prepare:devkit` runs `electrobun prepare` to generate `apps/desktop/.hutch/devkit` for IDE/TypeScript resolution and Vite renderer builds.

## Common Commands

- Format, lint (Oxlint with type-aware checks), and type-check via Vite+:

```bash
pnpm check
pnpm check:fix
```

- Run formatting (`oxfmt`) or linting (`oxlint`) individually:

```bash
pnpm fmt
pnpm fmt:check
pnpm lint
pnpm lint:fix
```

- Orchestrate builds, type-checks, and tests across the monorepo with Turborepo:

```bash
pnpm build
pnpm typecheck
pnpm test
pnpm ready
```

- Start development servers:

```bash
pnpm dev
pnpm dev:web
pnpm dev:desktop
```
