// ---------------------------------------------------------------------------
// A7 — the trusted client identity is AUTHENTICATED, not merely conventional.
//
// Written from the batch journal's acceptance (item 1, A7) and the revised
// "Public interface" block, and from DD-40 as amended 2026-08-12. The
// implementation of A7 lives on another branch and was deliberately NOT read
// (DEV_RULES §13.6) — every assertion below comes from the four-row branch table
// for `getClientKey`, not from what any code does.
//
// The defect this file exists to reproduce: the Cloud Run `run.app` URL is
// publicly reachable and has no Worker in front of it, so before A7 a caller who
// pointed at that hostname and minted a fresh `x-sa-client-ip` per request got a
// fresh counter per request — the six-digit-code brute force DW-7 exists to stop,
// unchanged, one hostname to the left. A7 closes it by believing the identity
// header ONLY when a shared secret set by our edge matches.
//
// The branch table (journal, "Public interface", item 1), exhaustive:
//
//   trusted      | x-sa-edge-key      | identity header        | key
//   -------------|--------------------|------------------------|------------------
//   undefined    | —                  | —                      | today's keying
//   set          | matches secret     | present, non-blank     | that value, trimmed
//   set          | matches secret     | absent or blank        | DIRECT_CLIENT_KEY
//   set          | absent or wrong    | anything, incl. minted | DIRECT_CLIENT_KEY
//
// NOT COVERED HERE, on purpose:
//   * A1–A4 (forged x-forwarded-for, two real clients, the unconfigured path).
//     Those are the track's own 30 tests; duplicating them here would leave two
//     places to go stale.
//   * A3b — that a forged copy of the identity header does not survive the edge.
//     A request reaching the backend with that header is physically
//     indistinguishable from one the Worker stamped, so there is nothing here to
//     discriminate on. It is proved by the post-deploy check in DELIVERY.md §2.1.1
//     (six forged CF-Connecting-IP values, the sixth must answer 429).
// ---------------------------------------------------------------------------
import { describe, it, expect } from 'vitest'
import { Hono } from 'hono'
import type { Context } from 'hono'
import * as rateLimitModule from './rate-limit.js'
import { errorHandler } from '../error-handler.js'

// --- the specified shapes ---------------------------------------------------
// The two signatures below are the ones the journal's "Public interface" block
// specifies. They are declared here rather than imported so this file states the
// contract it tests instead of inheriting whatever the module currently exports —
// and so a missing export fails an ASSERTION with a readable value rather than
// killing the whole file at import time.
type TrustedPair = { header: string; secret: string }
type GetClientKey = (c: Context, trusted?: TrustedPair) => string
type CreateRateLimiter = (deps?: {
  now?: () => number
  trusted?: TrustedPair
}) => rateLimitModule.RateLimiter

const getClientKey = rateLimitModule.getClientKey as unknown as GetClientKey
const createRateLimiter = rateLimitModule.createRateLimiter as unknown as CreateRateLimiter
const moduleConstants = rateLimitModule as unknown as {
  DIRECT_CLIENT_KEY?: unknown
  EDGE_KEY_HEADER?: unknown
}

// The wire contract, pinned as literals: these two strings are shared with the
// Cloudflare Worker (whose source lives in DELIVERY.md §2.1.1), so a test that
// only compared against the module's own export would agree with any value —
// including an accidentally changed one, and including `undefined`.
const EDGE_KEY_HEADER = 'x-sa-edge-key'
const DIRECT_CLIENT_KEY = 'direct'

const IDENTITY_HEADER = 'x-sa-client-ip'
const EDGE_SECRET = 'sekret-value-abc'
const TRUSTED: TrustedPair = { header: IDENTITY_HEADER, secret: EDGE_SECRET }

// --- harness ---------------------------------------------------------------

/** Asks `getClientKey` for the key of one real request, through a real Hono
 *  Context — no hand-built context object, so what is measured is what the
 *  middleware sees. */
async function keyOf(
  headers: Record<string, string>,
  trusted?: TrustedPair,
): Promise<string | undefined> {
  const app = new Hono()
  let seen: string | undefined
  app.get('/probe', (c) => {
    seen = getClientKey(c, trusted)
    return c.json({ ok: true })
  })
  const res = await app.request('http://localhost/probe', { headers })
  expect(res.status).toBe(200)
  return seen
}

/** One throttled route behind the real limiter and the real onError seam, so the
 *  attack below is measured as the user-visible 429 rather than as a string. */
