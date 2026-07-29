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
  // `${WXT_BACKEND_URL}/review-player.html` — the SAME origin as the backend, which is
  // why the relay needs no host_permissions entry of its own (framing a document and
  // exchanging postMessages require no host grant; only fetch does).
  vite: (env) => ({
    define:
      env.mode === 'e2e'
        ? { 'import.meta.env.WXT_REVIEW_RELAY_URL': JSON.stringify('https://relay.sayagain.test/review-player.html') }
        : {},
  }),
  // Manifest is a FUNCTION so it is built after mode-specific .env files are loaded
  // (T-32, CI/CD prereq P1): the backend origin in host_permissions is derived from
  // the same WXT_BACKEND_URL the runtime reads (src/lib/config.ts). A hardcoded origin
  // that drifts from the env var silently blocks background fetches — no CORS error,
  // just a network failure — and a hardcoded LOCALHOST origin makes a production build
  // impossible outright: the store bundle would be asking for permission to reach the
  // developer's own machine. The mode-aware fallback keeps the e2e stack on :3100 and
  // everything else on :3000 when the env var is absent.
  manifest: ({ mode }) => {
    const backendOrigin = new URL(
      import.meta.env.WXT_BACKEND_URL ??
        (mode === 'e2e' ? 'http://localhost:3100' : 'http://localhost:3000'),
    ).origin
    return {
      // These two ARE the store listing (DW-65). The Chrome Web Store takes its title
      // from `name` and its 132-character summary from `description`, and shows both
      // read-only in the dashboard — so changing them is a release, not an edit, and
      // the cost is a review cycle. The bare brand name carried neither "YouTube" nor
      // "languages", the two words a learner actually types into store search, and the
      // old summary described the mechanism rather than the reason to want it.
      name: 'SayAgain — Learn Languages on YouTube',
      description:
        'Save any phrase from YouTube subtitles, get the translation, replay the exact moment, and review it later as a flashcard.',
      permissions: ['storage', 'alarms', 'identity'],
      // Backend origin added in Story 2.2 (T-31): host_permissions grant lets the
      // background service-worker fetch the backend without a CORS preflight. Scoped to
      // the backend origin only (NFR16); never <all_urls>.
      host_permissions: ['*://*.youtube.com/*', `${backendOrigin}/*`],
      browser_specific_settings: {
        gecko: { id: 'say-again@example.com', strict_min_version: '109.0' },
      },
    }
  },
})
