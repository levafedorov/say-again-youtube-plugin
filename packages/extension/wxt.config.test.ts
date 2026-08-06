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
  it('is exactly what it was before the Firefox target existed, minus browser_specific_settings', async () => {
    expect(await manifestFor('chrome')).toEqual({
      name: 'SayAgain — Learn Languages by Shadowing YouTube',
      description:
        'A minimalist shadowing tool, built right into YouTube. For those who want to practice a language in the flow of watching.',
      permissions: ['storage', 'alarms', 'identity'],
      action: {},
      host_permissions: ['*://*.youtube.com/*', 'http://localhost:3000/*'],
    })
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
  it('fits inside AMO’s name limit, which the Chrome name does not', async () => {
    const firefoxName = (await manifestFor('firefox')).name as string

    expect(firefoxName.length).toBeLessThanOrEqual(AMO_NAME_LIMIT)
    // The reason the two names differ at all. Stated here so that a future reader who shortens
    // the Chrome name — the honest fix, which collapses this back to one string — can see that
    // the branch has become unnecessary rather than guessing.
    expect(((await manifestFor('chrome')).name as string).length).toBeGreaterThan(AMO_NAME_LIMIT)
    // The four words a learner types into store search survive the shortening. Losing one of
    // them to save characters is a silent loss of reach, and nothing else would notice.
    for (const word of ['Shadow', 'YouTube', 'Learn', 'Languages']) {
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
  it('is exactly two keys, and that list is the decision', async () => {
    const chrome = (await manifestFor('chrome')) as Record<string, unknown>
    const firefox = (await manifestFor('firefox')) as Record<string, unknown>

    const keys = [...new Set([...Object.keys(chrome), ...Object.keys(firefox)])]
    const differing = keys.filter((key) => JSON.stringify(chrome[key]) !== JSON.stringify(firefox[key]))

    expect(differing.sort()).toEqual(['browser_specific_settings', 'name'])
  })
})

/** The gecko block of the Firefox manifest, or a failure that says which half went missing. */
async function geckoOf() {
  const settings = (await manifestFor('firefox')).browser_specific_settings
  if (!settings?.gecko) throw new Error('the Firefox manifest lost its browser_specific_settings.gecko block')
  return settings.gecko
}
