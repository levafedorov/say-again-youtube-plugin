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
  // the whole suite runs from one command. It listens on the DEDICATED e2e port
  // :3100 (the port the e2e build is built to call) — deliberately NOT :3000, so a
  // real dev backend on :3000 and this harness can run at the same time.
  // `reuseExistingServer: false` means the run fails fast if something else already
  // holds :3100 rather than testing against it.
  webServer: {
    // cwd defaults to this config file's directory (e2e/), so the path is
    // relative to e2e/. FAKE_BACKEND_PORT is passed explicitly (the server also
    // defaults to 3100) so the port lives in one obvious place.
    command: 'node fake-backend/server.mjs',
    env: { FAKE_BACKEND_PORT: '3100' },
    url: 'http://localhost:3100/__test/health',
    reuseExistingServer: false,
    stdout: 'pipe',
    stderr: 'pipe',
  },
})
