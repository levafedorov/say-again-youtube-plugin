import { defineConfig, type UserManifest } from 'wxt'

/** WXT's own shape for `browser_specific_settings.gecko` — `{ id?, strict_min_version?,
 *  strict_max_version?, update_url? }`, all optional (wxt/dist/types.d.ts). Derived rather
 *  than re-typed by hand so that a WXT upgrade which renames or re-types one of these four
 *  fields fails HERE, at compile time, instead of at AMO. */
type WxtGecko = NonNullable<NonNullable<UserManifest['browser_specific_settings']>['gecko']>

/**
 * The Firefox `gecko` block is lifted out of the manifest function and given a type, and the
 * reason is the opposite of the one it looks like. It is NOT a workaround for the compiler
 * refusing `data_collection_permissions`: the compiler refuses nothing here. WXT's
 * `UserManifest` is built on `chrome.runtime.ManifestV3`, and that type carries a
 * `[key: string]: any` index signature (@types/chrome/index.d.ts:8179), so the whole object
 * this file returns is unchecked — measured, not assumed: with the gecko block written inline,
 * `id: 123` compiles, and so does `description: 42`.
 *
 * So this `const` is the ONLY thing standing between the block AMO reads and a silent typo.
 * `GeckoSettings` is an explicit annotation on a fresh object literal, which is the one place
 * TypeScript still runs its excess-property check — `idd:` instead of `id:` is a compile error
 * because of these lines and nothing else. Intersecting `WxtGecko` keeps the two fields WXT
 * does know checked against WXT's own declaration rather than against a hand copy of it.
 *
 * **Do not delete this when WXT's types catch up.** Deleting it removes the only checking the
 * block has and leaves no error behind to notice. When WXT learns
 * `data_collection_permissions`, drop that one member from the intersection below and keep
 * everything else exactly as it is.
 */
type GeckoSettings = WxtGecko & {
  id: string
  strict_min_version: string
  data_collection_permissions: { required: string[]; optional: string[] }
}

/**
 * Everything Firefox needs that Chrome does not, in one place (DD-33).
 *
 * **The id is not a cosmetic string.** Gecko derives the OAuth redirect URL from it —
 * lowercase-hex SHA-1 of the UTF-8 id under `extensions.allizom.org`
 * (toolkit/components/extensions/child/ext-identity.js) — so this exact value permanently
 * pins `https://f8b3bc69daf74e11dce2875a338143871fb212a1.extensions.allizom.org/`, which is
 * the URL registered in Supabase's redirect allowlist. Changing the id silently changes that
 * URL, and Google sign-in on Firefox then fails at Supabase's callback with nothing on our
 * side to explain it. The previous value, `say-again@example.com`, was a placeholder that had
 * never been through a build.
 *
 * **`strict_min_version` is 128.0 and the binding constraint is one line of manifest**: the
 * timedtext sniffer is a `world: "MAIN"` content script, which Gecko only honours from 128
 * (bug 1736575). Without it there is no transcript, therefore no strip and no capture — the
 * product does not merely degrade, it has nothing to show. The other candidates are all lower
 * and are named in DD-33 so the number is not re-derived from the wrong one later: 127 for
 * MV3 host permissions granted at install, 109 for `browser.action`. Cost: Firefox 109–127 is
 * dropped (T-72).
 *
 * **`data_collection_permissions` is mandatory for new AMO listings** (since 2025-11-03) and
 * is shown to the user at install. The split is not "what is sensitive" but "what the product
 * does without an account": `required` is what cannot be declined and leave anything working,
 * `optional` is everything that only happens once there is one.
 *   • `websiteContent` — the selected subtitle phrase travels to our backend to be translated,
 *     for signed-out users too. That is the core feature; it cannot be optional.
 *   • `authenticationInfo` (the password, DD-05), `personallyIdentifyingInfo` (the email
 *     address — Mozilla scopes `authenticationInfo` to passwords/usernames/PINs and puts the
 *     address here), `browsingActivity` (a saved card carries `video_url` / `video_title` to
 *     the `videos` table, dd.md §6), and `technicalAndInteraction` (product analytics, DD-32).
 *
 * The last of those carries a behaviour consequence that is easy to miss when reading this as
 * a form to fill in: **Mozilla forbids requiring `technicalAndInteraction`**, so declaring it
 * as optional is a promise that declining it changes something.
 *
 * IT DOES NOT, TODAY, AND THAT IS DELIBERATE — read this before touching either side.
 * A consent gate was designed (DD-33) and built at the analytics writer's drain, and Lev
 * withdrew it on 2026-08-05: a permission that is off by default is not analytics-with-consent,
 * it is just no analytics, so the machinery bought nothing. Nothing under src/lib/analytics/
 * changed. So this key offers a choice the code does not honour. That reaches no one right
 * now — nothing is published to addons.mozilla.org and there is no other route to a Firefox
 * user — but it is the reason `DW-105` exists, and it has a deadline rather than a date:
 * BEFORE THE FIRST AMO SUBMISSION, either the gate comes back or `technicalAndInteraction`
 * comes out of this list. Shipping both as they are is a false statement to users and grounds
 * for rejection. Below Firefox 140 the whole key is inert — the browser does not understand
 * it — so there at least no promise is displayed; that is the only part of this that fails
 * safe. The other three categories are accurate and are not affected by any of it.
 */
