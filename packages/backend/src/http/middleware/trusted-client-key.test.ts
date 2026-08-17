// DW-7 / DD-40 — the throttle's client identity.
//
// Written from the batch journal's acceptance (A1, A2, A3a, A4) and from the public
// interface it publishes, WITHOUT reading the implementation (DEV_RULES §13.6).
//
// CARRIED FORWARD to the interface the journal REVISED on 2026-08-12 for A7 — the trusted
// identity is now authenticated by a shared secret, so `trusted` is one object and the
// spec this file encodes gained a row. Every assertion below still means what it meant;
// what changed is that a configured request has to arrive through the edge to be believed,
// which the harness expresses by sending the secret. The table:
//
//   trusted   | x-sa-edge-key      | the identity header | key
//   ----------|--------------------|---------------------|----------------------------
//   undefined | —                  | —                   | today's: x-forwarded-for
//             |                    |                     | first hop -> socket peer
//             |                    |                     | -> 'unknown'
//   set       | matches            | present, non-blank  | that value, trimmed.
//             |                    |                     | x-forwarded-for NOT consulted
//   set       | matches            | absent or blank     | DIRECT_CLIENT_KEY
//   set       | absent or wrong    | anything            | DIRECT_CLIENT_KEY
//
// There is no fifth branch, so there is no test here for one. The A7/A8 coverage proper is
// a separate author's; what is here is this file's own rows, corrected.
//
// NOT tested here, deliberately:
//  - A3b (a forged inbound copy of the trusted header is discarded) — a request that
//    reaches the backend carrying that header is physically indistinguishable from one
//    the Worker stamped, so backend code has nothing to discriminate on. The deletion
//    is the Worker's, and the proof is the post-deploy check in DELIVERY.md §2.1.1.
//  - A5 (the edge contract in DELIVERY.md) and A6 (a stale comment) — not behaviour.
import { describe, it, expect, vi } from 'vitest'
import { Hono } from 'hono'
import type { MiddlewareHandler } from 'hono'
import {
  getClientKey,
  createRateLimiter,
  DIRECT_CLIENT_KEY,
  EDGE_KEY_HEADER,
} from './rate-limit.js'
import type { RateLimitPolicy } from './rate-limit.js'
import { errorHandler } from '../error-handler.js'
import { createApp } from '../../app.js'
import { unauthenticated } from '../../services/errors.js'
import type { IdentityProvider } from '../../providers/identity-provider.js'
import type { TranslationService } from '../../services/translation-service.js'

// The private header our own edge mints. Its NAME is configuration, so nothing in this
// file may depend on a particular spelling — every test that uses it passes it in.
const TRUSTED = 'x-say-again-client-ip'

// The secret our edge proves itself with. Its HEADER's name is NOT configuration
// (EDGE_KEY_HEADER is imported, not invented here); only the value is.
const SECRET = 'b6f0c1a7e2d94f38a5c7e10b9d4f6a23b6f0c1a7e2d94f38a5c7e10b9d4f6a23'

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------
//
// A configured request has to come through the edge to be believed, so these helpers send
// the correct secret BY DEFAULT whenever a trusted header is configured — that is the
// normal path, and spelling it out in twenty test bodies would bury the thing each one is
// actually about. The tests that care about the secret itself override it: `edgeKey: false`
// sends none (a caller straight at the run.app URL) and a string sends a wrong one.
type EdgeKey = string | false | undefined

function edgeHeaders(
  headers: Record<string, string>,
  trustedHeader: string | undefined,
  edgeKey: EdgeKey,
): Record<string, string> {
  if (!trustedHeader) return headers
  const presented = edgeKey === undefined ? SECRET : edgeKey
  return presented === false ? headers : { ...headers, [EDGE_KEY_HEADER]: presented }
}

function trustedEdge(trustedHeader?: string) {
  return trustedHeader ? { header: trustedHeader, secret: SECRET } : undefined
}

/** Asks `getClientKey` what it would key a request on, through a real Hono Context
 *  (rather than a hand-built fake) so header lookup behaves exactly as it does in
 *  the middleware. */
async function keyFor(
  headers: Record<string, string>,
  trustedHeader?: string,
  edgeKey?: EdgeKey,
): Promise<string> {
  const app = new Hono()
  app.get('/probe', (c) => c.text(getClientKey(c, trustedEdge(trustedHeader))))
  const res = await app.request('/probe', {
    headers: edgeHeaders(headers, trustedHeader, edgeKey),
  })
  return res.text()
}

