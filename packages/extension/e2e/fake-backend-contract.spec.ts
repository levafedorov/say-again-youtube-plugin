import http from 'node:http'
import net from 'node:net'
import { test, expect } from './fixtures'
import type { APIRequestContext } from '@playwright/test'
import {
  BACKEND_ORIGIN,
  backendLimits,
  backendState,
  jsonByteLength,
  makeCards,
  makeRealisticCard,
  makeRealisticCards,
} from './helpers'

// The fake backend's OWN contract — the one file here that tests the harness instead of
// the product (dd.md DD-11: "the fake backend may be stricter than the real one; it may
// never be looser", DW-127 and DW-114).
//
// Why a spec about a stub is worth its keep, stated as it would actually happen:
// somebody edits the extension's translate call months from now and the JSON content-type
// header stops being sent. The real backend answers 400 to every single translation. If
// the fake shrugs and answers anyway, the whole suite stays green, it ships, and the only
// symptom a user ever sees is "Translation unavailable" — for every phrase, for ever —
// which then gets investigated as a flaky test, because the tests say the client is fine.
// The preflight half is the same disease: a missing OPTIONS handler in the real backend
// once killed translation, sync AND sign-in on Firefox outright.
//
// Two deliberate choices about HOW this file tests:
//
// 1. **Raw `node:http`, not the `request` fixture, for anything that asserts headers.**
//    Playwright's APIRequestContext helpfully supplies `content-type: application/json`
//    when it sees a body, so "the client sent no content type" is a request it cannot
//    make — and that is precisely the case a careless implementation gets backwards. A
//    hand-built request sends the headers named here and nothing else.
// 2. **The status and the error CODE are asserted; the message prose is not.** The
//    human-readable wording has one home, in the real route. Copying it here would create
//    a second definition site for a user-facing string, which is the thing DD-11 tells
//    the fake not to do. The CORS list headers get the same treatment for the same
//    reason: what a browser enforces is MEMBERSHIP in a list, so the lists are parsed and
//    compared as sets, and the bytes that encode them (`a, b` versus `a,b` — Hono joins
//    without the space) are left alone. A test that pinned the encoding would be claiming
//    a guarantee nobody makes, and would go red one day while nothing was broken, which
//    is exactly the noise that teaches people to re-run a suite instead of read it.
//
// The assertions about ABSENCE are the deliberate exception to that leniency: no
// `Access-Control-Allow-Origin` for a web origin, and no `Access-Control-Allow-Credentials`
// ever. They are the security-shaped half of this contract, and a missing header is the
// one thing a set comparison cannot smuggle past you.
//
// No browser is launched by any test below — the fake backend is reachable directly, so
// the whole file runs in well under a second.

const ORIGIN = new URL(String(BACKEND_ORIGIN))

/** A Chrome extension origin, the shape the packed extension calls the backend from. */
const CHROME_ORIGIN = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop'
/** A Firefox add-on origin — a per-install uuid, which is why it has to be reflected, not listed. */
const FIREFOX_ORIGIN = 'moz-extension://11111111-2222-3333-4444-555555555555'

/** A body the real route's Zod schema accepts (shared/src/translate.ts). */
const GOOD_BODY = JSON.stringify({ text: 'hola', targetLang: 'en' })

interface RawResponse {
  status: number
  /** Only headers the server actually sent — a key absent here was NOT sent at all. */
  headers: Record<string, string>
  body: string
}

/**
 * One HTTP request with exactly the headers named and no others. Node adds `host` and
 * `content-length`; it never invents a `content-type`, which is what makes the
 * "client stopped sending the header" case expressible at all.
 */
function raw(
  method: string,
  path: string,
  opts: { headers?: Record<string, string>; body?: string } = {},
): Promise<RawResponse> {
  const url = new URL(path, ORIGIN)
  const headers: Record<string, string> = { ...(opts.headers ?? {}) }
  if (opts.body !== undefined) headers['content-length'] = String(Buffer.byteLength(opts.body))

  return new Promise<RawResponse>((resolve, reject) => {
    const req = http.request(
      { hostname: url.hostname, port: url.port, path: url.pathname + url.search, method, headers },
      (res) => {
        const seen: Record<string, string> = {}
        for (const [name, value] of Object.entries(res.headers)) {
          if (value === undefined) continue
          seen[name] = Array.isArray(value) ? value.join(', ') : value
        }
        let body = ''
        res.setEncoding('utf8')
        res.on('data', (chunk: string) => {
          body += chunk
        })
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: seen, body }))
      },
    )
    req.on('error', reject)
    if (opts.body !== undefined) req.write(opts.body)
    req.end()
  })
}

