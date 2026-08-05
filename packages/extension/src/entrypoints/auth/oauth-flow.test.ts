import { describe, it, expect } from 'vitest'
import { parseOAuthCallback, OAuthError } from './oauth-flow'

function makeJwt(payload: Record<string, unknown>): string {
  const toB64url = (s: string) =>
    btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '')
  const header = toB64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
  const body = toB64url(JSON.stringify(payload))
  return `${header}.${body}.fakesig`
}

function makeRedirect(params: Record<string, string>): string {
  const fragment = new URLSearchParams(params).toString()
  return `https://example.chromiumapp.org/#${fragment}`
}

const MOCK_JWT = makeJwt({ sub: 'user-uuid-abc', email: 'google@example.com', exp: 9999999999 })

describe('parseOAuthCallback — success', () => {
  it('extracts tokens and user from a valid implicit-flow fragment', () => {
    const url = makeRedirect({
      access_token: MOCK_JWT,
      refresh_token: 'refresh-xyz',
      expires_at: '9999999999',
      expires_in: '3600',
      token_type: 'bearer',
    })
    const session = parseOAuthCallback(url)
    expect(session.accessToken).toBe(MOCK_JWT)
    expect(session.refreshToken).toBe('refresh-xyz')
    expect(session.expiresAt).toBe(9999999999)
    expect(session.user.id).toBe('user-uuid-abc')
    expect(session.user.email).toBe('google@example.com')
  })

  it('falls back to expires_in when expires_at is absent', () => {
    const before = Math.floor(Date.now() / 1000)
    const url = makeRedirect({
      access_token: MOCK_JWT,
      refresh_token: 'refresh-xyz',
      expires_in: '3600',
    })
    const session = parseOAuthCallback(url)
    const after = Math.floor(Date.now() / 1000)
    expect(session.expiresAt).toBeGreaterThanOrEqual(before + 3600)
    expect(session.expiresAt).toBeLessThanOrEqual(after + 3600)
  })
})

describe('parseOAuthCallback — error fragment', () => {
  it('throws OAuthError when fragment carries error=access_denied', () => {
    const url = makeRedirect({
      error: 'access_denied',
      error_description: 'User cancelled the flow.',
    })
    try {
      parseOAuthCallback(url)
      expect.fail('should have thrown')
    } catch (e) {
      expect(e).toBeInstanceOf(OAuthError)
      expect((e as OAuthError).code).toBe('access_denied')
      expect((e as OAuthError).message).toContain('cancelled')
    }
  })
})

describe('parseOAuthCallback — missing tokens', () => {
  it('throws OAuthError when access_token is absent', () => {
    const url = makeRedirect({ refresh_token: 'refresh-xyz', expires_in: '3600' })
    expect(() => parseOAuthCallback(url)).toThrow(OAuthError)
  })

  it('throws OAuthError when refresh_token is absent', () => {
    const url = makeRedirect({ access_token: MOCK_JWT, expires_in: '3600' })
    expect(() => parseOAuthCallback(url)).toThrow(OAuthError)
  })
})

describe('parseOAuthCallback — malformed JWT', () => {
  it('throws OAuthError for a token with wrong number of segments', () => {
    const url = makeRedirect({
      access_token: 'notajwt',
      refresh_token: 'refresh-xyz',
      expires_in: '3600',
    })
    expect(() => parseOAuthCallback(url)).toThrow(OAuthError)
  })

  it('throws OAuthError when JWT payload is not valid base64url JSON', () => {
    const url = makeRedirect({
      access_token: 'header.!!!notbase64.sig',
      refresh_token: 'refresh-xyz',
      expires_in: '3600',
    })
    expect(() => parseOAuthCallback(url)).toThrow(OAuthError)
  })
})

describe('parseOAuthCallback — invalid redirect URL', () => {
  it('throws OAuthError for an empty redirect string', () => {
    expect(() => parseOAuthCallback('')).toThrow(OAuthError)
  })

  it('throws OAuthError for a non-URL redirect string', () => {
    expect(() => parseOAuthCallback('not-a-url')).toThrow(OAuthError)
  })
})

// ═══════════════════════════════════════════════════════════════════════════════════════
// A Google sign-in on FIREFOX carries the Firefox redirect URL, and no code path assumes
// `*.chromiumapp.org` (NFR18 — the extension must function identically on Chrome and
// Firefox; the add-on id the URL is derived from is fixed in DD-33).
//
// The survey that opened this batch reported that Firefox's identity redirect URL is a
// per-installation UUID and therefore could not be pre-registered with anyone. That is
// false, and its falseness is what these cases pin: Gecko DERIVES the URL from the add-on
// id, as lowercase-hex SHA-1 of the UTF-8 id under `extensions.allizom.org`
// (`toolkit/components/extensions/child/ext-identity.js`). It is stable, and it is
// computable offline — which is why the single console entry it needs can be made before a
// Firefox build has ever been installed anywhere.
//
// WHAT THESE CASES CAN AND CANNOT PROVE, stated rather than implied. `handleGoogle` lives
// inside `auth/App.vue`'s `<script setup>`, and this project runs vitest with
// `environment: 'node'` and no `@vue/test-utils` — there is no way here to mount the
// component and click the button. So the flow is proved in two halves: the half that is
// executable (the parser, driven with real Firefox redirect URLs) is RUN, and the half that
// is not (the three statements that fetch the URL and hand it on) is asserted against the
// actual source text, in the same fitness-function style as
// `lib/analytics/one-writer-boundary.test.ts`. A hand-rolled re-enactment of those three
// statements against fakes was the alternative and is worse: it would assert that the test
// does the right thing, not that `App.vue` does.
//
// `auth/App.vue` NEEDS NO CHANGE and none is made. It already asks the browser rather than
// building a URL, which is the whole reason this item is a test and not a fix.