/** A minimal app carrying the REAL limiter middleware and the REAL error seam
 *  (`errorHandler`), so a refusal has to reach the wire the way it does in production
 *  rather than being asserted on an internal throw. */
function throttledApp(policy: RateLimitPolicy, trustedHeader?: string) {
  const limiter = createRateLimiter({ trusted: trustedEdge(trustedHeader) })
  const app = new Hono()
  app.onError(errorHandler)
  app.get('/probe', limiter.middleware('probe', policy), (c) => c.json({ ok: true }))
  // The app remembers which header it was configured with, so `get` can stamp the secret
  // the same way the Worker would without every call site repeating it.
  return Object.assign(app, { trustedHeader })
}

function get(
  app: Hono & { trustedHeader?: string },
  headers: Record<string, string>,
  edgeKey?: EdgeKey,
) {
  return app.request('/probe', { headers: edgeHeaders(headers, app.trustedHeader, edgeKey) })
}

// ---------------------------------------------------------------------------
// Row 1 — the variable is UNSET. This is A4: byte-for-byte today's behaviour.
// ---------------------------------------------------------------------------

describe('A4 — with no trusted-identity source configured, keying is exactly today\'s', () => {
  it('keys on the FIRST hop of x-forwarded-for', async () => {
    const key = await keyFor(
      { 'x-forwarded-for': '203.0.113.7, 70.41.3.18, 150.172.238.178' },
      undefined,
    )
    expect(key).toBe('203.0.113.7')
  })

  it('trims the first hop', async () => {
    const key = await keyFor({ 'x-forwarded-for': '  203.0.113.7 , 70.41.3.18' }, undefined)
    expect(key).toBe('203.0.113.7')
  })

  it('falls through to "unknown" when there is no x-forwarded-for and no socket peer', async () => {
    // Hono's test client has no TCP peer, so this exercises the last rung of the
    // unconfigured ladder — the one the e2e harness and `pnpm dev:backend` land on.
    const key = await keyFor({}, undefined)
    expect(key).toBe('unknown')
  })

  it('ignores a private client-ip header on the request — the switch is configuration, not sniffing', async () => {
    // A4's real content: an unconfigured deploy must not start honouring the header
    // just because somebody sends it. Otherwise the switch IS a runtime guess.
    const key = await keyFor(
      { [TRUSTED]: '198.51.100.5', 'x-forwarded-for': '203.0.113.7' },
      undefined,
    )
    expect(key).toBe('203.0.113.7')
  })

  it('leaves the DW-7 hole open on purpose — rotating x-forwarded-for still evades the limiter', async () => {
    // Not a defect: this is the "unconfigured" state A4 pins down, and it is what makes
    // the deploy order in DELIVERY.md §2.1.1 safe (backend first, variable unset).
    const app = throttledApp({ limit: 1, windowMs: 60_000 }, undefined)
    const first = await get(app, { 'x-forwarded-for': '203.0.113.1' })
    const second = await get(app, { 'x-forwarded-for': '203.0.113.2' })
    expect(first.status).toBe(200)
    expect(second.status).toBe(200)
  })
})

// ---------------------------------------------------------------------------
// Row 2 — the variable is SET and the header is present.
// ---------------------------------------------------------------------------

describe('A3a — configured: the key comes from the trusted header and nothing else', () => {
  it('uses the trusted header\'s value', async () => {
    const key = await keyFor({ [TRUSTED]: '198.51.100.5' }, TRUSTED)
    expect(key).toBe('198.51.100.5')
  })

  it('trims the trusted header\'s value', async () => {
    const key = await keyFor({ [TRUSTED]: '   198.51.100.5   ' }, TRUSTED)
    expect(key).toBe('198.51.100.5')
  })

  it('does not consult x-forwarded-for as a preference — a forged first hop does not move the key', async () => {
    const key = await keyFor(
      { [TRUSTED]: '198.51.100.5', 'x-forwarded-for': '203.0.113.7, 70.41.3.18' },
      TRUSTED,
    )
    expect(key).toBe('198.51.100.5')
    expect(key).not.toContain('203.0.113.7')
  })

  it('gives the same key whatever x-forwarded-for says, for a fixed trusted value', async () => {
    // The strongest form of "not consulted at all": vary the forgeable header across
    // its whole shape (absent, one hop, many hops, blank) and the key must not budge.
    const forgeries = [
      undefined,
      '203.0.113.7',
      '9.9.9.9, 8.8.8.8, 1.1.1.1',
      '',
      '   ',
    ]
    const keys = await Promise.all(
      forgeries.map((xff) =>
        keyFor(
          xff === undefined
            ? { [TRUSTED]: '198.51.100.5' }
            : { [TRUSTED]: '198.51.100.5', 'x-forwarded-for': xff },
          TRUSTED,
        ),
      ),
    )
    expect(new Set(keys)).toEqual(new Set(['198.51.100.5']))
  })

  it('matches the configured header NAME case-insensitively', async () => {
    // HTTP header names are case-insensitive, and the name is typed by a human into a
    // Cloud Run variable and into the Worker. A case mismatch between the two must not
    // silently collapse every caller into DIRECT_CLIENT_KEY (DD-40 names that outage).
    const key = await keyFor({ [TRUSTED]: '198.51.100.5' }, 'X-Say-Again-Client-IP')
    expect(key).toBe('198.51.100.5')
  })
})