/** POST /translate with a given content type (or none at all, when `contentType` is null). */
function postTranslate(contentType: string | null, extra: Record<string, string> = {}) {
  const headers = { ...extra }
  if (contentType !== null) headers['content-type'] = contentType
  return raw('POST', '/translate', { headers, body: GOOD_BODY })
}

/**
 * The same request, written straight onto a socket, so it can carry TWO header lines
 * with the same name. Neither `fetch` nor `http.request` can express that — both fold
 * a repeated name into a single line — and it is the one request shape where plain
 * Node and the real backend disagree about what was even sent, so the gate has to be
 * checked against it directly. Returns the status line plus the parsed body.
 */
function rawSocket(requestLines: string[], body: string): Promise<{ status: number; body: string }> {
  const payload =
    [...requestLines, `content-length: ${Buffer.byteLength(body)}`, 'connection: close', '', body].join('\r\n')

  return new Promise((resolve, reject) => {
    const socket = net.connect(Number(ORIGIN.port), ORIGIN.hostname, () => socket.write(payload))
    let text = ''
    socket.setEncoding('utf8')
    socket.on('data', (chunk: string) => {
      text += chunk
    })
    socket.on('error', reject)
    socket.on('end', () => {
      const status = Number(/^HTTP\/1\.1 (\d{3})/.exec(text)?.[1] ?? 0)
      resolve({ status, body: text.split('\r\n\r\n').slice(1).join('\r\n\r\n') })
    })
  })
}

function parse(res: RawResponse): Record<string, unknown> {
  try {
    return JSON.parse(res.body) as Record<string, unknown>
  } catch {
    throw new Error(`expected a JSON body, got ${res.status} with: ${res.body.slice(0, 200)}`)
  }
}

/** Every counter the harness exposes, so a test can assert what did NOT move as well. */
async function counters(request: APIRequestContext): Promise<Record<string, number>> {
  return (await backendState(request)).counts
}

function withoutBadMediaType(counts: Record<string, number>): Record<string, number> {
  const { translateBadMediaType: _ignored, ...rest } = counts
  return rest
}

