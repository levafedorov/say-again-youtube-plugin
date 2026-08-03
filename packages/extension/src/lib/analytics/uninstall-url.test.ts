import { describe, it, expect, vi } from 'vitest'

// The client half of AC-108, which until now was covered by nothing at all: Playwright
// cannot uninstall an extension, and `chrome.runtime` exposes no getter for the uninstall
// URL, so neither the e2e suite nor a browser can read back what was registered. The
// coverage map said a unit test guarded it. This is that test.
//
// What it is really protecting is a sentence in the PUBLISHED privacy policy: the install
// id is in the URL fragment, so it never reaches our server unless the person answers the
// question. `#id=` → `?id=` is a one-character edit that reads as a tidy-up, passes every
// other test in the repo, and quietly puts the id into every access log — the exact leak
// the fragment exists to remove.
import { registerUninstallUrl } from './uninstall-url'

const INSTALL_ID = 'f3a1c9d2-4b6e-4f21-9c7d-1e2b3c4d5e6f'
const BASE = 'https://api.say-again.app'

function rig(opts: { installId?: string; failsWith?: unknown; setterThrows?: boolean } = {}) {
  const registered: string[] = []
  const errors: unknown[] = []

  const getInstallId = vi.fn(async () => {
    if (opts.failsWith !== undefined) throw opts.failsWith
    return opts.installId ?? INSTALL_ID
  })
  const setUninstallURL = vi.fn(async (url: string) => {
    registered.push(url)
    if (opts.setterThrows) throw new Error('browser said no')
  })

  return {
    registered,
    errors,
    getInstallId,
    setUninstallURL,
    run: () =>
      registerUninstallUrl({
        getInstallId,
        setUninstallURL,
        baseUrl: BASE,
        onError: (err) => errors.push(err),
      }),
  }
}

describe('the uninstall URL carries the install id in the FRAGMENT (AC-108)', () => {
  it('registers exactly the goodbye page with #id=<install id>, and nothing else', async () => {
    const r = rig()
    await r.run()

    expect(r.registered).toEqual([`${BASE}/goodbye.html#id=${INSTALL_ID}`])
    expect(r.setUninstallURL).toHaveBeenCalledTimes(1)
  })

  it('puts the id after a `#`, never after a `?` — the whole point of the fragment', async () => {
    // A fragment is not sent to the server: it is not in the request line and not in an
    // access log, and the id reaches us only in the body of POST /a/uninstall, only if the
    // person answers. The published privacy policy says so. `?id=` would make that untrue
    // for every person who merely OPENS the page.
    const r = rig()
    await r.run()

    const url = new URL(r.registered[0]!)
    expect(url.hash, `the id is not in the fragment: ${r.registered[0]}`).toBe(`#id=${INSTALL_ID}`)
    expect(url.search, `a query string appeared: ${r.registered[0]}`).toBe('')
    expect(url.pathname).toBe('/goodbye.html')
    expect(url.origin).toBe(BASE)
  })

  it('carries the id and nothing else — no second parameter rides along', async () => {
    const r = rig()
    await r.run()

    const params = new URLSearchParams(new URL(r.registered[0]!).hash.slice(1))
    expect([...params.keys()]).toEqual(['id'])
    expect(params.get('id')).toBe(INSTALL_ID)
  })

  it('is built from the injected backend origin, not a hardcoded one', async () => {
    const registered: string[] = []
    await registerUninstallUrl({
      getInstallId: async () => INSTALL_ID,
      setUninstallURL: (url) => { registered.push(url) },
      baseUrl: 'http://localhost:3100',
    })

    expect(registered).toEqual([`http://localhost:3100/goodbye.html#id=${INSTALL_ID}`])
  })

  it('escapes the id, so a value with URL syntax in it cannot reshape the address', async () => {
    // Today's ids are UUIDs and need no escaping. The escaping is what keeps that a fact
    // about the URL rather than a fact about the id — dropping it is the other silent way
    // this line goes wrong.
    const r = rig({ installId: 'a b&x=1#y' })
    await r.run()

    const url = new URL(r.registered[0]!)
    expect(url.search).toBe('')
    const params = new URLSearchParams(url.hash.slice(1))
    expect([...params.keys()]).toEqual(['id'])
    expect(params.get('id')).toBe('a b&x=1#y')
  })
})

describe('registering it can never break the worker (AC-107)', () => {
  it('an id that will not resolve registers NOTHING rather than something broken', async () => {
    const r = rig({ failsWith: new Error('storage is gone') })

    await expect(r.run()).resolves.toBeUndefined()
    expect(r.registered).toEqual([])
    expect(r.errors).toHaveLength(1)
  })

  it('a browser that refuses the call does not reject into the worker start-up', async () => {
    const r = rig({ setterThrows: true })

    await expect(r.run()).resolves.toBeUndefined()
    expect(r.errors).toHaveLength(1)
  })

  it('reports the failure rather than swallowing it silently', async () => {
    const boom = new Error('storage is gone')
    const r = rig({ failsWith: boom })
    await r.run()

    expect(r.errors[0]).toBe(boom)
  })

  it('works without an onError at all', async () => {
    await expect(
      registerUninstallUrl({
        getInstallId: async () => { throw new Error('nope') },
        setUninstallURL: () => {},
        baseUrl: BASE,
      }),
    ).resolves.toBeUndefined()
  })
})