function buildThrottledApp(limit: number, trusted?: TrustedPair) {
  let clock = 1000
  const app = new Hono()
  app.onError(errorHandler)
  const limiter = createRateLimiter({ now: () => clock, trusted })
  app.post('/otp', limiter.middleware('otp', { limit, windowMs: 15 * 60_000 }), (c) =>
    c.json({ ok: true }),
  )
  return app
}

function post(app: Hono, headers: Record<string, string>) {
  return app.request('http://localhost/otp', { method: 'POST', headers })
}

// ---------------------------------------------------------------------------
// The two names the edge and the backend must agree on
// ---------------------------------------------------------------------------

describe('A7 — the constants the edge and the backend share', () => {
  it('names the edge key header exactly as the Worker sets it', () => {
    expect(moduleConstants.EDGE_KEY_HEADER).toBe(EDGE_KEY_HEADER)
  })

  it('names the one bucket every request that missed our edge shares', () => {
    expect(moduleConstants.DIRECT_CLIENT_KEY).toBe(DIRECT_CLIENT_KEY)
  })
})

// ---------------------------------------------------------------------------
// The configured, authenticated path
// ---------------------------------------------------------------------------

describe('A7 — a request our edge vouched for is keyed by the identity our edge minted', () => {
  it('keys by the identity header when the edge secret matches', async () => {
    const key = await keyOf(
      {
        [EDGE_KEY_HEADER]: EDGE_SECRET,
        [IDENTITY_HEADER]: '203.0.113.7',
        // The same forgery the attacker sends; it must not move the key by one
        // character (the key is the identity, and x-forwarded-for is not read).
        'x-forwarded-for': '198.51.100.4',
      },
      TRUSTED,
    )
    expect(key).toBe('203.0.113.7')
  })

  it('trims the identity our edge stamped', async () => {
    const key = await keyOf(
      { [EDGE_KEY_HEADER]: EDGE_SECRET, [IDENTITY_HEADER]: '  203.0.113.7  ' },
      TRUSTED,
    )
    expect(key).toBe('203.0.113.7')
  })

  it('falls to the shared bucket when our edge vouched but stamped no identity', async () => {
    expect(await keyOf({ [EDGE_KEY_HEADER]: EDGE_SECRET }, TRUSTED)).toBe(DIRECT_CLIENT_KEY)
    expect(await keyOf({ [EDGE_KEY_HEADER]: EDGE_SECRET, [IDENTITY_HEADER]: '   ' }, TRUSTED)).toBe(
      DIRECT_CLIENT_KEY,
    )
  })
})

// ---------------------------------------------------------------------------
// The bypass: no secret, or the wrong one
// ---------------------------------------------------------------------------

describe('A7 — a caller who cannot produce the secret cannot choose their key', () => {
  it('ignores a self-minted identity when no edge secret is presented at all', async () => {
    const key = await keyOf({ [IDENTITY_HEADER]: '203.0.113.7' }, TRUSTED)
    expect(key).toBe(DIRECT_CLIENT_KEY)
  })

  it('treats a wrong secret exactly as it treats no secret', async () => {
    const withWrongSecret = await keyOf(
      { [EDGE_KEY_HEADER]: 'not-the-secret', [IDENTITY_HEADER]: '203.0.113.7' },
      TRUSTED,
    )
    const withNoSecret = await keyOf({ [IDENTITY_HEADER]: '203.0.113.7' }, TRUSTED)
    expect(withWrongSecret).toBe(DIRECT_CLIENT_KEY)
    expect(withWrongSecret).toBe(withNoSecret)
  })

  it('treats a blank edge key header as no secret at all', async () => {
    expect(
      await keyOf({ [EDGE_KEY_HEADER]: '   ', [IDENTITY_HEADER]: '203.0.113.7' }, TRUSTED),
    ).toBe(DIRECT_CLIENT_KEY)
  })

  it('does not consult the identity header — or x-forwarded-for — until the secret has matched', async () => {
    const key = await keyOf(
      {
        [EDGE_KEY_HEADER]: 'not-the-secret',
        [IDENTITY_HEADER]: '203.0.113.7',
        'x-forwarded-for': '198.51.100.4',
      },
      TRUSTED,
    )
    // All three assertions are the same branch stated three ways: with the secret
    // rejected the request is "not from our edge", and neither header the caller
    // wrote may influence the key.
    expect(key).not.toBe('203.0.113.7')
    expect(key).not.toBe('198.51.100.4')
    expect(key).toBe(DIRECT_CLIENT_KEY)
  })
})

// ---------------------------------------------------------------------------
// The secret is compared as a whole
// ---------------------------------------------------------------------------

