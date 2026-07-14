import { defineConfig } from '@playwright/test'

// E2E harness for the loaded browser extension. Kept deliberately small and
// serial for a stable first run — this is the "does the process work" proof,
// not yet a broad suite. See e2e/README.md.
export default defineConfig({
  testDir: '.',
  testMatch: '**/*.spec.ts',
  fullyParallel: false,
  workers: 1,
  timeout: 30_000,
  reporter: [['list']],
  use: {
    trace: 'retain-on-failure',
  },
})
