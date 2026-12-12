# Co-Tray Monorepo

A pnpm + Turborepo monorepo with React 19, Tailwind CSS v4, Electrobun 2, Vite+ (Oxlint + Oxfmt + Vitest + Rolldown/tsdown), Playwright E2E testing, and GitHub Actions CI/CD with Vercel deployment.

## Workspace Layout

- `apps/web` (`@co-tray/web`): Web application built with Vite+, React 19, Tailwind CSS v4, and TypeScript (dev server on `http://localhost:5173`).
- `apps/desktop` (`@co-tray/desktop`): Desktop application built with Electrobun 2 (Bun main process + typed RPC), React 19, Tailwind CSS v4, Vite+, and TypeScript (renderer HMR on `http://localhost:5174`).
- `apps/e2e` (`@co-tray/e2e`): Playwright end-to-end test suite targeting both `@co-tray/web` and `@co-tray/desktop` renderer apps.
- `packages/tailwind-config` (`@co-tray/tailwind-config`): Shared Tailwind CSS v4 theme tokens, base styles, and monorepo `@source "../"` scanning directive.
- `packages/ui` (`@co-tray/ui`): Shared React UI component library (`SurfaceCard`, `Badge`, `Button`, `cn`) styled with Tailwind CSS v4.
- `packages/utils` (`@co-tray/utils`): Shared TypeScript utilities bundled with `vp pack`.
- `packages/tsconfig` (`@co-tray/tsconfig`): Shared TypeScript presets (`base.json`, `react.json`, `library.json`, `bun.json`).

## Prerequisites

- Node.js `24.14.1` (see `.node-version`, `engines.node >=22.18.0`)
- pnpm `12.26.0`
- Bun (required for Electrobun desktop main process builds and dev runtime)

## Setup

```bash
pnpm install
pnpm --filter @co-tray/desktop prepare:devkit
pnpm --filter @co-tray/e2e exec playwright install chromium
```

- `prepare:devkit` runs `electrobun prepare` to generate `apps/desktop/.hutch/devkit` for TypeScript resolution and Vite renderer aliases.
- `playwright install chromium` downloads the Chromium binary used by `@co-tray/e2e`.

### Desktop Colab authorization (macOS)

Sign-in is disabled in browser preview and without an app-owned Google **Desktop** OAuth client. Supply `CO_TRAY_GOOGLE_CLIENT_ID` and `CO_TRAY_GOOGLE_CLIENT_SECRET` to the desktop main process at launch. Do not commit values, use a `VITE_` prefix, embed credentials in a build, or reuse a CLI client. A desktop client secret cannot prove app identity; the flow also requires PKCE and one-time state.

**Accounts → Add Colab account** opens the system browser for Colab read-only consent. The app checks the subscription tier before saving the refresh credential in macOS Keychain. Each grant creates a separate local ID, not a verified Google identity. SQLite stores the ID and last verified plan. After expiry or restart, authorization is unverified; this slice does not refresh credentials, monitor runtimes, or read balances.

Local tests use a loopback listener, simulated Google responses and an isolated credential store. They do **not** establish [project eligibility or release readiness](docs/research/desktop-feasibility.md#授权测试与发布). Real validation requires separate approval and a designated test project and account.

## Tailwind CSS v4 Architecture

- `@co-tray/tailwind-config/styles.css` defines `@import "tailwindcss";`, `@source "../";`, shared `@theme` design tokens, and base styles.
- `@source "../"` automatically scans `packages/ui` and any future shared packages under `packages/` whenever `apps/web` or `apps/desktop` compiles CSS via `@tailwindcss/vite`.
- Root `vite.config.ts` enables Oxfmt `sortTailwindcss` against `./packages/tailwind-config/styles.css` (including the `cn` helper) so Tailwind class order stays consistent across apps and shared packages.

## Common Commands

- Code quality (`vp check` runs Oxfmt, Oxlint with `typeAware` & `typeCheck`, and tsrs):

```bash
pnpm check
pnpm check:fix
pnpm fmt
pnpm fmt:check
pnpm lint
pnpm lint:fix
```

- Unit & component tests (Vitest + `happy-dom` + Testing Library + `@vitest/coverage-v8`):

```bash
pnpm test
pnpm test:coverage
pnpm test:watch
```

- End-to-end tests (Playwright):

```bash
pnpm test:e2e
```

- Builds, typechecks & full readiness check via Turborepo:

```bash
pnpm build
pnpm typecheck
pnpm ready
```

- Development servers:

```bash
pnpm dev
pnpm dev:web
pnpm dev:desktop
```

## CI/CD & Vercel Deployment

- **CI ([.github/workflows/ci.yml](.github/workflows/ci.yml))**: Runs on `push` / `pull_request` to `main` with separate jobs for `quality` (`vp check` + `typecheck`), `unit-test` (Vitest V8 coverage + artifact upload), `build-web`, `e2e` (Playwright Chromium + HTML report artifact), and `build-desktop` (`macos-latest` with Bun).
- **CD to Vercel ([.github/workflows/cd-vercel.yml](.github/workflows/cd-vercel.yml) & [apps/web/vercel.json](apps/web/vercel.json))**:
  - For Vercel Dashboard / Git integration, set the project's **Root Directory** to `apps/web`; `apps/web/vercel.json` runs filtered workspace installs, Turborepo builds, SPA rewrites, security headers, and `turbo-ignore`.
  - For GitHub Actions CD (`cd-vercel.yml`), configure repository secrets `VERCEL_TOKEN`, `VERCEL_ORG_ID`, and `VERCEL_PROJECT_ID` (plus optional `TURBO_TOKEN` secret and `TURBO_TEAM` variable for Turborepo remote caching).