describe('A7 — the secret is matched as a whole value', () => {
  it('rejects a prefix of the real secret', async () => {
    expect(
      await keyOf(
        { [EDGE_KEY_HEADER]: EDGE_SECRET.slice(0, 6), [IDENTITY_HEADER]: '203.0.113.7' },
        TRUSTED,
      ),
    ).toBe(DIRECT_CLIENT_KEY)
  })

  it('rejects a value that is longer than the real secret but starts with it', async () => {
    expect(
      await keyOf(
        { [EDGE_KEY_HEADER]: `${EDGE_SECRET}-and-more`, [IDENTITY_HEADER]: '203.0.113.7' },
        TRUSTED,
      ),
    ).toBe(DIRECT_CLIENT_KEY)
  })

  it('rejects a value of exactly the right length that differs in one character', async () => {
    const sameLength = `x${EDGE_SECRET.slice(1)}`
    expect(sameLength).toHaveLength(EDGE_SECRET.length)
    expect(
      await keyOf({ [EDGE_KEY_HEADER]: sameLength, [IDENTITY_HEADER]: '203.0.113.7' }, TRUSTED),
    ).toBe(DIRECT_CLIENT_KEY)
  })

  // Beyond the letter of A7's wording, and kept because the failure it guards is
  // silent: a comparison that folded case would accept a secret the operator
  // never set, and nothing would look wrong.
  it('rejects the real secret in a different case', async () => {
    expect(
      await keyOf(
        { [EDGE_KEY_HEADER]: EDGE_SECRET.toUpperCase(), [IDENTITY_HEADER]: '203.0.113.7' },
        TRUSTED,
      ),
    ).toBe(DIRECT_CLIENT_KEY)
  })
})

// ---------------------------------------------------------------------------
// The DW-7 attack, through the real middleware and the real error seam
// ---------------------------------------------------------------------------

describe('A7 — the run.app bypass is throttled as ONE caller', () => {
  it('throttles a run of requests that each mint a different identity, with no secret', async () => {
    // Exactly the attack: six attempts at a six-digit code, each one wearing a
    // different client IP, all arriving without the edge secret. A limit of 3
    // stands in for the real 10/15 min OTP policy.
    //
    // Each attempt rotates BOTH headers a caller off our edge can write — the
    // self-minted identity and x-forwarded-for. That is what the attacker
    // actually sends, and it is load-bearing here: without the forged
    // x-forwarded-for this test passes against the very code it is meant to
    // reproduce, because `app.request` has no socket peer and every attempt
    // collapses into the single 'unknown' key by accident rather than by design.
    const app = buildThrottledApp(3, TRUSTED)
    const attempt = (n: number) =>
      post(app, { [IDENTITY_HEADER]: `203.0.113.${n}`, 'x-forwarded-for': `198.51.100.${n}` })

    expect((await attempt(1)).status).toBe(200)
    expect((await attempt(2)).status).toBe(200)
    expect((await attempt(3)).status).toBe(200)

    const blocked = await attempt(4)
    expect(blocked.status).toBe(429)
    expect((await blocked.json()).error.code).toBe('rate_limited')

    expect((await attempt(5)).status).toBe(429)
    expect((await attempt(6)).status).toBe(429)
  })

  it('throttles the same run when the attacker also tries a wrong secret each time', async () => {
    const app = buildThrottledApp(3, TRUSTED)
    const attempt = (n: number, secret?: string) =>
      post(app, {
        [IDENTITY_HEADER]: `203.0.113.${n}`,
        'x-forwarded-for': `198.51.100.${n}`,
        ...(secret === undefined ? {} : { [EDGE_KEY_HEADER]: secret }),
      })

    expect((await attempt(1)).status).toBe(200)
    expect((await attempt(2, 'guess-1')).status).toBe(200)
    expect((await attempt(3, EDGE_SECRET.slice(0, 8))).status).toBe(200)
    // A wrong secret buys no fresh counter: it is the same one bucket.
    const blocked = await attempt(4, 'guess-2')
    expect(blocked.status).toBe(429)
    expect((await blocked.json()).error.code).toBe('rate_limited')
  })

  it('still gives six genuinely different clients behind our edge six counters', async () => {
    // The control for the two tests above: they must fail because the bypass is
    // collapsed into one bucket, not because everything is throttled.
    const app = buildThrottledApp(3, TRUSTED)
    for (let n = 1; n <= 6; n++) {
      const res = await post(app, {
        [EDGE_KEY_HEADER]: EDGE_SECRET,
        [IDENTITY_HEADER]: `203.0.113.${n}`,
      })
      expect(res.status).toBe(200)
    }
  })
})
