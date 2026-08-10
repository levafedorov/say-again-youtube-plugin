import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    // `wxt.config.test.ts` is named explicitly because it lives BESIDE the thing it tests
    // rather than under src/, and Vitest offers no CLI escape hatch for this — there is a
    // `--dir` and an `--exclude`, but no `--include`, so a file outside these patterns is not
    // "skipped", it is invisible. A test that never runs is worse than no test: `pnpm test`
    // stays green and the manifest guarantees it holds look guarded.
    //
    // `e2e/*.test.mjs` is the third pattern, and it is deliberately NOT recursive. The e2e
    // folder's harness modules (`occupancy.mjs`, `run.mjs` — which port this worktree owns,
    // who holds the lock) are plain Node and are unit-tested beside themselves; without this
    // pattern those tests would have been invisible in exactly the way described above. One
    // star and not two, because `e2e/**` would sweep in the Playwright `*.spec.ts` suite,
    // which needs a real browser and a fake backend and must never be started by `pnpm test`.
    include: ['src/**/*.test.ts', 'wxt.config.test.ts', 'e2e/*.test.mjs'],
  },
})
