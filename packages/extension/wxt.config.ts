import { defineConfig } from 'wxt'

export default defineConfig({
  srcDir: 'src',
  modules: ['@wxt-dev/module-vue'],
  // Run the dev server / HMR on 3001 so `wxt dev` never collides with the dev backend
  // (tsx on :3000). Does NOT affect BACKEND_URL; this is only WXT's own HMR/reload server.
  dev: { server: { port: 3001 } },
  // Per-mode output folders so the e2e build (`--mode e2e`) lands in its OWN dir and
  // never overwrites the production bundle a human has loaded for manual testing:
  //   production → .output/chrome-mv3   (unchanged — the manual-testing bundle)
  //   e2e        → .output/chrome-mv3-e2e
  //   dev        → .output/chrome-mv3-dev
  // Together with the e2e build's WXT_BACKEND_URL=:3100, this makes the e2e stack
  // (fake backend :3100 + chrome-mv3-e2e) fully independent of the dev stack (real
  // backend :3000 + chrome-mv3) — both run at the same time, no port/folder collision.
  outDirTemplate: '{{browser}}-mv{{manifestVersion}}{{modeSuffix}}',
  // The e2e harness serves the review relay over https (fulfilled by Playwright from
  // the fake backend): a page on https://www.youtube.com cannot frame an http origin —
  // mixed content is blocked before the request is made — so the :3100 backend URL
  // cannot double as the relay origin there. Production keeps the default
  // `${WXT_BACKEND_URL}/review-player.html`.
  vite: (env) => ({
    define:
      env.mode === 'e2e'
        ? { 'import.meta.env.WXT_REVIEW_RELAY_URL': JSON.stringify('https://relay.sayagain.test/review-player.html') }
        : {},
  }),
  manifest: ({ mode }) => ({
    name: 'SayAgain',
    description: 'Capture and replay phrases from YouTube subtitles',
    permissions: ['storage', 'alarms', 'identity'],
    // Backend origin added in Story 2.2 (T-31): host_permissions grant lets the
    // background service-worker fetch the backend without a CORS preflight. Scoped to
    // the backend origin only (NFR16); never <all_urls>. Mode-aware so the e2e build
    // is allowed to reach the fake backend on :3100 (matching .env.e2e), while every
    // other build reaches the dev/prod backend on :3000.
    host_permissions: [
      '*://*.youtube.com/*',
      mode === 'e2e' ? 'http://localhost:3100/*' : 'http://localhost:3000/*',
    ],
    browser_specific_settings: {
      gecko: { id: 'say-again@example.com', strict_min_version: '109.0' },
    },
  }),
})
