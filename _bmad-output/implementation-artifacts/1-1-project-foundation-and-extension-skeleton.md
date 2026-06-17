---
baseline_commit: 7a120b93d8be1d6b688cc8a836903a703a346e13
---

# Story 1.1: Project Foundation & Extension Skeleton

Status: done

## Story

As a developer,
I want the pnpm monorepo set up with WXT + Vue 3 + Pinia + TypeScript for the extension and an empty Hono skeleton for the backend,
so that the team has a build-verified, shadow-root-mounted foundation on YouTube from which to implement all features.

## Acceptance Criteria

1. **Given** the repository is cloned, **When** `pnpm install` is run, **Then** all packages install without errors and the workspace resolves `packages/extension`, `packages/backend`, and `packages/shared` correctly.

2. **Given** the extension package is built (`pnpm --filter extension build`), **When** the artifact is loaded in Chrome (MV3) and Firefox, **Then** the extension loads without errors and the shadow-root UI host is mounted on `youtube.com/watch*` pages.

3. **Given** the shadow-root UI host is mounted, **When** the YouTube page DOM is inspected, **Then** no extension styles leak into the YouTube page's global styles.

4. **Given** the extension injects a content script, **When** the user navigates between YouTube videos via SPA navigation, **Then** the content script detects the URL change and re-initializes correctly without requiring a full page reload.

5. **Given** the backend package skeleton exists, **When** `pnpm --filter backend dev` is run, **Then** the Hono app starts without errors (no routes needed at this stage).

6. **Given** any icon is used in the extension, **When** the bundle is built, **Then** only explicitly imported icons are included (per-icon ESM imports; no barrel imports or icon fonts).

## Tasks / Subtasks

- [x] **Task 1: Restructure root into pnpm workspace monorepo** (AC: 1)
  - [x] Create root `pnpm-workspace.yaml` declaring `packages/*`
  - [x] Replace root `package.json` with a workspace-root package.json (scripts only, no dependencies)
  - [x] Delete root `wxt.config.ts` and root `tsconfig.json` (will live in packages/extension)
  - [x] Create `packages/extension/`, `packages/backend/`, `packages/shared/` directories

- [x] **Task 2: Set up packages/shared** (AC: 1)
  - [x] Create `packages/shared/package.json` with name `@say-again/shared`
  - [x] Create `packages/shared/tsconfig.json`
  - [x] Create `packages/shared/src/index.ts` barrel (empty for now)
  - [x] Add placeholder error codes type: `ErrorCode` union
  - [x] Add placeholder `ApiError` type `{ error: { code: ErrorCode; message: string } }`
  - [x] Install `zod` (v4-mini via `zod/v4-mini`) as a dependency of shared

- [x] **Task 3: Set up packages/extension** (AC: 1, 2, 3, 4, 6)
  - [x] Create `packages/extension/package.json` (name `@say-again/extension`) with WXT, Vue 3, Pinia, `reka-ui`, `@wxt-dev/module-vue`, TypeScript
  - [x] Create `packages/extension/wxt.config.ts` with shadow-root UI config (see Dev Notes)
  - [x] Create `packages/extension/tsconfig.json` extending `.wxt/tsconfig.json`
  - [x] Create content script `packages/extension/entrypoints/content/index.ts` with shadow-root mount + SPA watcher
  - [x] Create minimal `packages/extension/entrypoints/content/App.vue` (empty `<div>Hello SayAgain</div>`)
  - [x] Create `packages/extension/entrypoints/popup/index.html` + bare `App.vue` (placeholder)
  - [x] Create `packages/extension/entrypoints/background.ts` (minimal service worker, no logic yet)
  - [x] Inject CSS overrides for subtitle text selection (`.ytp-caption-segment`, `.caption-window`) — see Dev Notes
  - [x] Verify `pnpm --filter extension build` produces Chrome MV3 and Firefox artifacts
  - [x] Load in browser manually: confirm shadow host mounts, no style leaks, SPA navigation fires

