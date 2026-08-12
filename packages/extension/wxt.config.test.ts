// What the manifest FUNCTION returns, per target — not what a build writes to disk.
//
// Why the function and not the artifact. The alternative is running `wxt build` twice and
// reading two manifest.json files, which is three minutes per run and needs a working
// toolchain, node_modules and a `shared` package that has already been compiled. Nobody runs a
// three-minute test on every push, so in practice it would run at review time, which is after
// the damage. The manifest function is pure — it takes `{ mode, command, browser,
// manifestVersion }` and returns an object — so calling it directly costs milliseconds and
// tests the DEFINITION SITE, which is the thing a person edits. WXT's own contribution on top
// (version, icons, background, content_scripts, web_accessible_resources) is WXT's to get
// right and does not change when this file's subject changes.
//
// The expensive mistake this file exists to prevent is A4's: Firefox support is added, and
// something in the Chrome manifest moves with it. That failure is completely silent — the
// Chrome build succeeds, the store accepts the package, and the symptom is a permission the
// extension no longer has or a store listing whose title changed without anyone deciding to
// change it. So the Chrome half below is asserted as a DEEP EQUALITY against a literal copy of
// what the function returned before the Firefox work started (captured from
// `.output/chrome-mv3/manifest.json` on 2026-08-05), not as a list of spot checks: a spot
// check cannot see a key that was added, and adding one is exactly what happened here.

import { describe, expect, it } from 'vitest'
import config from './wxt.config'

/** AMO refuses any listing whose name is longer than this — `web-ext lint` fails outright. */
const AMO_NAME_LIMIT = 45

/**
 * Call the manifest function the way WXT calls it. `mode` defaults to what `wxt build` and
 * `wxt zip` pass; `command` and `manifestVersion` are the rest of WXT's `ConfigEnv`, which
 * carries exactly these four fields and nothing else.
 */
async function manifestFor(browser: string, mode = 'production') {
  // `manifest` may legally be a plain object in WXT. It is a function here on purpose (the
  // backend origin has to be read AFTER the mode's .env file is loaded), and the day someone
  // flattens it back to an object every assertion below would silently stop testing anything.
  if (typeof config.manifest !== 'function') {
    throw new Error('wxt.config.ts must keep `manifest` as a function — see its own comment on why')
  }
  return await config.manifest({ mode, command: 'build', browser, manifestVersion: 3 })
}

describe('the MV3 pin', () => {
  // The pin's whole job is to be inherited by commands nobody has written yet, including ones
  // typed by hand. WXT 0.19 defaults firefox to MV2, where `browser.action` does not exist and
  // background.ts's module-scope dereference takes the entire worker down with it (DW-86). A
  // `--mv3` flag in the npm scripts would look identical in a green test run and would be
  // wrong the first time somebody runs `wxt build -b firefox` directly.
  it('lives in the config, so no command has to remember it', () => {
    expect(config.manifestVersion).toBe(3)
  })
})

