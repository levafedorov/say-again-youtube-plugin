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
      //
      // 2026-08-03: "by Shadowing" added (Lev). It trades reach for precision and the
      // trade was made deliberately — `shadowing` is searched only by people who already
      // know the term, and the two extra words push `YouTube` further right, where a
      // narrow store surface truncates first. What it buys is that the title now names
      // the method the product is built around rather than the mechanism, which is the
      // same correction the summary got. `on` was dropped to keep the title short.
      //
      // 2026-08-03: the summary was rewritten too (Lev), because it had stopped agreeing
      // with the line directly above it on the store page: the title says shadowing, the
      // detailed description is entirely about saying phrases out loud, and the summary
      // still listed the mechanism — save, translate, replay, review — with no mention of
      // speaking at all. It now names what the product IS ("a minimalist shadowing tool")
      // and who it is for, which is the same move the title made.
      name: 'SayAgain — Learn Languages by Shadowing YouTube',
      description:
        'A minimalist shadowing tool, built right into YouTube. For those who want to practice a language in the flow of watching.',
      permissions: ['storage', 'alarms', 'identity'],
      // The toolbar icon is SayAgain's on/off switch (DD-31). `browser.action.onClicked`
      // fires only when an `action` key is declared AND it has no `default_popup`
      // ("This event will not fire if the action has a popup"), so this key is what
      // makes the click reach the worker at all — and an empty object is deliberately
      // all of it. `default_icon` is left out because WXT already derives `icons` from
      // src/public/icon/{16,32,48,128}.png and the browser falls back to `icons` for
      // the action, so naming them here would be a second definition site for the same
      // four files. `default_title` is left out because the tooltip is one of the two
      // things the state indicator says (lib/toolbar/action-state.ts) and a
      // user-facing string with two homes drifts. No permission is added: `action`
      // requires none.
      action: {},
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