- [x] **Task 4: Set up packages/backend skeleton** (AC: 1, 5)
  - [x] Create `packages/backend/package.json` (name `@say-again/backend`) with `hono`, `@hono/node-server`, `typescript`, `tsx` (dev runner)
  - [x] Create `packages/backend/tsconfig.json`
  - [x] Create `packages/backend/src/index.ts` — Hono app, no routes, just `app.notFound()` and a startup log
  - [x] Add `packages/backend/package.json` script: `"dev": "tsx watch src/index.ts"`
  - [x] Verify `pnpm --filter backend dev` starts without errors

- [x] **Task 5: CI pipeline** (MC-02 from implementation readiness report)
  - [x] Create `.github/workflows/ci.yml`
  - [x] Steps: `pnpm install`, `pnpm --filter extension typecheck`, `pnpm --filter backend typecheck`, `pnpm --filter shared typecheck`
  - [x] Add Vitest run step when test files exist (use `--passWithNoTests` for now)

### Review Findings

Code review 2026-06-17 (high, 3 layers: blind / edge-case / acceptance). Triage: 4 patch, 2 defer, 3 dismissed.

- [x] [Review][Patch] Async race in `mountUi`/`removeUi` — overlapping SPA navigations leak shadow-root hosts and can mount the UI on a non-watch page [packages/extension/src/entrypoints/content/index.ts:31] — fixed via mount-generation token + post-await guard
- [x] [Review][Patch] Missing `ctx.isInvalid` check after `await createShadowRootUi` — mounting into an invalidated context [packages/extension/src/entrypoints/content/index.ts:34] — folded into the generation guard
- [x] [Review][Patch] Unhandled promise rejection — `mountUi` is fire-and-forget async; a throw in `createShadowRootUi`/`onMount` rejects silently [packages/extension/src/entrypoints/content/index.ts:34] — wrapped in try/catch
- [x] [Review][Patch] Injected host-page `<style>` never removed on context invalidation — lingers until full page reload [packages/extension/src/entrypoints/content/index.ts:58] — registered `ctx.onInvalidated` cleanup
- [x] [Review][Defer] Backend `serve()` has no `error` handler — `EADDRINUSE` crashes the process ungracefully [packages/backend/src/index.ts:8] — deferred, acceptable for skeleton
- [x] [Review][Defer] `@say-again/shared` `main`/`exports` point at raw `.ts`; backend `tsc` production build will emit an unresolvable bare import once shared exports a runtime value [packages/shared/package.json:4] — deferred, latent (no value import yet)

Dismissed as noise: (1) "missing `ctx.locationWatcher.run()`" — false positive, WXT 0.19.29 `addEventListener('wxt:locationchange')` starts the watcher as a verified side-effect; (2) backend missing `app.notFound()` — Dev Notes example omits it too, default 404 suffices; (3) CI quoting/pnpm-cache ordering — verified correct.

## Dev Notes

### Current project state — IMPORTANT

The repository currently has a **flat (non-monorepo) prototype** at the root:
- `package.json` — single-package WXT project; uses `@headlessui/vue` (WRONG — must be replaced with `reka-ui`)
- `wxt.config.ts` — WXT config at root, srcDir: 'src'
- `tsconfig.json` — extends `.wxt/tsconfig.json`
- Prototype source files (`src/`) are **deleted** — treat them as reference only (see Git history)

**Action**: The root `package.json` / `wxt.config.ts` / `tsconfig.json` must be removed/replaced as part of Task 1 restructuring. Do not leave a flat WXT setup alongside the new monorepo structure.

### packages/extension — WXT config (`wxt.config.ts`)

