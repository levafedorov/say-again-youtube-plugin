import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    // `wxt.config.test.ts` is named explicitly because it lives BESIDE the thing it tests
    // rather than under src/, and Vitest offers no CLI escape hatch for this — there is a
    // `--dir` and an `--exclude`, but no `--include`, so a file outside these patterns is not
    // "skipped", it is invisible. A test that never runs is worse than no test: `pnpm test`
    // stays green and the manifest guarantees it holds look guarded.
    include: ['src/**/*.test.ts', 'wxt.config.test.ts'],
  },
})