describe('the Chrome manifest', () => {
  // Byte-for-byte what the function returned before Firefox existed as a target, minus the one
  // key that was deliberately removed. If a Firefox change reaches Chrome, this is where it
  // shows up — and it shows up as a diff naming the key, not as a mystery in the store.
  it('is exactly what it was before the Firefox target existed, minus browser_specific_settings and plus the fresh-install pair', async () => {
    expect(await manifestFor('chrome')).toEqual({
      // Renamed 2026-08-12 (Lev). 'SayAgain — Shadowing on YouTube' is 31 characters, inside
      // both store ceilings, which also removed the Chrome/Firefox name split this file used
      // to have to reason about.
      name: 'SayAgain — Shadowing on YouTube',
      description:
        'A minimalist shadowing tool, built right into YouTube. For those who want to practice a language in the flow of watching.',
      // `scripting` was added by batch/fresh-install (DD-34): the worker injects the content
      // scripts into the YouTube tabs that were already open at install or update, because
      // Chrome puts a `content_scripts` entry only into documents that begin loading
      // afterwards. It is the only permission that batch added, and it adds no host — which is
      // what keeps AC-104's promise: no permission warning, so an installed copy is not
      // disabled pending the user re-accepting it.
      permissions: ['storage', 'alarms', 'identity', 'scripting'],
      action: {},
      host_permissions: ['*://*.youtube.com/*', 'http://localhost:3000/*'],
      // Also batch/fresh-install (DD-35). NOTE THAT THIS PINS THE VALUE, not merely the key's
      // presence — `toEqual` compares it — and that is deliberate: the worth of this assertion is
      // that it is TOTAL, "every Chrome key with its exact value", which is what catches a key
      // nobody decided on. The cost is that RAISING THE FLOOR IS A THREE-PLACE EDIT, and all
      // three are named here so the next person finds them instead of one red test at a time:
      //   1. `wxt.config.ts`                          — the definition site
      //   2. this literal
      //   3. `src/build-targets.acceptance.test.ts`   — `FRESH_INSTALL_ADDITIONS`, which feeds
      //                                                 the production AND the e2e comparison
      // The two at-least checks below are NOT the place a raise is registered; they exist to stop
      // a DROP slipping through, and they stay green through a raise by design.
      minimum_chrome_version: '111',
    })
  })

  // AC-112 / DD-35. Deliberately not an equality: this assertion's job is to catch a floor being
  // LOWERED, so it goes red on a slide back and stays green through a raise — the shape
  // `strict_min_version`'s test already uses.
  //
  // It does NOT make a raise a one-line change, and reading it that way is the trap. The
  // whole-manifest equality above pins the value too, on purpose; a raise is the three-place edit
  // listed beside that literal. What an at-least check buys is not freedom to raise, it is that a
  // DROP cannot pass by editing one number and calling it a correction.
  it('floors at Chrome 111, the version that first honours the world:MAIN sniffer', async () => {
    const raw = (await manifestFor('chrome')).minimum_chrome_version

    // A string, the way the store reads it, and shaped like a version rather than a bare number.
    expect(typeof raw, 'minimum_chrome_version must be a string').toBe('string')
    expect(String(raw)).toMatch(/^\d+(\.\d+)*$/)
    expect(
      Number.parseInt(String(raw).split('.')[0]!, 10),
      `minimum_chrome_version is ${raw}. The binding requirement is ONE manifest key — ` +
        `content_scripts[].world: "MAIN", the timedtext sniffer — which Chrome honours from 111. ` +
        `Below it that script never reaches the page's own JS world, so no transcript is ever ` +
        `captured: every video looks like a video with no captions, with nothing to say why. ` +
        `The three lower candidates a reader re-derives by accident do NOT bind — world on ` +
        `scripting.executeScript is 95, the scripting API is 88, chrome.action/MV3 is 88 — so ` +
        `DD-34's activation fix neither raises this floor nor would lowering it follow from ` +
        `dropping the fix. Raising the number is allowed — name the new key that demands it, and ` +
        `expect to edit three places (wxt.config.ts, this file's whole-manifest equality, and ` +
        `build-targets.acceptance.test.ts's FRESH_INSTALL_ADDITIONS), not just this check.`,
    ).toBeGreaterThanOrEqual(111)
  })

  // The key is INERT on Gecko — Firefox ignores an unknown top-level key and loads the add-on —
  // and it is written once anyway. That is the point: an inert key does not earn a third
  // `browser` branch, and writing it unbranched is what holds the difference list at the bottom
  // of this file at exactly two keys (DD-33, DD-35). This is AC-112's "asserted in BOTH
  // manifests", the Firefox half.
  it('declares the same Chrome floor in the Firefox manifest, unbranched', async () => {
    const chromeFloor = (await manifestFor('chrome')).minimum_chrome_version
    const firefoxFloor = (await manifestFor('firefox')).minimum_chrome_version

    // AN AT-LEAST CHECK HERE TOO, not `toBe('111')`, and for a narrower reason than "so a raise
    // stays green" — the whole-manifest equality above pins the value regardless, so a raise is
    // the three-place edit listed there whatever this line does. The reason is that THIS test is
    // only supposed to be about the key being UNBRANCHED. A hardcoded '111' here would make it
    // fail on a raise for a reason that has nothing to do with its subject, which is the kind of
    // red that teaches people to edit numbers until the suite goes quiet.
    expect(
      Number.parseInt(String(firefoxFloor).split('.')[0]!, 10),
      `the Firefox manifest declares minimum_chrome_version ${firefoxFloor}`,
    ).toBeGreaterThanOrEqual(111)
    // The half this test actually exists for: the same value on both targets, from one unbranched
    // line in the config. A third `browser` branch is a decision to record in DD-33, not a quiet
    // edit — and an inert key does not earn one (DD-35).
    expect(firefoxFloor).toBe(chromeFloor)
  })

  // Not a duplicate of the equality above: `toEqual` treats a key holding `undefined` as
  // absent, so it would pass on a `browser_specific_settings: isFirefox ? {…} : undefined`
  // that leaves the key present and empty. Chrome must not carry this key AT ALL — it was
  // inert there, and the
  // values it carried (say-again@example.com, 109.0) were a placeholder and a wrong floor
  // sitting above the real ones in the same file.
  it('carries no gecko block whatsoever, not even an empty one', async () => {
    expect(Object.keys(await manifestFor('chrome'))).not.toContain('browser_specific_settings')
  })

  // The mode-aware backend origin is the reason `manifest` is a function at all (T-32). Adding
  // `browser` to its argument is exactly the kind of edit that quietly drops `mode` on the
  // floor, and the symptom would be a production bundle asking for permission to reach
  // localhost — or an e2e bundle that cannot reach the fake backend.
  it('still derives its backend origin from the build mode', async () => {
    expect((await manifestFor('chrome', 'e2e')).host_permissions).toEqual([
      '*://*.youtube.com/*',
      'http://localhost:3100/*',
    ])
  })
})