const FIREFOX_GECKO: GeckoSettings = {
  id: 'sayagain@say-again.app',
  strict_min_version: '128.0',
  data_collection_permissions: {
    required: ['websiteContent'],
    optional: [
      'technicalAndInteraction',
      'browsingActivity',
      'personallyIdentifyingInfo',
      'authenticationInfo',
    ],
  },
}

export default defineConfig({
  srcDir: 'src',
  modules: ['@wxt-dev/module-vue'],
  // MV3 is pinned HERE and not as a `--mv3` flag in each npm script, and the difference is not
  // stylistic. WXT 0.19 resolves the manifest version as
  //   `mergedConfig.manifestVersion ?? (browser === 'firefox' || browser === 'safari' ? 2 : 3)`
  // (wxt/dist/core/utils/building/resolve-config.mjs), so a bare `wxt build -b firefox`
  // produces MV2 — where `browser.action` does not exist and the key is `browser_action`.
  // That is the collapse DW-86 described: background.ts dereferences `browser.action` at
  // module scope, so the whole worker dies and takes sync, translation and auth with it.
  //
  // A flag would restate "this project is MV3" in build:firefox, zip:firefox, lint:firefox and
  // every Firefox command added afterwards, and it is wrong the first time someone types
  // `wxt build -b firefox` by hand or adds a fourth script and forgets. Here the fact has one
  // home, is inherited by hand-typed commands too, and the only remaining route to an MV2
  // artifact is an explicit `--mv2` that nobody has a reason to type. Chrome is unaffected:
  // the expression above already resolved it to 3 (DD-33, decision 1).
  manifestVersion: 3,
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
  //
  // It is also ONE function for both browsers, and that is a decision rather than an accident
  // (DD-33, decision 2). WXT offers two other places to shape a manifest —
  // `hooks['build:manifestGenerated']` and `transformManifest` — and both are refused for the
  // same reason: they run AFTER this, so the answer to "what is in the Firefox manifest" would
  // stop being readable in one file. A second config file per browser is refused likewise.
  //
  // EXACTLY ONE KEY BRANCHES ON `browser`, and that list is the point rather than a detail:
  //   • `browser_specific_settings` — present on Firefox, ABSENT on Chrome
  // It was two until 2026-08-12: `name` branched as well, because AMO caps a listing name at
  // 45 characters and the Chrome name was 47. The rename to a 31-character title cleared the
  // ceiling for both stores, so that branch is gone and the name has one home again.
  // Everything else is identical because it is written once and not branched, which is what
  // makes "the Chrome manifest did not change" checkable as a near-equality with a one-key
  // exception list (wxt.config.test.ts) instead of an argument about which differences were
  // meant. Add a third branch here and that test is where you will hear about it.
  //
  // `manifestVersion` is destructured but unused. It is named because it is part of this
  // function's declared argument (WXT's `ConfigEnv` carries exactly `mode`, `command`,
  // `browser`, `manifestVersion`), and because a reader arriving to add a per-MV difference
  // should see that the value is already in hand rather than reach for `import.meta.env`.
  manifest: ({ mode, browser, manifestVersion }) => {
    const isFirefox = browser === 'firefox'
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
      //
      // 2026-08-05: Firefox was given a DIFFERENT name, as a forced move — AMO rejects any
      // listing whose name exceeds 45 characters (`web-ext lint` fails with `JSON_INVALID
      // /name`, a hard gate rather than advice) and the Chrome name was 47. The cost was named
      // at the time: a user-facing string had two homes, which is exactly the shape DD-31
      // refused for `default_title`. The note ended by saying the honest fix — shortening the
      // name for BOTH stores so it collapses back to one home — was a store-listing decision
      // and therefore Lev's, not this file's.
      //
      // 2026-08-12: LEV MADE THAT DECISION, so the branch is gone and `name` is one string
      // again. `SayAgain — Shadowing on YouTube` is **31 characters**, comfortably inside both
      // ceilings, which is what removes the constraint rather than working around it. Note the
      // deliberate loss, so nobody restores it by accident thinking it was an oversight: the
      // title no longer carries `Learn` or `Languages`, two of the four words a learner types
      // into store search, and those were added on purpose on 2026-08-03. Lev traded that reach
      // for a shorter title that reads the same in both stores. `Shadowing` and `YouTube`
      // remain, and `on` — dropped in 2026-08-03 to save room — comes back now that there is
      // room. Changing this is still a release and not an edit (see the top of this note).
      name: 'SayAgain — Shadowing on YouTube',
      description:
        'A minimalist shadowing tool, built right into YouTube. For those who want to practice a language in the flow of watching.',
      // `scripting` is DD-34's one cost: on install and on update the worker injects the
      // content scripts into the YouTube tabs that were ALREADY OPEN, because Chrome injects a
      // `content_scripts` entry only into documents that begin loading afterwards. It adds NO
      // host permission — `tabs.query({ url })` and `scripting.executeScript` both work against
      // the `*://*.youtube.com/*` grant below — and Chrome attaches no user-facing warning to
      // it, which is what makes the update carrying this fix install itself for every existing
      // user instead of sitting disabled pending re-acceptance (AC-104's rule, honoured).
      permissions: ['storage', 'alarms', 'identity', 'scripting'],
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
      // THE FLOOR IS TIED TO ONE MANIFEST KEY, NOT PICKED (DD-35). 111 is the Chrome version
      // that first honours `content_scripts[].world: "MAIN"` — and that key IS the timedtext
      // sniffer (`src/entrypoints/timedtext-sniffer.content.ts`, DW-9). Below 111 the sniffer's
      // script is never injected into the page's own JS world, so no transcript is ever
      // captured: no rolling strip, no per-word capture, nothing to show on any video. The
      // extension installed and was inert, with no error anywhere, which is the state this key
      // exists to make unreachable — the store shows *Not compatible* instead of Install.
      //
      // DO NOT BUMP THIS NUMBER WITHOUT NAMING THE KEY THAT DEMANDS THE NEW ONE. The three
      // other candidates a reader is most likely to re-derive by accident are all LOWER and
      // none of them binds: `world` on `scripting.executeScript` (DD-34's injection) is Chrome
      // 95, the `scripting` API itself is 88, and `chrome.action` / the MV3 service worker is
      // 88. In particular DD-34 does NOT raise this floor — dropping the activation fix would
      // not lower it. Firefox's equivalent is `strict_min_version: 128.0` above, the version
      // that first honours the same key (T-72); the two engines each have one home for the
      // number and there is no branch between them.
      //
      // UNBRANCHED ON PURPOSE, even though Gecko does not understand the key. Firefox ignores an
      // unknown top-level key with a console warning and loads the add-on, and `addons-linter`
      // says NOTHING WHATEVER about this key — MEASURED, not predicted: `pnpm lint:firefox` exits
      // 0 with 0 errors and 4 warnings, and all four are pre-existing and about
      // `strict_min_version` and `innerHTML` (2026-08-06). An earlier version of this comment
      // predicted a `MANIFEST_FIELD_UNSUPPORTED` warning here; the prediction was wrong in the
      // safe direction, DD-35 was corrected to the measurement, and the conclusion it supported
      // is unchanged. Writing the key once keeps the `browser` exception list at
      // exactly two keys (`name`, `browser_specific_settings`), which is what makes "the Chrome
      // manifest did not change" checkable as a near-equality (DD-33, DD-35). If a future
      // addons-linter starts reporting it, and reports it as an ERROR, a third branch becomes the
      // right answer — and it is a decision to record in DD-33, not a quiet edit here.
      minimum_chrome_version: '111',
      // Present on Firefox, ABSENT on Chrome — where this key has always been inert, and
      // where until 2026-08-05 it sat carrying `say-again@example.com` and
      // `strict_min_version: 109.0`. Leaving a stale copy in the Chrome artifact would give
      // the add-on id two live values in one file with the wrong one at the top, and it is
      // the copy a reader finds first. So Chrome loses the key outright, and that loss is the
      // WHOLE of the Chrome manifest's exception list (DD-33, decision 3).
      //
      // A conditional SPREAD rather than `browser_specific_settings: isFirefox ? {…} : undefined`:
      // the second form leaves the key present holding `undefined`, which WXT then merges and
      // may emit — and "absent" here has to mean absent, not present-and-empty. The test asserts
      // the key is missing from `Object.keys()` for exactly this reason.
      ...(isFirefox ? { browser_specific_settings: { gecko: FIREFOX_GECKO } } : {}),
    }
  },
})