// ---------------------------------------------------------------------------
// Row 3 — the variable is SET and the header is absent or blank.
// ---------------------------------------------------------------------------

describe('configured but the request did not come through our edge', () => {
  it('keys the request to DIRECT_CLIENT_KEY when the trusted header is absent', async () => {
    const key = await keyFor({}, TRUSTED)
    expect(key).toBe(DIRECT_CLIENT_KEY)
  })

  it('treats an empty trusted header as absent', async () => {
    const key = await keyFor({ [TRUSTED]: '' }, TRUSTED)
    expect(key).toBe(DIRECT_CLIENT_KEY)
  })

  it('treats a whitespace-only trusted header as absent — not as the key "   "', async () => {
    const key = await keyFor({ [TRUSTED]: '   ' }, TRUSTED)
    expect(key).toBe(DIRECT_CLIENT_KEY)
  })

  it('does NOT fall back to x-forwarded-for — that is the hole, one layer down', async () => {
    const key = await keyFor({ 'x-forwarded-for': '203.0.113.7, 70.41.3.18' }, TRUSTED)
    expect(key).toBe(DIRECT_CLIENT_KEY)
    expect(key).not.toContain('203.0.113.7')
  })

  it('shares ONE bucket when our edge stamps the secret but sends no identity — the named DD-40 outage', async () => {
    // RENAMED, because the old name ("puts every edge-bypassing caller in ONE bucket, so
    // the bypass is throttled rather than free") asserted something this body never
    // measured: every request here carries our edge's secret, so none of them is a bypass.
    // What it really pins down is the outage DD-40 names by hand — the Worker still
    // proving itself but no longer setting the identity header (a bad edit, a re-created
    // binding, CF-Connecting-IP absent). Every real user then shares one counter, which is
    // loud, and reversible by clearing both variables. The bypass proper is the test below.
    const app = throttledApp({ limit: 2, windowMs: 60_000 }, TRUSTED)
    const first = await get(app, { 'x-forwarded-for': '203.0.113.1' })
    const second = await get(app, { 'x-forwarded-for': '203.0.113.2' })
    const third = await get(app, { 'x-forwarded-for': '203.0.113.3' })
    expect(first.status).toBe(200)
    expect(second.status).toBe(200)
    expect(third.status).toBe(429)
  })

  it('puts every caller who cannot prove they came through our edge in ONE bucket, however they identify themselves', async () => {
    // The companion the rename owes: the bypass DD-40 is actually about. These requests go
    // straight at the run.app URL — no secret at all — and each one mints a brand-new
    // identity header, the exact move that used to buy a brand-new counter every time.
    // Without the secret they would all be believed and none would ever be refused.
    //
    // THE ROTATING x-forwarded-for IS LOAD-BEARING — do not simplify it away (review
    // finding, 2026-08-14). `app.request` builds a request with no socket, so on code
    // WITHOUT the fix the unconfigured path finds no x-forwarded-for, no connection info,
    // and collapses every request to the literal key 'unknown'. All four would then share
    // one counter and the third would answer 429 BY ACCIDENT — the expectation below would
    // hold in both worlds and the test would guard nothing. Forging a different
    // x-forwarded-for per request removes that coincidence: unfixed code reads the first
    // hop, mints four different counters, answers 200 four times, and this test goes red,
    // as it must. Fixed code presents no secret, so neither header is read at all and all
    // four land in the one `direct` bucket. (Same trap the author found and fixed in
    // edge-authenticated-identity.test.ts, commit 6fee43d; it survived in this file.)
    const app = throttledApp({ limit: 2, windowMs: 60_000 }, TRUSTED)
    const statuses: number[] = []
    for (let i = 0; i < 4; i++) {
      const res = await get(
        app,
        { [TRUSTED]: `198.51.100.${i}`, 'x-forwarded-for': `203.0.113.${i}` },
        false,
      )
      statuses.push(res.status)
    }
    expect(statuses).toEqual([200, 200, 429, 429])
  })
})

