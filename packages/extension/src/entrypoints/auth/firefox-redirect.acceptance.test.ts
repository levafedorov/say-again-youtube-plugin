// A Google sign-in on Firefox carries the FIREFOX redirect URL (§13.6, NFR18, DD-33).
//
// The user's journey, and where it can go wrong: a person on Firefox opens SayAgain's
// sign-in page and clicks "Continue with Google". The browser mints a redirect URL for our
// add-on, Google authenticates them, and the answer comes back to that URL. If anything in
// our code assumes the Chrome form of that URL — `*.chromiumapp.org` — the person gets as
// far as Google's account chooser, picks their account, and then lands on a blank tab that
// never closes. No error message, because nothing of ours is running on that page.
//
// Nothing in the extension should need to know which browser it is on: it asks the browser
// for the URL and passes the answer through untouched. These tests pin that, plus the two
// facts DD-33 rests on — that the Firefox URL is derived from the add-on id and therefore
// computable offline, and that our own allowlist already admits it.
import { describe, it, expect } from 'vitest'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { OAuthRequestSchema } from '@say-again/shared'
import { parseOAuthCallback, OAuthError } from './oauth-flow'

/** The add-on id Lev took (Q2). It is public, it appears in AMO, and it pins the URL below. */
const FIREFOX_ADDON_ID = 'sayagain@say-again.app'

/**
 * Gecko's rule, from `toolkit/components/extensions/child/ext-identity.js`: lowercase-hex
 * SHA-1 of the UTF-8 add-on id, as a subdomain of `extensions.allizom.org`.
 */
const firefoxRedirectUrl = (addonId: string) =>
  `https://${createHash('sha1').update(addonId, 'utf8').digest('hex')}.extensions.allizom.org/`

const CHROME_REDIRECT_URL = 'https://abcdefghijklmnopabcdefghijklmnop.chromiumapp.org/'