describe('the Firefox manifest', () => {
  // 2026-08-12: this used to assert the OPPOSITE of its second line — that the Chrome name
  // did NOT fit AMO's limit, which is why the two targets carried different names at all. Lev
  // renamed to a 31-character title, so BOTH now fit and the branch is gone. The assertion is
  // kept and inverted rather than deleted: the limit is a hard AMO gate (`web-ext lint` fails
  // with `JSON_INVALID /name`), so the day somebody lengthens the title again this is what
  // says so, before the store does.
  it('fits inside AMO’s name limit — and so does Chrome’s, which is why there is one name now', async () => {
    const firefoxName = (await manifestFor('firefox')).name as string
    const chromeName = (await manifestFor('chrome')).name as string

    expect(firefoxName.length).toBeLessThanOrEqual(AMO_NAME_LIMIT)
    expect(chromeName.length).toBeLessThanOrEqual(AMO_NAME_LIMIT)
    // One home, not two. This is the property the rename bought, and it is the one a future
    // lengthening would silently take away by forcing the branch back.
    expect(chromeName).toBe(firefoxName)
    // What a learner types into store search. `Learn` and `Languages` were DROPPED by Lev's
    // 2026-08-12 decision — a deliberate trade of reach for a title that reads the same in both
    // stores — so only these two are guaranteed. Do not quietly re-add the other two here.
    for (const word of ['Shadowing', 'YouTube']) {
      expect(firefoxName).toContain(word)
    }
  })

  it('names a real add-on id, because that id permanently pins the sign-in redirect URL', async () => {
    const gecko = (await geckoOf()) as Record<string, unknown>

    // Gecko derives the OAuth redirect URL from the id (SHA-1 of it, under
    // extensions.allizom.org), and that URL is registered by hand in Supabase's allowlist. A
    // placeholder id here means Google sign-in on Firefox fails at Supabase's callback — with
    // nothing on our side able to say why.
    expect(gecko.id).toBe('sayagain@say-again.app')
    expect(String(gecko.id)).not.toMatch(/example\.com/)
  })

  it('floors at 128, the version that first honours the world:MAIN sniffer', async () => {
    const gecko = (await geckoOf()) as Record<string, unknown>

    // Not 109 (browser.action) and not 127 (host permissions granted at install): those are
    // the numbers a reader is most likely to re-derive by accident, and both are too low.
    // Below 128 the timedtext sniffer never runs, so there is no transcript, no strip and no
    // capture — the product has nothing to show rather than a missing corner.
    expect(Number.parseFloat(String(gecko.strict_min_version))).toBeGreaterThanOrEqual(128)
  })

  it('declares data collection the way Mozilla requires, with analytics optional', async () => {
    const gecko = (await geckoOf()) as Record<string, unknown>
    const declared = gecko.data_collection_permissions as { required: string[]; optional: string[] }

    // Mandatory for new AMO listings since 2025-11-03; without it the listing is refused.
    expect(declared).toBeTruthy()
    // The selected phrase goes to our backend to be translated even when signed out. It is the
    // product; it cannot be declined and leave anything working.
    expect(declared.required).toEqual(['websiteContent'])
    // Everything that only happens once there is an account, plus analytics.
    expect(declared.optional).toEqual([
      'technicalAndInteraction',
      'browsingActivity',
      'personallyIdentifyingInfo',
      'authenticationInfo',
    ])
    // The one Mozilla forbids us to require. Moving it into `required` would be a policy
    // breach rather than a stricter setting, and AMO would reject the listing for it — this
    // assertion is what turns that into a red test instead of a rejection e-mail.
    expect(declared.required).not.toContain('technicalAndInteraction')
  })
})

describe('the difference between the two targets', () => {
  // The list IS the decision (DD-33, decision 2): everything else is identical because it is
  // written once and not branched. A third branch added here — however reasonable it looks in
  // isolation — turns "the Chrome manifest did not change" from a checkable near-equality into
  // an argument about which differences were intended, which is precisely the argument nobody
  // wins six months later.
  // 2026-08-12: was two keys until the rename. `name` branched only because AMO caps a listing
  // name at 45 characters and the Chrome name was 47; a 31-character title cleared both
  // ceilings, so the branch went and this list shrank. Shrinking is the good direction — the
  // point of the assertion is that the list is DECIDED, so a key appearing here that nobody
  // chose is the failure it is looking for.
  it('is exactly one key, and that list is the decision', async () => {
    const chrome = (await manifestFor('chrome')) as Record<string, unknown>
    const firefox = (await manifestFor('firefox')) as Record<string, unknown>

    const keys = [...new Set([...Object.keys(chrome), ...Object.keys(firefox)])]
    const differing = keys.filter((key) => JSON.stringify(chrome[key]) !== JSON.stringify(firefox[key]))

    expect(differing.sort()).toEqual(['browser_specific_settings'])
  })
})

/** The gecko block of the Firefox manifest, or a failure that says which half went missing. */
async function geckoOf() {
  const settings = (await manifestFor('firefox')).browser_specific_settings
  if (!settings?.gecko) throw new Error('the Firefox manifest lost its browser_specific_settings.gecko block')
  return settings.gecko
}