test.describe('the fake backend refuses what the real backend refuses (DD-11, DW-127)', () => {
  test('a translation sent as JSON comes back translated', async ({ request }) => {
    const before = await counters(request)
    const res = await postTranslate('application/json')

    expect(res.status).toBe(200)
    const body = parse(res)
    expect(typeof body.translation).toBe('string')
    expect(String(body.translation).length).toBeGreaterThan(0)

    // The happy path is the assertion most likely to be forgotten and most expensive to
    // lose: a strictness change that broke it would be found by some product spec and
    // blamed on the product.
    const after = await counters(request)
    expect(after.translate ?? 0).toBe((before.translate ?? 0) + 1)
    expect(after.translateBadMediaType ?? 0).toBe(before.translateBadMediaType ?? 0)
  })

  test('a translation whose JSON content type carries a charset is still translated', async ({ request }) => {
    const res = await postTranslate('application/json; charset=utf-8')
    expect(res.status).toBe(200)
    expect(typeof parse(res).translation).toBe('string')
    expect((await counters(request)).translateBadMediaType ?? 0).toBe(0)
  })

  test('a translation that shouts its content type in capitals is still translated', async () => {
    const res = await postTranslate('APPLICATION/JSON')
    expect(res.status).toBe(200)
    expect(typeof parse(res).translation).toBe('string')
  })

  test('a translation sent as plain text is refused with 400 validation_failed', async () => {
    const res = await postTranslate('text/plain')
    expect(res.status).toBe(400)
    const error = parse(res).error as { code?: unknown; message?: unknown }
    expect(error?.code).toBe('validation_failed')
    // The wording belongs to the real route and is deliberately NOT asserted — only that
    // the fake says something rather than nothing.
    expect(typeof error?.message).toBe('string')
    expect(String(error?.message).length).toBeGreaterThan(0)
  })

  test('a translation sent as a form post is refused with 400 validation_failed', async () => {
    const res = await postTranslate('application/x-www-form-urlencoded')
    expect(res.status).toBe(400)
    expect((parse(res).error as { code?: unknown })?.code).toBe('validation_failed')
  })

  test('a client that sends NO content type at all is refused, not waved through', async () => {
    // The case a careless reading gets backwards ("no header, nothing to object to").
    // It is also the exact shape of the regression this whole file exists to catch: a
    // client that stops setting the header sends no header, it does not send a wrong one.
    const res = await postTranslate(null)
    expect(res.status).toBe(400)
    expect((parse(res).error as { code?: unknown })?.code).toBe('validation_failed')
  })

  test('a content type that only looks like JSON is refused', async () => {
    // `application/json5` is a different media type that a PREFIX test — `startsWith`,
    // a substring search — would wave through, which is the mistake this case exists to
    // catch. The fake is IDENTICAL to the real backend here, not stricter: the real
    // route compares the media type by EQUALITY (`mediaType === 'application/json'`),
    // so it refuses `application/json5` too. Saying "the fake is allowed to be stricter"
    // here would advertise a safety margin that does not exist, and a margin nobody has
    // is one somebody later argues for spending.
    const res = await postTranslate('application/json5')
    expect(res.status).toBe(400)
    expect((parse(res).error as { code?: unknown })?.code).toBe('validation_failed')
  })

  test('a request that declares its content type twice cannot sneak the second one past the gate', async ({ request }) => {
    // The real backend reads two `content-type` lines as ONE value joined with a comma
    // — `application/json, text/plain` — and refuses it, because that is not the JSON
    // media type. A default Node server instead keeps the FIRST line and throws the
    // rest away, which would have this fake read a plain `application/json` and hand
    // the request to the vendor: the fake being LOOSER than the real backend, the one
    // direction it is never allowed to be.
    const before = await counters(request)
    const res = await rawSocket(
      [
        'POST /translate HTTP/1.1',
        `host: ${ORIGIN.host}`,
        'content-type: application/json',
        'content-type: text/plain',
      ],
      GOOD_BODY,
    )

    expect(res.status).toBe(400)
    expect((JSON.parse(res.body) as { error?: { code?: unknown } }).error?.code).toBe('validation_failed')
    expect((await counters(request)).translate ?? 0).toBe(before.translate ?? 0)
  })

  test('a refused translation is never counted as a call to the vendor', async ({ request }) => {
    const before = await counters(request)
    expect((await postTranslate('text/plain')).status).toBe(400)
    const after = await counters(request)

    expect(after.translate ?? 0).toBe(before.translate ?? 0)
    // Nothing else moved either — a refusal that quietly advanced some other counter
    // would make the numbers a spec reads meaningless.
    expect(withoutBadMediaType(after)).toEqual(withoutBadMediaType(before))
  })

  test('the harness can see how many requests were refused for their media type', async ({ request }) => {
    expect((await counters(request)).translateBadMediaType ?? 0).toBe(0)
    await postTranslate('text/plain')
    await postTranslate(null)
    expect((await counters(request)).translateBadMediaType).toBe(2)
  })
})