/** A JWT whose payload carries the two claims the parser requires. Signature unused. */
function accessToken(claims: Record<string, unknown>) {
  const b64 = (o: unknown) =>
    Buffer.from(JSON.stringify(o)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  return `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(claims)}.signature`
}

const callbackOn = (origin: string) =>
  `${origin}#access_token=${accessToken({ sub: 'user-123', email: 'lev@example.com' })}` +
  `&refresh_token=refresh-abc&expires_in=3600&token_type=bearer`

// --- the URL itself --------------------------------------------------------------------

describe('the Firefox redirect URL is derived from the add-on id, not minted per install', () => {
  it('is the exact permanent URL recorded in DD-33 and queued for the Supabase allowlist', () => {
    // The survey that opened this batch claimed Firefox produces a per-installation UUID
    // that cannot be pre-registered. If that were true, Google sign-in on Firefox would be
    // unshippable. It is false, and this recomputes the answer from the id rather than
    // trusting the number written in the document.
    expect(firefoxRedirectUrl(FIREFOX_ADDON_ID)).toBe(
      'https://f8b3bc69daf74e11dce2875a338143871fb212a1.extensions.allizom.org/',
    )
  })

  it('changes if the add-on id changes — which is why the id is not a cosmetic string', () => {
    expect(firefoxRedirectUrl('say-again@example.com')).not.toBe(firefoxRedirectUrl(FIREFOX_ADDON_ID))
  })
})

// --- our own allowlist already admits it ------------------------------------------------

describe('the backend allowlist admits the Firefox URL as well as the Chrome one', () => {
  it('accepts the computed Firefox redirect URL', () => {
    // If this ever fails, sign-in on Firefox dies at OUR door with a validation error,
    // before Supabase or Google are involved at all.
    const result = OAuthRequestSchema.safeParse({ redirectTo: firefoxRedirectUrl(FIREFOX_ADDON_ID) })

    expect(result.success, JSON.stringify(result.error?.issues ?? [])).toBe(true)
  })

  it('still accepts the Chrome redirect URL — Firefox support costs Chrome nothing', () => {
    expect(OAuthRequestSchema.safeParse({ redirectTo: CHROME_REDIRECT_URL }).success).toBe(true)
  })

  const REJECTED = [
    ['an ordinary web page', 'https://example.com/'],
    ['a lookalike domain', 'https://f8b3bc69.extensions.allizom.org.evil.com/'],
    ['plain http', 'http://f8b3bc69daf74e11dce2875a338143871fb212a1.extensions.allizom.org/'],
    ['the bare allizom apex with no add-on subdomain', 'https://extensions.allizom.org/'],
    ['not a URL at all', 'f8b3bc69.extensions.allizom.org'],
  ] as const

  for (const [what, url] of REJECTED) {
    it(`still rejects ${what}`, () => {
      expect(OAuthRequestSchema.safeParse({ redirectTo: url }).success).toBe(false)
    })
  }
})

// --- the callback parses the same on both engines ---------------------------------------

describe('the callback that comes back is parsed identically on either engine', () => {
  it('reads the session out of a Firefox allizom callback', () => {
    const session = parseOAuthCallback(callbackOn(firefoxRedirectUrl(FIREFOX_ADDON_ID)))

    expect(session.user.email).toBe('lev@example.com')
    expect(session.user.id).toBe('user-123')
    expect(session.accessToken).toBeTruthy()
    expect(session.refreshToken).toBe('refresh-abc')
  })

  it('produces the same session from the Chrome callback — the origin is not part of the answer', () => {
    const firefox = parseOAuthCallback(callbackOn(firefoxRedirectUrl(FIREFOX_ADDON_ID)))
    const chrome = parseOAuthCallback(callbackOn(CHROME_REDIRECT_URL))

    expect(firefox.user).toEqual(chrome.user)
    expect(firefox.accessToken).toEqual(chrome.accessToken)
  })

  it('reports the provider\'s own refusal on a Firefox callback, not a parse failure', () => {
    // The person clicks "Cancel" on Google's screen. They must see why, not a generic error.
    const declined = `${firefoxRedirectUrl(FIREFOX_ADDON_ID)}#error=access_denied&error_description=The+user+declined`

    expect(() => parseOAuthCallback(declined)).toThrow(OAuthError)
    try {
      parseOAuthCallback(declined)
    } catch (e) {
      expect((e as OAuthError).code).toBe('access_denied')
    }
  })

  it('reports missing tokens on a Firefox callback rather than returning half a session', () => {
    expect(() => parseOAuthCallback(`${firefoxRedirectUrl(FIREFOX_ADDON_ID)}#token_type=bearer`)).toThrow(
      /did not contain session tokens/,
    )
  })
})

// --- nothing in the extension knows which browser it is on -------------------------------

describe('no code path assumes the Chrome redirect form', () => {
  const sourceFiles = (dir: string, out: string[] = []): string[] => {
    const { readdirSync, statSync } = require('node:fs') as typeof import('node:fs')
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry)
      if (statSync(full).isDirectory()) sourceFiles(full, out)
      else if (!/\.test\.ts$/.test(entry) && /\.(ts|vue|mts)$/.test(entry)) out.push(full)
    }
    return out
  }

  it('no production source file mentions chromiumapp.org', () => {
    const offenders = sourceFiles(join(process.cwd(), 'src'))
      .filter((f) => /chromiumapp/i.test(readFileSync(f, 'utf8')))
      .map((f) => f.replace(process.cwd(), ''))

    expect(offenders, 'a hardcoded Chrome redirect host would strand every Firefox sign-in').toEqual([])
  })

  it('the sign-in flow hands the browser\'s own answer straight to the backend, unmodified', () => {
    // The one line the whole criterion rests on. If a future change starts rewriting,
    // trimming or reconstructing this value, Firefox breaks and Chrome does not — the
    // hardest kind of failure to find.
    const app = readFileSync(join(process.cwd(), 'src/entrypoints/auth/App.vue'), 'utf8')

    expect(app).toMatch(/const\s+redirectTo\s*=\s*browser\.identity\.getRedirectURL\(\)/)
    expect(app).toMatch(/\/auth\/oauth\/google['"]\s*,\s*\{\s*redirectTo\s*\}/)
  })
})
