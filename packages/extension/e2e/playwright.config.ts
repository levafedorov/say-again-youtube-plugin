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
  // Playwright starts the fake backend before the tests and stops it after, so
  // the whole suite runs from one command. It listens on :3000 (the port the
  // extension is built to call); `reuseExistingServer: false` means the run fails
  // fast if something else already holds :3000 rather than testing against it.
  webServer: {
    // cwd defaults to this config file's directory (e2e/), so the path is
    // relative to e2e/.
    command: 'node fake-backend/server.mjs',
    url: 'http://localhost:3000/__test/health',
    reuseExistingServer: false,
    stdout: 'pipe',
    stderr: 'pipe',
  },
})
