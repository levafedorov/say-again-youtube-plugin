import { defineConfig } from '@playwright/test'

// E2E harness for the loaded browser extension. Serial, single worker — this suite is
// about "does the built extension behave", not throughput. See e2e/README.md.
//
// The port is NOT written here any more. It belongs to the worktree (dd.md DD-37) and is
// decided by `e2e/run.mjs`, which is the only sanctioned way in: it takes the worktree's
// exclusive lock, checks the port is genuinely free, builds with a matching
// WXT_BACKEND_URL and only then starts Playwright. A hand-typed `playwright test` holds
// no lock and would happily share a fake backend with somebody else's live run, which is
// the exact accident that produced a reproducible-looking spec failure and cost hours.
// So a missing launcher environment is refused here, by name, with the command to type.
const port = process.env.SAYAGAIN_E2E_PORT
if (!port) {
  throw new Error(
    'SAYAGAIN_E2E_PORT is not set, so this run was not started by the e2e launcher.\n' +
      'Start it with one of:\n' +
      '  pnpm --filter @say-again/extension e2e:build   (build the --mode e2e bundle, then run)\n' +
      '  pnpm --filter @say-again/extension e2e         (run against an existing e2e build)\n' +
      'Those take this worktree\'s e2e lock and pick its port; running `playwright test` by ' +
      'hand takes neither, and two suites sharing one fake backend corrupt each other silently.',
  )
}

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
  // Playwright starts the fake backend before the tests and stops it after, so the whole
  // suite still runs from one command with nothing to launch by hand. It listens on THIS
  // WORKTREE's e2e port — the port the e2e build was built to call, and never :3000, so a
  // real dev backend and this harness coexist. `reuseExistingServer: false` means the run
  // fails rather than testing against whatever already holds the port; the launcher has
  // normally caught that case first and named it.
  webServer: {
    // cwd defaults to this config file's directory (e2e/), so the path is relative to e2e/.
    command: 'node fake-backend/server.mjs',
    env: { FAKE_BACKEND_PORT: port },
    url: `http://localhost:${port}/__test/health`,
    reuseExistingServer: false,
    stdout: 'pipe',
    stderr: 'pipe',
  },
})