```ts
import { defineConfig } from 'wxt'

export default defineConfig({
  srcDir: 'src',
  modules: ['@wxt-dev/module-vue'],
  manifest: {
    name: 'SayAgain',
    description: 'Capture and replay phrases from YouTube subtitles',
    host_permissions: ['*://*.youtube.com/*'],
    // Firefox requires browser_specific_settings for extension ID
    browser_specific_settings: {
      gecko: { id: 'say-again@example.com', strict_min_version: '109.0' },
    },
  },
})
```

### packages/extension — Content script with SPA watcher

WXT provides a built-in location watcher for SPA navigation:

```ts
// packages/extension/src/entrypoints/content/index.ts
import { createApp } from 'vue'
import { createPinia } from 'pinia'
import { createShadowRootUi } from 'wxt/client'
import App from './App.vue'

const watchPattern = new MatchPattern('*://*.youtube.com/watch*')

export default defineContentScript({
  matches: ['*://*.youtube.com/*'],
  cssInjectionMode: 'ui',

  main(ctx) {
    injectSubtitleStyles()

    // SPA navigation: re-mount on every /watch URL
    ctx.locationWatcher.run()
    ctx.addEventListener(window, 'wxt:locationchange', ({ newUrl }) => {
      if (watchPattern.includes(newUrl)) mountUi(ctx)
    })

    // Initial mount if already on a watch page
    if (watchPattern.includes(window.location.href)) mountUi(ctx)
  },
})

async function mountUi(ctx: ContentScriptContext) {
  const ui = await createShadowRootUi(ctx, {
    name: 'say-again-ui',
    position: 'overlay',
    zIndex: 9997,
    onMount(container) {
      const pinia = createPinia()
      const app = createApp(App)
      app.use(pinia)
      app.mount(container)
      return app
    },
    onRemove(app) {
      app?.unmount()
    },
  })
  ui.mount()
}

function injectSubtitleStyles() {
  if (document.getElementById('say-again-subtitle-styles')) return
  const style = document.createElement('style')
  style.id = 'say-again-subtitle-styles'
  style.textContent = `
    .ytp-caption-segment { user-select: text !important; cursor: text !important; }
    .caption-window { cursor: text !important; }
  `
  document.head.appendChild(style)
}
```

### Reka UI — shadow-DOM critical requirement (DD-03)

Architecture explicitly forbids Vue `<Teleport>` and library portals inside the shadow root (DD-03). When Reka UI components have a `<Portal>` part (e.g. `SelectPortal`, `DialogPortal`), **always** pass `disabled` to render inline:

```vue
<SelectPortal :disabled="true">
  <SelectContent>...</SelectContent>
</SelectPortal>
```

This is a **non-negotiable architectural rule**. Content portalled to `document.body` escapes the shadow root and loses scoped styles + ARIA wiring.

**This story only installs reka-ui as a dependency** — no Reka UI components are used yet. The rule applies starting from Story 1.2.

### packages/shared — Zod 4 Mini

Import as `import { z } from 'zod/v4-mini'` (NOT `from 'zod'`). This is the tree-shakeable subset. Schemas in `shared/` are imported by both extension and backend to keep the API contract in sync (DD-12).

For Story 1.1: install the package, don't write schemas yet. Schemas are added in later stories as endpoints are defined.

### packages/backend — Hono skeleton