test.describe('the fake backend answers browser preflights the way the real one does (DW-114)', () => {
  /** The methods a browser must be told it may use. Compared as a SET — see the header note. */
  const ALLOWED_METHODS = ['GET', 'HEAD', 'POST', 'PATCH', 'DELETE']
  /** The request headers a browser must be told it may send. Also a set. */
  const ALLOWED_HEADERS = ['content-type', 'authorization']
  const MAX_AGE_SECONDS = 86400

  /**
   * A comma-separated header value as the list it stands for: split, trimmed, sorted, so
   * order and spacing cannot decide a verdict. Header NAMES are matched case-insensitively
   * by the CORS check, so `lowercase` normalises them; method tokens are matched
   * case-SENSITIVELY by browsers, so they are compared as sent.
   */
  function asList(value: string | undefined, { lowercase = false } = {}): string[] {
    return (value ?? '')
      .split(',')
      .map((entry) => (lowercase ? entry.trim().toLowerCase() : entry.trim()))
      .filter(Boolean)
      .sort()
  }

  /** Assert the two list headers by membership, and the max-age as a number of seconds. */
  function expectPreflightHeaders(res: RawResponse, where: string): void {
    expect(res.headers['access-control-allow-methods'], `allow-methods on ${where}`).toBeDefined()
    expect(asList(res.headers['access-control-allow-methods']), `allow-methods on ${where}`).toEqual([...ALLOWED_METHODS].sort())

    expect(res.headers['access-control-allow-headers'], `allow-headers on ${where}`).toBeDefined()
    expect(asList(res.headers['access-control-allow-headers'], { lowercase: true }), `allow-headers on ${where}`).toEqual(
      [...ALLOWED_HEADERS].sort(),
    )

    expect(res.headers['access-control-max-age'], `max-age on ${where}`).toBeDefined()
    expect(Number(res.headers['access-control-max-age']), `max-age on ${where}`).toBe(MAX_AGE_SECONDS)
  }

  test('a preflight before a translation is answered 204 with the methods, headers and max-age the real middleware sets', async () => {
    const res = await raw('OPTIONS', '/translate', {
      headers: { origin: CHROME_ORIGIN, 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type' },
    })

    expect(res.status).toBe(204)
    expectPreflightHeaders(res, 'OPTIONS /translate')
    expect(res.headers['access-control-allow-origin']).toBe(CHROME_ORIGIN)
  })

  test('a preflight for a path the fake does not serve is answered too, not 404', async () => {
    // The real middleware runs before routing, so an unknown path still preflights. A fake
    // that hangs its handler off one route would pass the test above and fail here.
    for (const path of ['/cards', '/auth/refresh', '/definitely-not-a-route/xyz']) {
      const res = await raw('OPTIONS', path, { headers: { origin: FIREFOX_ORIGIN, 'access-control-request-method': 'POST' } })
      expect(res.status, `OPTIONS ${path}`).toBe(204)
      expectPreflightHeaders(res, `OPTIONS ${path}`)
    }
  })

  test('an extension asking from Chrome or from Firefox is allowed by name', async () => {
    for (const origin of [CHROME_ORIGIN, FIREFOX_ORIGIN]) {
      const res = await raw('OPTIONS', '/translate', { headers: { origin, 'access-control-request-method': 'POST' } })
      expect(res.headers['access-control-allow-origin'], origin).toBe(origin)
    }
  })

  test('a web page gets no permission to call the backend from a browser', async () => {
    // The security-shaped half, and the easy one to implement too permissively: a
    // reflect-whatever-you-are-sent handler passes every other test in this file.
    // `moz-extension.example.com` is here because a substring check would allow it.
    // `https://www.youtube.com` is here because it is the one web origin our own code
    // genuinely runs on, so it is the plausible place for somebody to carve out an
    // exception — and it must be plain that it has NO standing. That is not the fake
    // being stricter than the real backend: the real origin check admits `moz-extension:`
    // and `chrome-extension:` schemes and nothing else, so youtube.com is an ordinary
    // web origin to it as well. The fake is identical here, not safer.
    const refused = ['https://evil.example', 'https://www.youtube.com', 'https://moz-extension.example.com', 'http://chrome-extension.evil.test']
    for (const origin of refused) {
      const res = await raw('OPTIONS', '/translate', { headers: { origin, 'access-control-request-method': 'POST' } })
      expect(res.status, origin).toBe(204)
      expect(res.headers['access-control-allow-origin'], origin).toBeUndefined()
    }

    // ...and a request that names no origin at all is not granted one either.
    const anonymous = await raw('OPTIONS', '/translate', { headers: { 'access-control-request-method': 'POST' } })
    expect(anonymous.status).toBe(204)
    expect(anonymous.headers['access-control-allow-origin']).toBeUndefined()
  })

  test('the answer to a real translation carries the same origin verdict as the preflight', async () => {
    const allowed = await postTranslate('application/json', { origin: CHROME_ORIGIN })
    expect(allowed.status).toBe(200)
    expect(allowed.headers['access-control-allow-origin']).toBe(CHROME_ORIGIN)

    // The request is still served — CORS is a gate in the browser, not a firewall — but
    // the browser is told nothing that would let a web page read the answer.
    const denied = await postTranslate('application/json', { origin: 'https://evil.example' })
    expect(denied.headers['access-control-allow-origin']).toBeUndefined()
  })

  test('the backend never invites a browser to send cookies', async () => {
    // A deliberate omission in the real middleware. A fake that quietly sets it teaches
    // the suite a contract the product does not have.
    const preflight = await raw('OPTIONS', '/translate', { headers: { origin: CHROME_ORIGIN, 'access-control-request-method': 'POST' } })
    expect(preflight.headers['access-control-allow-credentials']).toBeUndefined()

    const answer = await postTranslate('application/json', { origin: CHROME_ORIGIN })
    expect(answer.headers['access-control-allow-credentials']).toBeUndefined()
  })

  test('a preflight is not mistaken for a translation', async ({ request }) => {
    const before = await counters(request)
    await raw('OPTIONS', '/translate', { headers: { origin: CHROME_ORIGIN, 'access-control-request-method': 'POST' } })
    expect(await counters(request)).toEqual(before)
  })
})

test.describe('the fake backend caps request bodies the way the real one does (DW-147, DD-41)', () => {
  // The third strictness rule, and the one that cost a user their cards before it existed.
  // Until DD-41 this fake had NO body cap at all, while the real backend refused every
  // request over 16 KB before routing. So `merge.spec.ts` signed in with sixty cards and
  // watched them arrive, green, for months — over a request the real service answered
  // `400 validation_failed`, after which the sign-in hydrate deleted the user's local
  // cards. That is the exact disease the top of this file describes, in its most expensive
  // form: the suite was not merely failing to test the client, it was actively vouching
  // for a payload the product could not send.
  //
  // What is pinned here is the SHAPE, not any particular number: one global cap with
  // exact-path opt-outs, each opt-out carrying its own larger bound, every refusal
  // `400 validation_failed`. The numbers themselves are READ FROM THE SERVER
  // (`backendLimits`), which imports them from `shared`'s single definition site — so a
  // cap that moves moves these assertions with it, instead of leaving a constant here
  // that goes on passing for the wrong reason.

  /** A bearer, because everything under `/cards` is protected here. Sent even where the
   *  cap fires first, so a failure can never be a 401 wearing a cap's clothes. */
  const AUTH = { authorization: 'Bearer e2e-token', 'content-type': 'application/json' }

  /** A well-formed bulk body of at least `bytes` bytes: one real card whose phrase is
   *  padded out. ASCII padding, so a byte added is a byte on the wire. */
  function bulkBodyOfAtLeast(bytes: number): string {
    const card = makeRealisticCard(1, { phrase_text: '' })
    const pad = Math.max(1, bytes - jsonByteLength([card]) + 1)
    return JSON.stringify([{ ...card, phrase_text: 'x'.repeat(pad) }])
  }

  function expectValidationFailed(res: RawResponse): void {
    expect(res.status).toBe(400)
    const error = parse(res).error as { code?: unknown; message?: unknown }
    expect(error?.code).toBe('validation_failed')
    // The wording belongs to the real route, as everywhere else in this file.
    expect(String(error?.message ?? '').length).toBeGreaterThan(0)
  }

  test('an ordinary route still refuses a body over the global cap', async ({ request }) => {
    // `POST /cards` never opted out, so the global cap is the whole story for it — and it
    // is the control for the case below: without this, "bulk accepts 70 KB" could just
    // mean the fake caps nothing at all, which is precisely the state DD-41 found it in.
    const { globalMaxBodyBytes } = await backendLimits(request)
    const oneFatCard = JSON.stringify(
      makeRealisticCard(1, { phrase_text: 'x'.repeat(globalMaxBodyBytes + 1024) }),
    )
    expect(Buffer.byteLength(oneFatCard)).toBeGreaterThan(globalMaxBodyBytes)
    expectValidationFailed(await raw('POST', '/cards', { headers: AUTH, body: oneFatCard }))
  })

  test('a first sign-in payload of a hundred real cards is accepted — the bulk route opts out of that cap', async ({ request }) => {
    // ~70 KB, several times over the global cap, and the exact request DW-147 was about.
    // If this ever answers 400, the client can no longer complete a first sign-in and the
    // product loses cards; it is the happy path this whole item exists to restore.
    const limits = await backendLimits(request)
    const payload = JSON.stringify(makeRealisticCards(limits.maxBulkCards))
    expect(Buffer.byteLength(payload)).toBeGreaterThan(limits.globalMaxBodyBytes)
    expect(Buffer.byteLength(payload)).toBeLessThan(limits.bulkChunkBudgetBytes)

    const res = await raw('POST', '/cards/bulk', { headers: AUTH, body: payload })
    expect(res.status).toBe(200)

    const state = await backendState(request)
    expect(state.cardIds).toHaveLength(limits.maxBulkCards)
    expect(state.counts.cardsBulk).toBe(1)
    expect(state.counts.cardsBulkRefused).toBe(0)
  })

  test('a bulk body over the route’s own cap is refused with 400 validation_failed, and nothing is stored', async ({ request }) => {
    // The cap is raised deliberately, never removed (B6). A body past the route's own
    // bound still gets the real route's answer.
    const { maxBulkBodyBytes } = await backendLimits(request)
    expectValidationFailed(
      await raw('POST', '/cards/bulk', { headers: AUTH, body: bulkBodyOfAtLeast(maxBulkBodyBytes) }),
    )

    const state = await backendState(request)
    expect(state.cardIds).toEqual([])
    // Counted as a refusal and NOT as an upload — the same separation `translate` and
    // `translateBadMediaType` keep, so a spec asserting "the merge cost one request" can
    // never be satisfied by a request that was thrown away unread.
    expect(state.counts.cardsBulkRefused).toBe(1)
    expect(state.counts.cardsBulk).toBe(0)
  })

  test('a bulk body over the CLIENT’s own chunk budget is refused too — the one place this fake is deliberately stricter', async ({ request }) => {
    // Between the client's budget and the route's cap: the real service would accept
    // this, so the refusal cannot mask a server bug. It can only ever catch a CLIENT one
    // — a packer that stopped honouring the budget it promised to honour, which is the
    // regression that would otherwise walk straight back in the first time somebody edits
    // `chunkCardsByBytes`.
    const { bulkChunkBudgetBytes, maxBulkBodyBytes } = await backendLimits(request)
    const bytes = Math.floor((bulkChunkBudgetBytes + maxBulkBodyBytes) / 2)
    expect(bytes).toBeGreaterThan(bulkChunkBudgetBytes)
    expect(bytes).toBeLessThan(maxBulkBodyBytes)

    expectValidationFailed(await raw('POST', '/cards/bulk', { headers: AUTH, body: bulkBodyOfAtLeast(bytes) }))
    expect((await backendState(request)).cardIds).toEqual([])
  })

  test('a bulk of more cards than one request may carry is refused, however little it weighs', async ({ request }) => {
    // The COUNT cap, which the real route gets from `BulkCardsRequestSchema`'s
    // `maxLength(MAX_BULK_CARDS)`. It is a separate cap in a separate unit and neither
    // byte cap implies it: `CardSchema` limits no string's length, so no number of bytes
    // bounds a number of cards — which is the whole architectural point of DD-41. Sent
    // deliberately TINY, so the only thing that can refuse it is the count.
    const limits = await backendLimits(request)
    // `makeCards` mints the harness's SMALL card on purpose here — the payload has to be
    // comfortably inside both byte caps, so that a refusal can only be about the count.
    const tooMany = JSON.stringify(makeCards(limits.maxBulkCards + 1))
    expect(Buffer.byteLength(tooMany)).toBeLessThan(limits.bulkChunkBudgetBytes)

    expectValidationFailed(await raw('POST', '/cards/bulk', { headers: AUTH, body: tooMany }))
    expect((await backendState(request)).cardIds).toEqual([])
  })

  test('the harness’s own control plane is not capped — seeding sixty cloud cards is not a client request', async ({ request }) => {
    // `/__test/*` is the harness talking to itself, not the product's API, so the cap
    // deliberately does not apply. It has to be pinned: a well-meaning "apply the cap
    // everywhere" tidy-up would break `merge.spec.ts`'s sixty-card cloud seed, and it
    // would break it with a 400 that reads as the product refusing something.
    const { globalMaxBodyBytes } = await backendLimits(request)
    const sixty = makeRealisticCards(60)
    expect(jsonByteLength(sixty)).toBeGreaterThan(globalMaxBodyBytes)

    const res = await request.post(`${BACKEND_ORIGIN}/__test/config`, { data: { cards: sixty } })
    expect(res.status()).toBe(200)
    expect((await backendState(request)).cardIds).toHaveLength(60)
  })
})