import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

/** The add-on id this batch decided on (DD-33), and the URL Gecko derives from it. */
const FIREFOX_ADDON_ID = 'sayagain@say-again.app'
const FIREFOX_REDIRECT_URL =
  'https://f8b3bc69daf74e11dce2875a338143871fb212a1.extensions.allizom.org/'

const SRC = join(process.cwd(), 'src')
const APP_VUE = readFileSync(join(SRC, 'entrypoints', 'auth', 'App.vue'), 'utf8')

/** The body of `handleGoogle`, from its signature to the next function declaration. */
function handleGoogleSource(): string {
  const start = APP_VUE.indexOf('async function handleGoogle(')
  expect(start, 'handleGoogle no longer exists in auth/App.vue').toBeGreaterThan(-1)
  const end = APP_VUE.indexOf('async function handleRequestReset(', start)
  return APP_VUE.slice(start, end > start ? end : undefined)
}

/** Every non-test source file under src/ — the same walk as `one-writer-boundary.test.ts`. */
function sourceFilesUnderSrc(dir = SRC, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) sourceFilesUnderSrc(full, out)
    else if (!/\.test\.ts$/.test(entry) && /\.(ts|vue|mts)$/.test(entry)) out.push(full)
  }
  return out
}

function firefoxRedirect(params: Record<string, string>): string {
  return `${FIREFOX_REDIRECT_URL}#${new URLSearchParams(params).toString()}`
}

describe('the Firefox redirect URL is derived, stable and computable offline', () => {
  it('is lowercase-hex SHA-1 of the add-on id, under extensions.allizom.org', () => {
    // Not a test of our code — a test of the claim the batch's Q4 answer rests on, so that
    // the one URL Lev has to paste into Supabase's redirect allowlist is checkable here
    // rather than taken on trust from a comment. If the add-on id ever changes, this is
    // where the new URL comes from, and changing the id costs that re-registration.
    const hash = createHash('sha1').update(FIREFOX_ADDON_ID, 'utf8').digest('hex')
    expect(`https://${hash}.extensions.allizom.org/`).toBe(FIREFOX_REDIRECT_URL)
  })
})

describe('the callback parser does not care whose redirect host it is', () => {
  it('parses a successful sign-in returned to the Firefox redirect URL', () => {
    const session = parseOAuthCallback(
      firefoxRedirect({
        access_token: MOCK_JWT,
        refresh_token: 'refresh-firefox',
        expires_at: '9999999999',
        token_type: 'bearer',
      }),
    )
    expect(session.accessToken).toBe(MOCK_JWT)
    expect(session.refreshToken).toBe('refresh-firefox')
    expect(session.user.email).toBe('google@example.com')
  })

  it('reports a cancelled sign-in the same way on an allizom callback', () => {
    // The error path matters as much as the success path: a parser that recognised only
    // Chromium hosts would turn a Firefox cancellation into "invalid redirect", and the
    // user would be told the extension is broken when they had simply closed the window.
    expect(() =>
      parseOAuthCallback(
        firefoxRedirect({ error: 'access_denied', error_description: 'The user cancelled.' }),
      ),
    ).toThrow(OAuthError)
  })

  it('treats an arbitrary allizom host the same as the one we compute', () => {
    // The host is derived from the id, so a temporary add-on or a future id produces a
    // different one. Nothing in the parser may key on the value.
    const session = parseOAuthCallback(
      `https://0123456789abcdef0123456789abcdef01234567.extensions.allizom.org/#${new URLSearchParams(
        { access_token: MOCK_JWT, refresh_token: 'r' },
      ).toString()}`,
    )
    expect(session.user.id).toBe('user-uuid-abc')
  })
})

describe('the flow asks the browser for the URL and passes the answer through verbatim', () => {
  it('takes the redirect URL from browser.identity.getRedirectURL()', () => {
    // The one line that makes every engine work without a branch: the URL is ASKED FOR, not
    // constructed. Chromium answers `https://<id>.chromiumapp.org/`, Gecko answers the
    // allizom URL above, and nothing downstream is told which it got.
    expect(handleGoogleSource()).toMatch(/browser\.identity\.getRedirectURL\(\)/)
  })

  it('hands that exact value to the backend as `redirectTo`, untransformed', () => {
    const source = handleGoogleSource()
    // Property shorthand — the value reaches the request unchanged. A transformation here
    // (a host swap, a template, a "normalisation") is the exact shape of the bug this pins,
    // and it would be invisible on Chrome.
    expect(source).toMatch(/const redirectTo = browser\.identity\.getRedirectURL\(\)/)
    expect(source).toMatch(/'\/auth\/oauth\/google',\s*\{\s*redirectTo\s*\}/)
  })

  it('parses whatever launchWebAuthFlow returns, with no host check of its own', () => {
    const source = handleGoogleSource()
    expect(source).toMatch(/browser\.identity\.launchWebAuthFlow\(/)
    expect(source).toMatch(/parseOAuthCallback\(redirect\)/)
  })

  it('no production source in this extension names a redirect host at all', () => {
    // The strongest form of the claim, and the cheapest to check: if neither host appears
    // outside tests, there is no code path that can assume either of them. The backend's
    // allowlist — `packages/shared/src/auth.ts:26` — already admits both and is deliberately
    // untouched by this item.
    const offenders = sourceFilesUnderSrc()
      .filter((file) => /chromiumapp|allizom/.test(readFileSync(file, 'utf8')))
      .map((file) => file.slice(SRC.length + 1))
    expect(offenders, 'a redirect host is hardcoded in production source').toEqual([])
  })
})