// ---------------------------------------------------------------------------
// A1 — through the real middleware: a forged X-Forwarded-For buys nothing.
// ---------------------------------------------------------------------------

describe('A1 — a forged X-Forwarded-For no longer mints a fresh client', () => {
  it('two requests with one trusted identity but different forged X-Forwarded-For share a counter', async () => {
    const app = throttledApp({ limit: 1, windowMs: 60_000 }, TRUSTED)
    const first = await get(app, { [TRUSTED]: '198.51.100.5', 'x-forwarded-for': '203.0.113.1' })
    const second = await get(app, { [TRUSTED]: '198.51.100.5', 'x-forwarded-for': '203.0.113.2' })
    expect(first.status).toBe(200)
    expect(second.status).toBe(429)
  })

  it('answers the request past the limit with the project\'s standard rate_limited envelope', async () => {
    const app = throttledApp({ limit: 1, windowMs: 60_000 }, TRUSTED)
    await get(app, { [TRUSTED]: '198.51.100.5' })
    const refused = await get(app, { [TRUSTED]: '198.51.100.5', 'x-forwarded-for': '9.9.9.9' })
    expect(refused.status).toBe(429)
    const body = await refused.json()
    expect(body.error.code).toBe('rate_limited')
    expect(typeof body.error.message).toBe('string')
    expect(body.error.message.length).toBeGreaterThan(0)
  })

  it('keeps refusing however many times the attacker rotates the forged header', async () => {
    // The DW-7 attack verbatim: one string per request. Under the fix every one of them
    // lands in the same counter, so the refusals do not stop.
    const app = throttledApp({ limit: 3, windowMs: 60_000 }, TRUSTED)
    const statuses: number[] = []
    for (let i = 0; i < 8; i++) {
      const res = await get(app, {
        [TRUSTED]: '198.51.100.5',
        'x-forwarded-for': `203.0.113.${i}`,
      })
      statuses.push(res.status)
    }
    expect(statuses).toEqual([200, 200, 200, 429, 429, 429, 429, 429])
  })

  it('reaches 429 on the real POST /auth/password-reset policy (5 per hour) through the whole app', async () => {
    // End to end through `createApp`: the same route DELIVERY.md §2.1.1's post-deploy
    // check uses, so the unit proof and the manual proof are about the same policy.
    const requestPasswordReset = vi.fn(async () => {})
    const app = buildFullApp(makeIdentityProvider({ requestPasswordReset }), TRUSTED)
    const statuses: number[] = []
    for (let i = 0; i < 6; i++) {
      const res = await app.request('/auth/password-reset', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          // The pair our Worker stamps: the secret that makes the request ours, and the
          // identity it minted from CF-Connecting-IP.
          [EDGE_KEY_HEADER]: SECRET,
          [TRUSTED]: '198.51.100.5',
          // A different forgery every single time — the whole point.
          'x-forwarded-for': `203.0.113.${i}`,
        },
        body: JSON.stringify({ email: 'user@example.com' }),
      })
      statuses.push(res.status)
      if (res.status === 429) {
        expect(await res.json()).toEqual({
          error: { code: 'rate_limited', message: expect.any(String) },
        })
      }
    }
    expect(statuses).toEqual([200, 200, 200, 200, 200, 429])
    // The refused one never reached the provider — the throttle is in front of the send.
    expect(requestPasswordReset).toHaveBeenCalledTimes(5)
  })
})

// ---------------------------------------------------------------------------
// A2 — the fix must not collapse all callers into one key.
// ---------------------------------------------------------------------------
//
// Per the journal's note: A2 is a statement about the CONFIGURED, normal path. Requests
// arriving WITHOUT the trusted header share DIRECT_CLIENT_KEY by design (DD-40), which
// is asserted above and is not what A2 is about.