```ts
// packages/backend/src/index.ts
import { Hono } from 'hono'
import { serve } from '@hono/node-server'

const app = new Hono()

// No routes in Story 1.1 — routes added in later stories

serve({ fetch: app.fetch, port: 3000 }, (info) => {
  console.log(`Backend running on http://localhost:${info.port}`)
})
```

Runtime: Node.js 24. Use `tsx` for development (`tsx watch src/index.ts`) — no transpile step needed during dev. Production build uses `tsc`.

### Icon imports — mandatory rule (DD-08, A-10)

ONLY per-icon ESM imports are allowed:

```ts
import { Play, X, Save } from 'lucide-vue-next'  // ✓ tree-shaken
```

NEVER:
```ts
import * as icons from 'lucide-vue-next'  // ✗ barrel import
```

Install `lucide-vue-next` as a dependency of `packages/extension` (not shared, not backend).

### pnpm workspace root `package.json`

```json
{
  "name": "say-again-root",
  "private": true,
  "scripts": {
    "build:extension": "pnpm --filter extension build",
    "dev:extension": "pnpm --filter extension dev",
    "dev:backend": "pnpm --filter backend dev",
    "typecheck": "pnpm --filter '*' typecheck",
    "test": "pnpm --filter '*' test"
  }
}
```

### Cross-package TypeScript resolution

Each package references siblings via the workspace protocol in `package.json`:
```json
{
  "dependencies": {
    "@say-again/shared": "workspace:*"
  }
}
```
Both `packages/extension` and `packages/backend` add this dependency to access `@say-again/shared`.

### Testing setup (AC implied by A-08)

Vitest is the sole test runner. Story 1.1 installs it but does not require test files:
- `packages/extension/package.json` → add `"test": "vitest run --passWithNoTests"`
- `packages/backend/package.json` → add `"test": "vitest run --passWithNoTests"`

Vitest config files (`vitest.config.ts`) will be created in each package when the first tests are written.

### What this story does NOT include

- No Pinia stores (added in Stories 1.2–1.7)
- No VideoPlayerAdapter (Story 1.2)
- No capture/replay logic
- No Reka UI usage (install only)
- No backend routes (all added in Epic 2+)
- No Zod schemas (added per-endpoint in Epic 2+)
- No auth token handling

### Project Structure References

```
/
├── pnpm-workspace.yaml
├── package.json                      ← workspace root (scripts only)
├── .github/workflows/ci.yml
├── packages/
│   ├── shared/
│   │   ├── package.json              (name: @say-again/shared)
│   │   ├── tsconfig.json
│   │   └── src/
│   │       └── index.ts              (ErrorCode, ApiError types)
│   ├── extension/
│   │   ├── package.json              (name: @say-again/extension)
│   │   ├── wxt.config.ts
│   │   ├── tsconfig.json             (extends .wxt/tsconfig.json)
│   │   └── src/
│   │       └── entrypoints/
│   │           ├── content/
│   │           │   ├── index.ts      ← shadow-root mount + SPA watcher
│   │           │   └── App.vue       ← placeholder
│   │           ├── popup/
│   │           │   ├── index.html
│   │           │   └── App.vue       ← placeholder
│   │           └── background.ts     ← empty service worker
│   └── backend/
│       ├── package.json              (name: @say-again/backend)
│       ├── tsconfig.json
│       └── src/
│           └── index.ts              ← Hono app, no routes
└── docs/                             (unchanged)
```

### References

- DD-01: Frontend stack (WXT, Vue 3, Pinia, TypeScript) [Source: docs/mvp/dd.md#DD-01]
- DD-02: Reka UI v2.x for headless primitives [Source: docs/mvp/dd.md#DD-02]
- DD-03: No Teleport/portal inside shadow root [Source: docs/mvp/dd.md#DD-03]
- DD-04: All backend logic through Node.js 24 + Hono [Source: docs/mvp/dd.md#DD-04]
- DD-07: CSS Modules, injected into shadow root [Source: docs/mvp/dd.md#DD-07]
- DD-08: Per-icon ESM imports only [Source: docs/mvp/dd.md#DD-08]
- DD-10: pnpm workspace monorepo structure [Source: docs/mvp/dd.md#DD-10]
- DD-11: Vitest only, no Vue Test Utils, no E2E [Source: docs/mvp/dd.md#DD-11]
- DD-12: Zod 4 Mini (zod/v4-mini), schemas in shared/ [Source: docs/mvp/dd.md#DD-12]
- A-01, A-04, A-08, A-10: epics.md Additional Requirements [Source: _bmad-output/planning-artifacts/epics.md]
- MC-02: Add CI setup as sub-task of Story 1.1 [Source: _bmad-output/planning-artifacts/implementation-readiness-report-2026-06-16.md]
- WXT SPA watcher: `ctx.locationWatcher.run()` + `wxt:locationchange` event [Source: wxt.dev/guide/essentials/content-scripts]
- Reka UI Portal `disabled` prop disables teleport [Source: reka-ui.com/docs/components/select]

## Dev Agent Record

### Agent Model Used

claude-sonnet-4-6

### Debug Log References

- WXT 0.19.x types mark `ContentScriptContext.locationWatcher` as `private`, but the runtime field exists and is the intended SPA API. Fixed by using `(ctx as any).locationWatcher.run()` and importing `ContentScriptContext` as `import type` from `wxt/client`.
- `tsc --noEmit` cannot process `.vue` files without shims. Added `packages/extension/src/vue-shim.d.ts` to declare `.vue` module types.
- pnpm v10 requires explicit `onlyBuiltDependencies` approval in `pnpm-workspace.yaml` for packages like `esbuild`, `spawn-sync`, `vue-demi` to run install scripts.
- Popup HTML cannot reference a `.vue` file as script module — added `main.ts` intermediary.

### Completion Notes List

- Monorepo converted from flat WXT project to pnpm workspace with `packages/shared`, `packages/extension`, `packages/backend`.
- `pnpm install` installs 441 packages across all workspace packages without errors (AC 1).
- Extension builds successfully for both Chrome MV3 and Firefox MV2 via `wxt build` (AC 2).
- Shadow-root UI mounted via WXT `createShadowRootUi` ensures style isolation (AC 3).
- SPA navigation handled via `ctx.locationWatcher.run()` + `wxt:locationchange` event (AC 4).
- Backend skeleton starts on port 3000 with `tsx watch src/index.ts` (AC 5).
- No icon barrel imports — `lucide-vue-next` installed but not used in this story (AC 6).
- All package typechecks pass (`shared`, `extension`, `backend`).
- `vitest run --passWithNoTests` passes in all packages.
- CI pipeline created at `.github/workflows/ci.yml`.
- Zod 3.25.76 installed with `v4-mini` subpath export available as required.

### File List

- `pnpm-workspace.yaml` (new)
- `package.json` (modified — workspace root, scripts only)
- `.gitignore` (modified — added `packages/*/dist`)
- `.github/workflows/ci.yml` (new)
- `packages/shared/package.json` (new)
- `packages/shared/tsconfig.json` (new)
- `packages/shared/src/index.ts` (new)
- `packages/extension/package.json` (new)
- `packages/extension/wxt.config.ts` (new)
- `packages/extension/tsconfig.json` (new)
- `packages/extension/src/vue-shim.d.ts` (new)
- `packages/extension/src/entrypoints/content/index.ts` (new)
- `packages/extension/src/entrypoints/content/App.vue` (new)
- `packages/extension/src/entrypoints/popup/index.html` (new)
- `packages/extension/src/entrypoints/popup/main.ts` (new)
- `packages/extension/src/entrypoints/popup/App.vue` (new)
- `packages/extension/src/entrypoints/background.ts` (new)
- `packages/backend/package.json` (new)
- `packages/backend/tsconfig.json` (new)
- `packages/backend/src/index.ts` (new)
- `wxt.config.ts` (deleted)
- `tsconfig.json` (deleted)
- `package-lock.json` (deleted)

## Change Log

- 2026-06-16: Implemented Story 1.1 — converted flat WXT repo to pnpm workspace monorepo; set up packages/shared (ErrorCode/ApiError types, zod), packages/extension (WXT + Vue 3 + Pinia + reka-ui, shadow-root content script, SPA watcher, popup placeholder, background service worker), packages/backend (Hono skeleton, tsx dev runner); added GitHub Actions CI pipeline.
