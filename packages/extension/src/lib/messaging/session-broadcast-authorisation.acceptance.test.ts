// The session-changed broadcast reaches open YouTube tabs on Firefox (§13.6, NFR18).
//
// The criterion is met today and the deliverable is the test that pins it, so what follows
// is a guard rather than a fix. What it guards is worth stating in the user's terms: the
// person signs in on the SayAgain auth tab, and the YouTube tab they left open in the
// background is supposed to notice — the strip picks up their account, their saved cards
// appear, the free-tier counter goes away. The worker tells that tab by asking
// `browser.tabs.query({ url })` which tabs are on YouTube.
//
// On Gecko that call needs EITHER the `tabs` permission OR a host permission that matches
// the URL being queried. We hold the second, so it works — and the survey that opened this
// batch was wrong to call it a divergence (DD-33, *What was struck*, decision 9). But the
// thing it rests on is a manifest key, and a manifest key is exactly the sort of thing a
// later change narrows without realising what was leaning on it. If the YouTube host
// permission were ever scoped down, `tabs.query` would silently return an EMPTY LIST on
// Firefox — not an error, not a rejected promise — and sign-in would simply never reach the
// open tab. Nothing would be red anywhere.
//
// The second assertion is the opposite guard. `tabs` is the other way to authorise the same
// call, and it is the "fix" somebody reaches for when this breaks. It is a broad, scary
// permission that would change the Chrome Web Store's permission warning and force every
// existing install to re-accept (NFR16). Adding it must be a deliberate decision, not a
// debugging step, so this test says so out loud.
import { describe, it, expect } from 'vitest'
import config from '../../../wxt.config'

type Manifest = {
  permissions?: string[]
  host_permissions?: string[]
}

function manifestFor(browser: string): Manifest {
  const m = (config as { manifest?: unknown }).manifest
  const built = typeof m === 'function' ? (m as (env: unknown) => unknown)({ mode: 'production', command: 'build', browser, manifestVersion: 3 }) : m
  return built as Manifest
}

/** Does a manifest match pattern cover this URL? The subset the broadcast actually uses. */
function matches(pattern: string, url: string): boolean {
  const m = /^(\*|https?|file|ftp):\/\/(\*|\*\.[^/*]+|[^/*]*)(\/.*)$/.exec(pattern)
  if (!m) return false
  const [, scheme, host, path] = m
  const u = new URL(url)
  const schemeOk = scheme === '*' ? u.protocol === 'http:' || u.protocol === 'https:' : `${scheme}:` === u.protocol
  const hostOk =
    host === '*' ? true : host.startsWith('*.') ? u.hostname === host.slice(2) || u.hostname.endsWith(host.slice(1)) : u.hostname === host
  const pathOk = new RegExp(`^${path.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`).test(
    u.pathname + u.search,
  )
  return schemeOk && hostOk && pathOk
}

const OPEN_YOUTUBE_TABS = [
  'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  'https://www.youtube.com/',
  'https://m.youtube.com/watch?v=dQw4w9WgXcQ',
  'http://www.youtube.com/watch?v=dQw4w9WgXcQ',
]

describe('the broadcast to open YouTube tabs is authorised by a host permission we actually hold', () => {
  it('every YouTube tab the worker needs to reach is covered by a declared host permission', () => {
    const hosts = manifestFor('chrome').host_permissions ?? []

    const uncovered = OPEN_YOUTUBE_TABS.filter((url) => !hosts.some((p) => matches(p, url)))

    expect(
      uncovered,
      `tabs.query({url}) returns an EMPTY LIST on Firefox for a URL no host permission matches — sign-in would never reach these tabs, silently. Declared: ${JSON.stringify(hosts)}`,
    ).toEqual([])
  })

  it('does not rely on the broad `tabs` permission, and must not start to', () => {
    // If this goes red, someone has added `tabs` — most likely while chasing a broadcast
    // that was not arriving. That is the wrong fix twice over: the host permission already
    // authorises the call, and `tabs` changes the store's permission warning and forces
    // every existing Chrome install to re-accept before the extension runs again.
    const permissions = manifestFor('chrome').permissions ?? []

    expect(permissions).not.toContain('tabs')
  })

  it('holds for the Firefox target too, whatever else differs between the two manifests', () => {
    // The two manifests are meant to differ in exactly two keys (DD-33: `name` and
    // `browser_specific_settings`). Host permissions are not one of them, and this is the
    // criterion that would be quietly broken if they became one.
    const hosts = manifestFor('firefox').host_permissions ?? []

    const uncovered = OPEN_YOUTUBE_TABS.filter((url) => !hosts.some((p) => matches(p, url)))

    expect(uncovered).toEqual([])
    expect(manifestFor('firefox').permissions ?? []).not.toContain('tabs')
  })
})