describe('A2 — genuinely different clients never share a counter', () => {
  it('gives two different trusted-header values two different keys', async () => {
    const a = await keyFor({ [TRUSTED]: '198.51.100.5' }, TRUSTED)
    const b = await keyFor({ [TRUSTED]: '198.51.100.6' }, TRUSTED)
    expect(a).not.toBe(b)
  })

  it('does not put a real, edge-stamped caller in the DIRECT_CLIENT_KEY bucket', async () => {
    // The named DD-40 outage: if real traffic ever landed in the shared bucket, the whole
    // user base would share one counter. This is the test that fails if it does.
    const key = await keyFor({ [TRUSTED]: '198.51.100.5' }, TRUSTED)
    expect(key).not.toBe(DIRECT_CLIENT_KEY)
  })

  it('spends one client\'s budget without touching another\'s', async () => {
    const app = throttledApp({ limit: 1, windowMs: 60_000 }, TRUSTED)
    const alice1 = await get(app, { [TRUSTED]: '198.51.100.5' })
    const alice2 = await get(app, { [TRUSTED]: '198.51.100.5' })
    const bob1 = await get(app, { [TRUSTED]: '198.51.100.6' })
    expect(alice1.status).toBe(200)
    expect(alice2.status).toBe(429) // Alice is over her limit …
    expect(bob1.status).toBe(200) //   … and Bob is untouched by it.
  })

  it('keeps ten distinct clients on ten distinct counters', async () => {
    // A limiter that collapsed callers would refuse somebody inside this loop.
    const app = throttledApp({ limit: 1, windowMs: 60_000 }, TRUSTED)
    const statuses: number[] = []
    for (let i = 0; i < 10; i++) {
      const res = await get(app, { [TRUSTED]: `198.51.100.${i}` })
      statuses.push(res.status)
    }
    expect(statuses).toEqual(Array(10).fill(200))
  })

  it('does not let a caller move off a spent counter by forging X-Forwarded-For', async () => {
    // The other half of A2: separation must come from the trusted value ONLY, never from
    // anything the caller writes. Same trusted value + new forgery must still be refused,
    // and a genuinely different trusted value must still get through.
    const app = throttledApp({ limit: 1, windowMs: 60_000 }, TRUSTED)
    await get(app, { [TRUSTED]: '198.51.100.5', 'x-forwarded-for': '203.0.113.1' })
    const retry = await get(app, { [TRUSTED]: '198.51.100.5', 'x-forwarded-for': '203.0.113.2' })
    const other = await get(app, { [TRUSTED]: '198.51.100.6', 'x-forwarded-for': '203.0.113.1' })
    expect(retry.status).toBe(429)
    expect(other.status).toBe(200)
  })
})

// ---------------------------------------------------------------------------
// Full-app harness (only the collaborators `/auth/password-reset` actually touches
// are real; the rest are the stubs the existing route tests use).
// ---------------------------------------------------------------------------

function makeIdentityProvider(overrides: Partial<IdentityProvider> = {}): IdentityProvider {
  return {
    signUp: vi.fn(async () => {}),
    confirmEmail: vi.fn(),
    signIn: vi.fn(),
    refreshSession: vi.fn(),
    signOut: vi.fn(async () => {}),
    getGoogleAuthorizeUrl: vi.fn(),
    requestPasswordReset: vi.fn(async () => {}),
    updatePassword: vi.fn(async () => {}),
    ...overrides,
  }
}

const stubRequireAuth: MiddlewareHandler = async () => {
  throw unauthenticated()
}

function buildFullApp(identityProvider: IdentityProvider, trustedHeader?: string) {
  return createApp({
    translationService: { translate: vi.fn() } as unknown as TranslationService,
    identityProvider,
    cardsService: {
      list: vi.fn(async () => []),
      create: vi.fn(async () => {}),
      bulkCreate: vi.fn(async () => {}),
      delete: vi.fn(async () => {}),
      review: vi.fn(async () => {}),
    },
    profilesService: {
      mergeSettings: vi.fn(async () => {}),
      getProfile: vi.fn(async () => ({
        native_language: null,
        hover_to_pause: false,
        subscription_status: 'free',
        card_limit: 100,
      })),
      updateProfile: vi.fn(async () => {}),
    },
    billingService: {
      createPortalSession: vi.fn(async () => ({ url: 'https://billing.stripe.com/test' })),
    },
    stripeWebhookVerifier: { constructEvent: vi.fn() },
    subscriptionService: { handleEvent: vi.fn(async () => {}) },
    requireAuth: stubRequireAuth,
    rateLimit: createRateLimiter({ trusted: trustedEdge(trustedHeader) }),
  })
}
