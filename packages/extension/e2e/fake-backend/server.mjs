// Fake backend for e2e — a tiny, dependency-free stand-in for the real Hono API.
// Playwright starts/stops it via `webServer`, so the whole suite runs from one
// command with nothing to launch by hand. It listens on a DEDICATED e2e port
// (localhost:3100 by default, matching the e2e build's host_permissions +
// WXT_BACKEND_URL) so it never collides with a real dev backend on :3000 — the
// two stacks are fully isolated and can run at the same time. Never touches
// Supabase/Google/Stripe.
//
// Tests script it per-case via the control API and read counters back:
//   POST /__test/reset   → restore defaults (auto-called before each test)
//   POST /__test/config  → shallow-merge into state (e.g. { translate: { mode: 'unavailable' } })
//   GET  /__test/state   → { counts, received } for assertions (e.g. exactly one refresh)
//   GET  /__test/health  → readiness probe for Playwright
//
// Error envelope everywhere: { error: { code, message } }.
//
// THE ONE RULE THIS FILE OWES THE SUITE (DD-11): it may be STRICTER than the real
// backend; it may never be LOOSER. A fake that refuses something the real backend
// accepts fails loudly the same afternoon somebody writes it. A fake that ACCEPTS
// something the real backend refuses is invisible — the client can lose a required
// header and every spec stays green over a regression that reaches every user. So
// for each request shape the client controls and the real backend rejects, this
// file rejects it too, FROM THE SAME PLACE IN THE REQUEST'S LIFE: a global preamble
// mirrors global middleware, a route check mirrors a route check. What is copied is
// the STATUS and the ERROR CODE — the only two things a client branches on. The
// human-readable message is NOT copied: it stays a single fact with a single home in
// the real route, and the wording below is deliberately the fake's own.
//
// None of these refusals is switchable through /__test/config. A switch is exactly
// how the fake would quietly become looser than the real thing again.
import { createServer } from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
// The bulk-upload size contract, from the ONE place it is defined (DD-41). Imported
// rather than copied for exactly the reason the rule above gives: a hand-copied number
// is how this fake would drift LOOSER than the real service with nothing to notice it.
// (Needs `pnpm --filter @say-again/shared build` — this file is plain Node and resolves
// the package's compiled dist/, like the backend does.)
import { BULK_CHUNK_BUDGET_BYTES, MAX_BULK_BODY_BYTES, MAX_BULK_CARDS } from '@say-again/shared'

const PORT = Number(process.env.FAKE_BACKEND_PORT ?? 3100)
const nowSec = () => Math.floor(Date.now() / 1000)
const HERE = path.dirname(fileURLToPath(import.meta.url))

const USER = { id: 'user-1', email: 'test@example.com' }
function session(accessToken) {
  return {
    accessToken,
    refreshToken: `refresh-${accessToken}`,
    expiresAt: nowSec() + 3600,
    user: USER,
  }
}

function defaultState() {
  return {
    // POST /translate: 'ok' → { translation }; 'unavailable' → 503; 'delay' → wait then ok;
    // 'malformed' → 200 with NO `translation` field. The last one is the backend keeping
    // its promise to answer and breaking the contract in the body — the condition behind
    // `error_occurred` / `backend_contract_mismatch` (DD-32, SRS §4.19).
    translate: { mode: 'ok', delayMs: 0 },
    // The profile GET /profile returns (PATCH merges into it → down-sync tests).
    profile: { native_language: null, hover_to_pause: false, subscription_status: 'free', card_limit: 100 },
    profileGet: { mode: 'ok' }, // 'ok' | 'unavailable' (503)
    // GET /cards returns this array; POST/DELETE/bulk mutate it.
    cards: [],
    // GET /cards timing. 'ok' → answer at once. 'hold' → the request ARRIVES (it is counted
    // and time-stamped) and then the response is PARKED: the extension's fetch stays open
    // and nothing comes back until a test calls POST /__test/release-cards.
    //
    // Default 'ok', so nothing any existing spec does changes. It exists for the one thing
    // no other mode can stage: putting a real user action INSIDE a sync pass's network
    // round trip, which is the entire subject of DW-51 / AC-C.4 (see hydration-chase.spec.ts).
    // A `delayMs` would not do — the test has to save the card while the fetch is provably
    // still in flight, not hope it lands inside a guessed window.
    cardsGet: { mode: 'ok' },
    cardsPost: { mode: 'ok' }, // 'ok' | 'limit' (403 limit_reached) | 'unavailable' (503)
    // POST /cards/bulk — the first-sign-in merge upload (DW-147, DD-41). This is the ONE
    // request in the product whose failure must NOT be followed by a hydrate: hydration
    // treats the cloud as authoritative (DD-26), so running it after a failed upload
    // deletes every local card that never made it up. These modes exist so a spec can
    // make the upload fail on purpose and then look at what is still on the device.
    //   'ok'          → store it, applying the keep-newest backstop further down
    //   'unavailable' → 503 (transient: the merge reports 'failed' and retries later)
    //   'network'     → destroy the socket (no connectivity at all)
    //   'validation'  → 400 validation_failed — the shape DW-147 actually had in the
    //                   field, where the body was refused before the handler saw it
    // These are FAILURE modes, NOT a way to switch the byte caps off. Those caps are
    // unconditional, for the reason at the top of this file: a fake that can be asked to
    // accept what the real service refuses has stopped being a mirror.
    cardsBulk: { mode: 'ok' },
    // POST /cards/:id/review (Epic 12, DD-26).
    //   'ok'          → apply the SAME last-write-wins rule the real backend applies
    //   'unavailable' → 503 (transient: the op must stay queued)
    //   'network'     → destroy the socket (offline simulation)
    //   'not-found'   → 404 (the card is gone: the op must be DROPPED, not retried)
    cardsReview: { mode: 'ok' },
    // The review player relay (Epic 12, DD-27). The harness serves its OWN relay that
    // drives a LOCAL stub instead of a real YouTube embed, so the tests stay hermetic
    // while still exercising the extension's half of the postMessage bridge.
    //   'ok'          → reports ready, then plays
    //   'error'       → reports a fatal player error (embedding refused)
    //   'never-ready' → loads but never reports ready (the timeout path)
    //   'missing'     → the relay itself 404s (backend unreachable / not deployed)
    // `silentVideoId` goes further: the relay behaves normally EXCEPT for one video id,
    // which it neither reports ready for nor errors on. The mode is baked into the relay
    // script at load time, so this is the only way to make a LATER card in a session go
    // silent while the first one played — the mid-session silent-failure case.
    reviewPlayer: { mode: 'ok', silentVideoId: null },
    // Auth for protected endpoints + the refresh flow.
    //   mode: 'accept' (any bearer ok) | 'reject-until-refresh' | 'reject-always'
    //   refreshMode: 'ok' | 'unauthenticated' (401 → sign out) | 'unavailable' (503 → keep working)
    auth: { mode: 'accept', refreshMode: 'ok' },
    // POST /billing/portal: 'ok' → { url }; 'not_found' → 404; 'unavailable' → 503.
    billing: { mode: 'ok', url: 'https://billing.stripe.com/session/test' },
    // Auth-page endpoints.
    signin: { mode: 'ok' }, // 'ok' → session; 'invalid' → 401 unauthenticated
    confirmEmail: { mode: 'ok' }, // 'ok' → session; 'invalid' → 401
    signup: { mode: 'ok' }, // 'ok' → {}; 'exists' → 409-ish validation
    // POST /a/e — anonymous analytics ingest (DD-32, AC-105 / AC-107 / AC-109).
    //   'ok'           → 204, and the batch is "forwarded" (recorded in
    //                    received.analyticsForwarded with `environment` stamped from
    //                    the value below — the real service's rule, mirrored here the
    //                    same way /cards/bulk mirrors the real limit backstop)
    //   'unconfigured' → 204 as well, and NOTHING is forwarded. This is the state a
    //                    build with no POSTHOG_API_KEY is in, and the whole point is
    //                    that the client cannot tell it from 'ok' (AC-105)
    //   'unavailable'  → 503 (the backend is up but broken)
    //   'network'      → the socket is destroyed (no connectivity at all)
    // `environment` is what the SERVER says every forwarded event came from. It is
    // never read from the request body — a label the caller can set is not a
    // separation (AC-109).
    analytics: { mode: 'ok', environment: 'dev' },
    // internal
    _refreshed: false,
    counts: {
      refresh: 0, profileGet: 0, cardsGet: 0, cardsPost: 0, cardsDelete: 0, cardsReview: 0,
      translate: 0, signout: 0, analyticsIngest: 0, uninstall: 0,
      // POST /cards/bulk uploads that got PAST all three caps and reached the handler,
      // and — separately, exactly as `translateBadMediaType` is kept separate — the ones
      // a cap refused. Two counters rather than one because the two answer opposite
      // questions: `cardsBulk` is "how many requests did a first sign-in cost" (DD-41
      // promises ONE for a realistic hundred cards), and `cardsBulkRefused` is "did the
      // client build a request the endpoint will not take", which IS the DW-147 defect.
      // A single counter conflating them would let the defect satisfy the promise.
      cardsBulk: 0, cardsBulkRefused: 0,
      // POST /translate refused for a non-JSON media type. Counted SEPARATELY and
      // `translate` is NOT incremented for it, so a spec asserting "the vendor was
      // called exactly once" can never be satisfied by a request that was refused
      // before the vendor was reached — which is precisely what the real route does.
      translateBadMediaType: 0,
    },
    received: {
      cards: [], bulk: [], profilePatch: [], reviews: [],
      // The ingest bodies EXACTLY as the extension sent them — nothing is normalised on
      // the way in, so a spec asserting "no phrase ever leaves" is looking at the wire.
      analytics: [],
      // What a configured backend would hand to PostHog: one entry per event, with the
      // server's own `environment` stamped on. Empty in every mode but 'ok'.
      analyticsForwarded: [],
      // POST /a/uninstall bodies, verbatim.
      uninstall: [],
      // The REQUEST LINE of every `GET /goodbye.html` — path and query exactly as the
      // browser sent it. This is the only place the fragment rule is observable: a
      // fragment never leaves the browser, so "the id is in the fragment" is the claim
      // that this list never contains one (DD-32, AC-108).
      goodbyeRequests: [],
      // WHEN each GET /cards arrived, and WHEN each hold was let go — server clock, ms.
      // Timestamps rather than counts because the question DW-51's AC-C.4 asks is not
      // "did a second sync happen" but "how long after the first one finished" — the whole
      // difference between the worker chasing the skipped hydration immediately and the
      // user waiting out the one-minute alarm. Both are the same server's `Date.now()`, so
      // the difference is meaningful even though the absolute values are not.
      cardsGetAt: [],
      cardsGetReleasedAt: [],
    },
  }
}
let state = defaultState()

// The `GET /cards` responses parked by `cardsGet.mode === 'hold'`, waiting for
// POST /__test/release-cards. Deliberately OUTSIDE `state`: a reset REPLACES the whole
// state object, and a parked response that went with it would leave the browser holding a
// socket nobody will ever answer — the next test would then inherit a sync pass wedged
// mid-hydration and fail somewhere else entirely. `/__test/reset` flushes this list first.
let heldCardsGet = []

/** Answer every parked GET /cards with the card list as it stands right now. */
function releaseHeldCardsGet() {
  const held = heldCardsGet
  heldCardsGet = []
  for (const res of held) sendJson(res, 200, state.cards)
  return held.length
}

function sendJson(res, status, body) {
  const s = JSON.stringify(body)
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(s) })
  res.end(s)
}
const apiError = (res, status, code, message = code) => sendJson(res, status, { error: { code, message } })
const delay = (ms) => new Promise((r) => setTimeout(r, ms))

async function readBodyWithSize(req) {
  const chunks = []
  for await (const c of req) chunks.push(c)
  const buf = Buffer.concat(chunks)
  const raw = buf.toString('utf8')
  try {
    return { value: raw ? JSON.parse(raw) : {}, bytes: buf.byteLength }
  } catch {
    return { value: {}, bytes: buf.byteLength }
  }
}

async function readBody(req) {
  return (await readBodyWithSize(req)).value
}

// --- body-size caps, mirroring the real backend ------------------------------
// Until DD-41 this file had NO body cap at all, and that is precisely the "looser
// than the real thing" failure the rule at the top of this file warns about: the
// 60-card merge spec passed here while the real service would have refused the same
// request with a 400, and DW-147 (a first sign-in deleting the user's cards) was
// invisible to the whole suite.
//
// The real backend's shape, mirrored: ONE global cap mounted before routing, with
// exact-path opt-outs that carry their own, larger bound
// (packages/backend/src/app.ts + the route factories).
//
// The 16 KB number is hand-copied because it lives in the backend's app.ts and has no
// home in `shared` (DD-38's couplings table records why the analytics-drain pair is
// still checked by reading that file as text). The bulk numbers below are imported,
// which is what DD-41 changed.
const GLOBAL_MAX_BODY_BYTES = 16 * 1024
// Exempt exact paths. `/webhooks/stripe` is not served here at all — the extension
// never calls it — so `/cards/bulk` is the only entry this fake needs.
const BODY_LIMIT_EXEMPT_PATHS = new Set(['/cards/bulk'])

/** The declared size of the request body, or 0 when there is none. `fetch` always sets
 *  Content-Length for a string body, which is every request the extension makes — this
 *  is the harness's stand-in for Hono's streaming `bodyLimit`, not a copy of it. */
function declaredBodyBytes(req) {
  const n = Number(req.headers['content-length'])
  return Number.isFinite(n) ? n : 0
}

// --- CORS, mirroring packages/backend/src/http/middleware/cors.ts ------------
// The real backend mounts its CORS middleware GLOBALLY and FIRST, so every route
// answers a preflight and every response carries the reflected origin. This file
// mirrors that shape rather than sprinkling headers per route: a per-route copy is
// how the real one lost `OPTIONS` in the first place, and that omission made every
// single backend call fail on Firefox — translation, sync, sign-in and billing —
// because Gecko preflights (it runs the extension background as an event page with
// a real `moz-extension://` origin) where Chrome's service worker is exempt.

// The two schemes an extension page of ours can have. Not `safari-web-extension:`:
// the real middleware does not list it either, and a fake that reflected an origin
// the real backend refuses would be LOOSER, which is the one direction forbidden.
const EXTENSION_SCHEMES = ['moz-extension:', 'chrome-extension:']
// Firefox's per-installation UUID, Chrome's 32-letter id.
const EXTENSION_HOST = /^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/

/**
 * Is this `Origin` header value one of our own extension pages? Same test as the
 * real middleware's `isExtensionOrigin`, down to the byte-exact round trip: the
 * value is PARSED (not regex-matched) so userinfo, a port, a path, a query or a
 * fragment cannot smuggle something past a loose pattern, and what we would echo
 * must equal what was sent. Anything else — `https://evil.example`, the literal
 * `null` a sandboxed document sends, an absent header — gets NO
 * `Access-Control-Allow-Origin` header at all, which is the real answer too.
 */
function isExtensionOrigin(origin) {
  if (!origin) return false
  let url
  try {
    url = new URL(origin)
  } catch {
    return false
  }
  if (!EXTENSION_SCHEMES.includes(url.protocol)) return false
  if (url.username || url.password || url.port || url.pathname || url.search || url.hash) return false
  if (!EXTENSION_HOST.test(url.hostname)) return false
  return `${url.protocol}//${url.host}` === origin
}

// The real middleware's `allowMethods`, `allowHeaders` and `maxAge` — the same
// values AND the same BYTES. The bare comma is not a style choice: `hono/cors`
// emits `allowMethods.join(',')` and `headers.join(',')`, so a bare comma is what a
// client meets in production, and presenting what production presents is this whole
// file's job. RFC 9110 would let us write `, ` instead and no parser anywhere would
// notice — which is exactly why it is worth pinning. The licence this file has is
// "STRICTER than the real backend, never looser"; it has no licence to be merely
// DIFFERENT. Accept one harmless divergence and the fake has started being its own
// thing rather than a mirror, and the next divergence arrives with the same argument
// and less scrutiny. So if `hono/cors` ever changes its separator, change it here.
const ALLOW_METHODS = 'GET,HEAD,POST,PATCH,DELETE'
const ALLOW_HEADERS = 'content-type,authorization'
const MAX_AGE_SECONDS = '86400'

// `Access-Control-Allow-Credentials` is deliberately ABSENT, exactly as in the real
// middleware. It governs browser-managed credentials (cookies, TLS client certs,
// HTTP auth) and this backend uses none — it authenticates with a bearer token the
// extension puts in the `Authorization` header itself, which travels fine on a
// non-credentialed request. Do not add it here "to be safe": that would make the
// fake grant something the real backend does not.

/** Reflect the origin on EVERY response, the way the global middleware does. */
function applyCors(req, res) {
  const origin = req.headers['origin'] ?? ''
  if (isExtensionOrigin(origin)) res.setHeader('Access-Control-Allow-Origin', origin)
  res.setHeader('Vary', 'Origin')
}

/**
 * Answer a preflight on ANY path: 204 plus the four headers the real one sets.
 *
 * `Vary` IS spelled with a space here, and that is not an inconsistency with the two
 * constants above — it is the same rule producing a different byte. Hono builds this
 * one by `headers.set('Vary','Origin')` followed by
 * `headers.append('Vary','Access-Control-Request-Headers')`, and the Fetch standard's
 * append combines with `, ` (comma SPACE). So `GET,HEAD,…` and `Origin, Access-…`
 * are both what the real backend puts on the wire. Do not "tidy" either one.
 */
function answerPreflight(res) {
  res.setHeader('Access-Control-Allow-Methods', ALLOW_METHODS)
  res.setHeader('Access-Control-Allow-Headers', ALLOW_HEADERS)
  res.setHeader('Access-Control-Max-Age', MAX_AGE_SECONDS)
  res.setHeader('Vary', 'Origin, Access-Control-Request-Headers')
  res.writeHead(204)
  res.end()
}

// --- the JSON media-type gate on /translate ---------------------------------
// Mirrors `declaresJson` in packages/backend/src/http/routes/translate.ts. Only the
// MEDIA TYPE is compared: everything from the first `;` is a parameter list
// (`charset=utf-8`, which `fetch` appends on its own) and is ignored rather than
// matched, and the comparison is case-insensitive because RFC 9110 says type and
// subtype are. An ABSENT header is NOT JSON and is refused — that is the whole
// point, since the CORS *simple request* shape a hostile page can send without a
// preflight includes sending no `Content-Type` at all.
const JSON_MEDIA_TYPE = 'application/json'
function declaresJson(contentType) {
  if (contentType === undefined) return false
  return contentType.split(';', 1)[0].trim().toLowerCase() === JSON_MEDIA_TYPE
}

// Bearer-token gate for protected endpoints. Returns true if the request may
// proceed; false means respond 401 unauthenticated.
function authorized(req) {
  const bearer = (req.headers['authorization'] ?? '').replace(/^Bearer\s+/i, '').trim()
  if (!bearer) return false
  if (state.auth.mode === 'reject-always') return false
  if (state.auth.mode === 'reject-until-refresh') return state._refreshed
  return true // 'accept'
}

// --- the goodbye page: the REAL page's bytes, not a replica ------------------
// The uninstall page (DD-32, AC-108) is a plain static page — HTML, one stylesheet,
// one script, no framework and no third-party anything — so unlike the review-player
// relay there is no reason to stand up a look-alike here. Serving a hand-written
// replica would make the e2e assertions circular: they would prove the harness's own
// page has no <input>, which nobody was worried about.
//
// So the three assets and the Content-Security-Policy are lifted OUT of the backend's
// own route module as text. The two `${…}` holes in the script are re-bound to the
// same two names: the answer list, read back out of the real HTML's `data-reason`
// attributes, and the install-id pattern, written here from the public interface ("a
// v4 UUID and nothing else") rather than imported. Everything a spec then asserts —
// the closed answer set, the absence of any way to type, the post to /a/uninstall, the
// CSP value — is the backend's real text.
//
// What this deliberately does NOT prove: that the real route ATTACHES these headers,
// or that Hono serves these bodies. That is `packages/backend/src/http/routes/
// goodbye.test.ts`. If the constants below are ever renamed or restructured, the
// extraction throws and every goodbye test fails loudly with the reason — which is the
// only acceptable failure mode for a derived fixture.
const GOODBYE_SOURCE = path.resolve(HERE, '../../../backend/src/http/routes/goodbye.ts')
const INSTALL_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

// THE ONE INVARIANT THIS EXTRACTION RESTS ON: none of the three templates may contain a
// backtick, because the slice runs from the FIRST backtick after the name to the next
// one. A backtick inside `GOODBYE_SCRIPT` truncates the script mid-function, and a
// truncated script is still a perfectly valid template literal — so nothing here noticed,
// the browser said `Unexpected end of input`, and it cost a whole e2e run to trace back
// to this file (found 2026-08-02 by the implementation stage). The invariant is now
// CHECKED rather than commented: `verify()` below refuses to serve a truncated asset and
// names the cause. The source carries the matching note beside the template.
const TRUNCATION_HINT =
  'The harness slices this template out of the source between its FIRST and SECOND ' +
  'backtick, so a backtick anywhere INSIDE it truncates what is served. Remove it, or ' +
  'teach templateLiteral() to skip escaped ones.'

function templateLiteral(src, name) {
  const at = src.indexOf(`const ${name} = \``)
  if (at === -1) throw new Error(`could not find \`const ${name} = \`…\`\` in ${GOODBYE_SOURCE}`)
  const from = src.indexOf('`', at) + 1
  const to = src.indexOf('`', from)
  if (to === -1) throw new Error(`unterminated template for ${name} in ${GOODBYE_SOURCE}`)
  return src.slice(from, to)
}

/** Refuse to serve an asset that was cut short, and say why it was cut short. */
function verify(name, text, endsWith) {
  if (!text.trimEnd().endsWith(endsWith)) {
    throw new Error(
      `${name} extracted from ${GOODBYE_SOURCE} does not end with ${JSON.stringify(endsWith)} — ` +
        `it was TRUNCATED. ${TRUNCATION_HINT}`,
    )
  }
  return text
}

function loadGoodbye() {
  const src = fs.readFileSync(GOODBYE_SOURCE, 'utf8')

  const cspBlock = src.match(/const CSP = \[([\s\S]*?)\]\.join\('; '\)/)
  if (!cspBlock) throw new Error(`could not find the CSP array in ${GOODBYE_SOURCE}`)
  const csp = cspBlock[1]
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => JSON.parse(s))
    .join('; ')

  const html = verify('GOODBYE_HTML', templateLiteral(src, 'GOODBYE_HTML'), '</html>')
  const css = verify('GOODBYE_CSS', templateLiteral(src, 'GOODBYE_CSS'), '}')
  const reasons = [...html.matchAll(/data-reason="([a-z_]+)"/g)].map((m) => m[1])
  if (reasons.length === 0) throw new Error(`no data-reason answers found in GOODBYE_HTML`)
  // Re-evaluate the real script template with the two bindings it interpolates.
  const script = new Function(
    'UNINSTALL_REASONS',
    'INSTALL_ID_RE',
    'return `' + templateLiteral(src, 'GOODBYE_SCRIPT') + '`',
  )(reasons, INSTALL_ID_RE)
  // The check with teeth: a truncated script is still a valid TEMPLATE, so only actually
  // parsing it catches the cut. The browser's own `Unexpected end of input` arrives far
  // too late and points at the wrong file.
  try {
    new Function(script)
  } catch (err) {
    throw new Error(`GOODBYE_SCRIPT does not parse (${err.message}). ${TRUNCATION_HINT}`)
  }

  return { csp, html, css, script }
}

let goodbye = null
let goodbyeError = null
function goodbyeAssets() {
  if (goodbye || goodbyeError) return goodbye
  try {
    goodbye = loadGoodbye()
  } catch (err) {
    goodbyeError = err
    console.error(`[fake-backend] goodbye page unavailable: ${err.message}`)
  }
  return goodbye
}

function serveGoodbye(res, body, contentType) {
  const assets = goodbyeAssets()
  if (!assets) {
    res.writeHead(500, { 'content-type': 'text/plain' })
    return res.end(`fake-backend could not read the goodbye page: ${goodbyeError.message}`)
  }
  res.writeHead(200, {
    'content-type': contentType,
    'content-security-policy': assets.csp,
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
    'cache-control': 'no-store',
  })
  return res.end(body(assets))
}

// `joinDuplicateHeaders` is here for the same "never looser" reason as everything
// else in this file, and it is the one place where plain Node and the real backend
// read the SAME request differently. If a request arrives with two `Content-Type`
// lines, Node's default is to keep the FIRST and silently drop the rest, while the
// real backend — Hono over `@hono/node-server`, whose headers are the Fetch
// standard's — joins them into one value with a comma and a space. So
// `Content-Type: application/json` followed by `Content-Type: text/plain` reads as
// plain `application/json` to a default Node server (the gate below waves it
// through, the vendor is reached) and as `application/json, text/plain` to the real
// one (the gate refuses it, 400). That is the fake being LOOSER than the thing it
// stands in for, which is the single failure this file exists to prevent. With this
// option Node joins exactly as the real stack does — measured, not assumed: both
// produce the bytes `application/json, text/plain`. It changes nothing for any
// request a browser can make, because `fetch` can never emit two lines with the
// same name; it only closes the gap for a hand-built request, which is precisely
// what a test that tries to sneak past the gate would send.
const server = createServer({ joinDuplicateHeaders: true }, async (req, res) => {
  const { pathname } = new URL(req.url, `http://localhost:${PORT}`)
  const method = req.method

  // --- CORS preamble: global, first, and before any route ------------------
  // `setHeader` here rather than a per-route header object, because Node MERGES
  // headers set this way into every later `writeHead(...)` — so every answer below,
  // including the goodbye page's and the relay's, carries the reflection without
  // any of them knowing about it. That is the same "one place, applies to all"
  // shape the real middleware has, and the reason a new route cannot forget it.
  applyCors(req, res)
  // A preflight is answered on ANY path, including the control API, and never falls
  // through to routing — so it advances no counter and writes no `unhandled` line.
  if (method === 'OPTIONS') return answerPreflight(res)

  // --- global body cap: mounted here because the real one is global middleware --
  // Same position in the request's life as the real backend's (before routing,
  // before any handler), same status and same error code, and the same exact-path
  // opt-out list. `/__test/*` is excluded because it is the harness's own control
  // plane, not the product's API — a spec that seeds sixty cloud cards through
  // /__test/config is not a client sending an over-cap request.
  if (
    !pathname.startsWith('/__test/') &&
    !BODY_LIMIT_EXEMPT_PATHS.has(pathname) &&
    declaredBodyBytes(req) > GLOBAL_MAX_BODY_BYTES
  ) {
    return apiError(res, 400, 'validation_failed', 'fake-backend: request body is too large')
  }

  // --- control API ---------------------------------------------------------
  if (pathname === '/__test/health') return sendJson(res, 200, { ok: true })
  // The caps this server enforces, as numbers a spec can read. It exists because a spec
  // CANNOT import them: `@say-again/shared` is ESM-only (its package exports declare an
  // `import` condition and no `require` one), and Playwright loads `*.spec.ts` through
  // CommonJS, so `import { MAX_BULK_BODY_BYTES } from '@say-again/shared'` fails to
  // resolve at load time — the whole file errors before a single test runs.
  //
  // Serving them from here is better than the copy that alternative would force, and not
  // merely equivalent: a spec that reads this is asserting against the number the fake
  // ACTUALLY ENFORCES, one import away from `shared`'s single definition site, so a cap
  // that moves moves the assertion with it and a fake that drifts from `shared` cannot
  // hide behind a constant the spec brought with it.
  if (pathname === '/__test/limits')
    return sendJson(res, 200, {
      globalMaxBodyBytes: GLOBAL_MAX_BODY_BYTES,
      maxBulkBodyBytes: MAX_BULK_BODY_BYTES,
      bulkChunkBudgetBytes: BULK_CHUNK_BUDGET_BYTES,
      maxBulkCards: MAX_BULK_CARDS,
    })
  if (pathname === '/__test/state')
    return sendJson(res, 200, {
      counts: state.counts,
      received: state.received,
      // The resulting cloud card ids, so a test can assert the SERVER-side outcome
      // (e.g. the bulk limit backstop capped the account) without the alarm-driven
      // down-sync hydrate, which isn't observable in an e2e window.
      cardIds: state.cards.map((c) => c.id),
      // The full stored rows too, so a test can assert SERVER-side field outcomes —
      // e.g. that an older rating did not overwrite a newer stored schedule (AC-94).
      cards: state.cards,
      // How many GET /cards are parked RIGHT NOW. A spec polls this to know the sync pass
      // has genuinely reached its hydration fetch before it does the thing that has to
      // happen mid-flight — the alternative is a sleep, which is a guess.
      cardsGetHeld: heldCardsGet.length,
    })
  if (pathname === '/__test/reset' && method === 'POST') {
    // Answer anything still parked BEFORE the state it belongs to disappears — see the
    // note on `heldCardsGet`.
    releaseHeldCardsGet()
    state = defaultState()
    return sendJson(res, 200, { ok: true })
  }
  // Let go of every parked GET /cards (see `cardsGet.mode`). By default it also puts the
  // route back to 'ok', because the scenario this exists for is "the download finally
  // lands" — the sync that follows must be answered normally, or the test would only be
  // measuring the hold. Pass `{ keepHolding: true }` to park the next one too.
  if (pathname === '/__test/release-cards' && method === 'POST') {
    const body = await readBody(req)
    if (body.keepHolding !== true) state.cardsGet = { ...state.cardsGet, mode: 'ok' }
    // Stamped BEFORE the responses go out, so "the gap" is measured from the instant the
    // network was let go rather than from whenever the last socket happened to flush.
    const at = Date.now()
    state.received.cardsGetReleasedAt.push(at)
    return sendJson(res, 200, { released: releaseHeldCardsGet(), at })
  }
  if (pathname === '/__test/config' && method === 'POST') {
    const patch = await readBody(req)
    state = { ...state, ...patch }
    return sendJson(res, 200, { ok: true })
  }

  // --- translation (Story 2.2) --------------------------------------------
  if (pathname === '/translate' && method === 'POST') {
    // BEFORE the counter and before the body is read at all — the same position the
    // guard holds in the real route, where the point is that nothing downstream, and
    // certainly not the paid vendor, is reached. No new error code: a mislabelled
    // body is an invalid request like any other, so it reuses the 400
    // `validation_failed` the real route already produces. The MESSAGE is this
    // file's own on purpose (see the note at the top): the real route keeps the only
    // copy of its wording.
    if (!declaresJson(req.headers['content-type'])) {
      state.counts.translateBadMediaType++
      return apiError(
        res,
        400,
        'validation_failed',
        'fake-backend: the request body must be declared as application/json',
      )
    }
    state.counts.translate++
    const body = await readBody(req)
    const t = state.translate
    if (t.mode === 'network') {
      // Simulate a genuine connectivity failure: abort the socket so the extension's
      // fetch REJECTS (→ code 'network_error' → "Offline"), distinct from a 503 the
      // server actually answers (→ 'service_unavailable' → "Server problem").
      res.destroy()
      return
    }
    if (t.mode === 'unavailable') return apiError(res, 503, 'service_unavailable')
    // A 200 the client cannot use: the contract is broken in the body, not the status.
    if (t.mode === 'malformed') return sendJson(res, 200, { ok: true })
    if (t.mode === 'delay' && t.delayMs) await delay(t.delayMs)
    return sendJson(res, 200, { translation: `[${body.targetLang ?? '??'}] ${body.text ?? ''}` })
  }

  // --- auth refresh (Story 3.6) — PUBLIC, no bearer ------------------------
  if (pathname === '/auth/refresh' && method === 'POST') {
    state.counts.refresh++
    if (state.auth.refreshMode === 'unauthenticated') return apiError(res, 401, 'unauthenticated')
    if (state.auth.refreshMode === 'unavailable') return apiError(res, 503, 'service_unavailable')
    state._refreshed = true
    return sendJson(res, 200, session(`rotated-${state.counts.refresh}`))
  }

  // --- auth page endpoints (Stories 3.1 / 3.2 / 3.3) ----------------------
  if (pathname === '/auth/signin' && method === 'POST') {
    if (state.signin.mode === 'invalid') return apiError(res, 401, 'unauthenticated', 'Invalid credentials')
    return sendJson(res, 200, session('signin-access'))
  }
  if (pathname === '/auth/signup' && method === 'POST') {
    if (state.signup.mode === 'exists') return apiError(res, 400, 'validation_failed', 'Email already registered')
    return sendJson(res, 200, { ok: true })
  }
  if (pathname === '/auth/confirm-email' && method === 'POST') {
    if (state.confirmEmail.mode === 'invalid') return apiError(res, 401, 'unauthenticated', 'Invalid code')
    return sendJson(res, 200, session('confirm-access'))
  }
  if (pathname === '/auth/oauth/google' && method === 'POST') {
    return sendJson(res, 200, { url: 'https://accounts.google.com/o/oauth2/fake' })
  }
  if (pathname === '/auth/password-reset' && method === 'POST') return sendJson(res, 200, { ok: true })
  if (pathname === '/auth/password-update' && method === 'POST') return sendJson(res, 200, { ok: true })
  if (pathname === '/auth/signout' && method === 'POST') {
    state.counts.signout++
    return sendJson(res, 200, { ok: true })
  }

  // --- anonymous analytics (DD-32) — PUBLIC, and deliberately so ----------
  // Unauthenticated by design: the body carries no account data, and asking for a
  // token would attach an identity to the one thing built not to have one. So these
  // two routes sit ABOVE the bearer gate below, exactly as the real backend has them
  // outside its authenticated router.
  if (pathname === '/a/e' && method === 'POST') {
    state.counts.analyticsIngest++
    const body = await readBody(req)
    state.received.analytics.push(body)
    const mode = state.analytics.mode
    if (mode === 'network') return req.socket.destroy()
    if (mode === 'unavailable') return apiError(res, 503, 'service_unavailable')
    if (mode === 'ok') {
      // Mirror the real forwarder's ONE rule the client can observe nothing about:
      // `environment` is written from OUR configuration, and an `environment` in the
      // request is overwritten rather than honoured (AC-109). Recorded per event, the
      // way PostHog would store them.
      for (const ev of Array.isArray(body.events) ? body.events : []) {
        state.received.analyticsForwarded.push({
          name: ev?.name,
          props: { ...(ev?.props ?? {}), environment: state.analytics.environment },
          at: ev?.at,
          distinct_id: body.install_id,
        })
      }
    }
    // 204 in EVERY observable case — configured, unconfigured, or the vendor
    // rejecting the payload. The client must not be able to tell, and must not retry
    // into a hole (AC-105).
    res.writeHead(204)
    return res.end()
  }
  if (pathname === '/a/uninstall' && method === 'POST') {
    state.counts.uninstall++
    state.received.uninstall.push(await readBody(req))
    res.writeHead(204)
    return res.end()
  }

  // --- the goodbye page (DD-32, AC-108) ------------------------------------
  // Served on the backend origin, beside the relay, and opened by the browser on
  // uninstall as `/goodbye.html?id=<install id>`. The bytes are the real page's — see
  // the loader above.
  if (pathname === '/goodbye.html' && method === 'GET') {
    state.received.goodbyeRequests.push(req.url)
    return serveGoodbye(res, (a) => a.html, 'text/html; charset=utf-8')
  }
  if (pathname === '/goodbye.css' && method === 'GET')
    return serveGoodbye(res, (a) => a.css, 'text/css; charset=utf-8')
  if (pathname === '/goodbye.js' && method === 'GET')
    return serveGoodbye(res, (a) => a.script, 'application/javascript; charset=utf-8')

  // --- everything below is PROTECTED (needs a valid bearer) ---------------
  const isProtected =
    pathname === '/profile' ||
    pathname === '/profile/merge' ||
    pathname === '/cards' ||
    pathname.startsWith('/cards/') ||
    pathname === '/billing/portal'
  if (isProtected && !authorized(req)) return apiError(res, 401, 'unauthenticated')

  // --- profile (Stories 3.7 / 4.x) ----------------------------------------
  if (pathname === '/profile' && method === 'GET') {
    state.counts.profileGet++
    if (state.profileGet.mode === 'unavailable') return apiError(res, 503, 'service_unavailable')
    return sendJson(res, 200, state.profile)
  }
  if (pathname === '/profile' && method === 'PATCH') {
    const body = await readBody(req)
    state.received.profilePatch.push(body)
    if (typeof body.native_language !== 'undefined') state.profile.native_language = body.native_language
    if (typeof body.hover_to_pause !== 'undefined') state.profile.hover_to_pause = body.hover_to_pause
    return sendJson(res, 200, { ok: true })
  }
  if (pathname === '/profile/merge' && method === 'POST') {
    await readBody(req)
    return sendJson(res, 200, { ok: true })
  }

  // --- warm-up target (DW-68) ----------------------------------------------
  // The real backend's dependency-free deploy probe. The subtitle strip GETs it once per
  // video to boot Cloud Run ahead of the first translation, so the extension makes this
  // request in e2e too — answered here rather than falling through to the unhandled-route
  // 404 below, which would make every captioned-video test look like it hit a missing route.
  if (pathname === '/health' && method === 'GET') return sendJson(res, 200, { status: 'ok' })

  // --- review player relay (Epic 12, DD-27) --------------------------------
  if (pathname === '/review-player.html' && method === 'GET') {
    if (state.reviewPlayer.mode === 'missing') {
      res.writeHead(404); return res.end('nope')
    }
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>relay</title>
<style>html,body{margin:0;height:100%;background:#101;color:#fff;font:12px system-ui;overflow:hidden}
#stub{display:flex;align-items:center;justify-content:center;height:100%}</style></head>
<body><div id="stub">stub player</div><script src="/review-player.js"></script></body></html>`
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    return res.end(html)
  }
  if (pathname === '/review-player.js' && method === 'GET') {
    // Mirrors the real relay's protocol: same channel, same message shapes. Only the
    // thing being driven differs (a div instead of a YouTube iframe).
    const mode = state.reviewPlayer.mode
    const js = `(function(){
  var CHANNEL='sayagain-review-player'
  var MODE=${JSON.stringify(mode)}
  var SILENT=${JSON.stringify(state.reviewPlayer.silentVideoId ?? null)}
  var stub=document.getElementById('stub')
  var t=0, playing=false, timer=null
  function toParent(m){ m.channel=CHANNEL; parent.postMessage(m,'*') }
  // The stub keeps a real 1x clock: the card's replay/loop is driven by the reported
  // position, so a stub that never ticks would make "plays once and stops" untestable.
  function tick(){
    if(!playing) return
    t += 0.1
    toParent({type:'progress', time:t, state:1})
  }
  function start(){ if(!timer) timer=setInterval(tick,100) }
  window.addEventListener('message', function(ev){
    var d=ev.data
    if(!d||d.channel!==CHANNEL||!d.type) return
    if(d.type==='load'){
      t=Number(d.start)||0
      window.__saStubLoaded={videoId:d.videoId,start:d.start}
      stub.textContent='stub player: '+d.videoId+' @'+d.start
      if(MODE==='error'){ return toParent({type:'error',code:'101'}) }
      if(MODE==='never-ready'){ return }
      // A wedged embed: it swallowed the load and says nothing at all — no ready, no
      // error. Only the card's own readiness timeout can rescue the learner from this.
      if(SILENT && d.videoId===SILENT){ playing=false; return }
      playing=true
      start()
      toParent({type:'ready'})
      toParent({type:'progress', time:t, state:1})
      return
    }
    if(d.type==='seek'){
      t=Number(d.seconds)||0
      window.__saStubSeek=t
      window.__saStubSeeks=(window.__saStubSeeks||0)+1
      toParent({type:'progress', time:t, state:playing?1:2})
      return
    }
    if(d.type==='play'){
      playing=true
      start()
      window.__saStubPlays=(window.__saStubPlays||0)+1
      toParent({type:'state',state:1})
      return
    }
    if(d.type==='pause'){
      playing=false
      window.__saStubPauses=(window.__saStubPauses||0)+1
      window.__saStubPausedAt=t
      toParent({type:'state',state:2})
      return
    }
    if(d.type==='stop'){
      playing=false
      stub.textContent='stopped'
      window.__saStubStopped=true
      return
    }
  })
  toParent({type:'relay-ready'})
})()`
    res.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8' })
    return res.end(js)
  }

  // --- cards (Stories 3.4 / 4.2) ------------------------------------------
  if (pathname === '/cards' && method === 'GET') {
    state.counts.cardsGet++
    // Stamped on ARRIVAL, not on the answer — a held request is one that reached us and is
    // still waiting, and both facts matter to the specs that use this.
    state.received.cardsGetAt.push(Date.now())
    if (state.cardsGet.mode === 'hold') {
      heldCardsGet.push(res)
      return
    }
    return sendJson(res, 200, state.cards)
  }
  if (pathname === '/cards' && method === 'POST') {
    state.counts.cardsPost++
    if (state.cardsPost.mode === 'limit') return apiError(res, 403, 'limit_reached', 'Card limit reached')
    if (state.cardsPost.mode === 'unavailable') return apiError(res, 503, 'service_unavailable')
    const card = await readBody(req)
    state.received.cards.push(card)
    if (!state.cards.some((c) => c.id === card.id)) state.cards.push(card)
    return sendJson(res, 200, { ok: true })
  }
  // POST /cards/:id/review — one rating (Epic 12, DD-26). The 'ok' path mirrors the
  // real repository's CONDITIONAL update, so the last-write-wins behaviour the client
  // relies on is actually exercised here rather than assumed.
  if (pathname.startsWith('/cards/') && pathname.endsWith('/review') && method === 'POST') {
    state.counts.cardsReview++
    const id = decodeURIComponent(pathname.slice('/cards/'.length, -'/review'.length))
    const body = await readBody(req)
    state.received.reviews.push({ id, ...body })
    if (state.cardsReview.mode === 'unavailable') return apiError(res, 503, 'service_unavailable')
    if (state.cardsReview.mode === 'network') return req.socket.destroy()
    if (state.cardsReview.mode === 'not-found') return apiError(res, 404, 'not_found')
    const card = state.cards.find((c) => c.id === id)
    // Zero rows affected is a SUCCESS: either the card is gone, or the stored rating
    // is newer and already won.
    if (card && (!card.srs_reviewed_at || card.srs_reviewed_at < body.srs_reviewed_at)) {
      Object.assign(card, body)
    }
    return sendJson(res, 200, { ok: true })
  }
  if (pathname.startsWith('/cards/') && method === 'DELETE') {
    state.counts.cardsDelete++
    const id = decodeURIComponent(pathname.slice('/cards/'.length))
    state.cards = state.cards.filter((c) => c.id !== id)
    return sendJson(res, 200, { ok: true })
  }
  if (pathname === '/cards/bulk' && method === 'POST') {
    const { value: arr, bytes } = await readBodyWithSize(req)
    // The route's OWN cap, the one it opted out of the global 16 KB for. Mirrors
    // `bodyLimit(MAX_BULK_BODY_BYTES)` in the real factory: same status, same code.
    if (bytes > MAX_BULK_BODY_BYTES) {
      state.counts.cardsBulkRefused++
      return apiError(res, 400, 'validation_failed', 'fake-backend: bulk body is too large')
    }
    // STRICTER than the real backend, on purpose and in the one direction this file is
    // allowed to be. `BULK_CHUNK_BUDGET_BYTES` is the client's own promise about what
    // it will ever build (DD-41): the packer must never emit a chunk above it. The real
    // service would accept such a request, so this cannot mask a server bug — it can
    // only catch a CLIENT one, which is exactly the regression that would otherwise
    // reappear the first time somebody changes the chunker. Same status and code as the
    // cap above, so nothing downstream can tell a specific refusal apart from a general
    // one and start depending on which line fired.
    if (bytes > BULK_CHUNK_BUDGET_BYTES) {
      state.counts.cardsBulkRefused++
      return apiError(
        res,
        400,
        'validation_failed',
        'fake-backend: bulk chunk exceeds the client budget',
      )
    }
    // The COUNT cap, which is a different cap in a different unit and is not implied by
    // either of the byte caps above — `CardSchema` limits no string's length, so no
    // number of bytes bounds a number of cards and vice versa (DD-41). The real route
    // gets this from `BulkCardsRequestSchema`'s `maxLength(MAX_BULK_CARDS)`, which
    // rejects before the handler, with the same `400 validation_failed` every other
    // schema failure produces. Counted as a refusal for the same reason those are.
    if (Array.isArray(arr) && arr.length > MAX_BULK_CARDS) {
      state.counts.cardsBulkRefused++
      return apiError(res, 400, 'validation_failed', 'fake-backend: too many cards in one bulk')
    }
    // Past all three caps: this is a request the real endpoint would have handed to its
    // handler, so it counts as one. Counted BEFORE the scripted failure modes, the same
    // way `cardsPost` is: a 503 is the server failing to store a request it accepted,
    // which is a different fact from a request it refused to read.
    state.counts.cardsBulk++
    const bulk = state.cardsBulk
    if (bulk.mode === 'network') {
      // A genuine connectivity failure: abort the socket so the extension's fetch
      // REJECTS. The merge reports 'failed' and the upload-pending flag stays set.
      res.destroy()
      return
    }
    if (bulk.mode === 'unavailable') return apiError(res, 503, 'service_unavailable')
    if (bulk.mode === 'validation') {
      // DW-147's own shape: the endpoint refuses the body outright. Scripted rather than
      // produced by an over-cap payload on purpose — a spec about what happens AFTER a
      // failed upload should not have to build a 256 KB request to get one.
      return apiError(res, 400, 'validation_failed', 'fake-backend: bulk upload refused')
    }
    if (Array.isArray(arr)) {
      // Record everything received (assertions), then mirror the REAL backend's
      // free/anon limit backstop: keep existing cloud cards, fill the remaining free
      // slots with the NEWEST incoming (by created_at), drop the rest. card_limit null
      // = unlimited (pro). Keeps the fake a faithful stand-in for the 2026-07-22 fix.
      state.received.bulk.push(...arr)
      const limit = state.profile.card_limit
      const naturalKey = (c) => `${c.platform}:${c.video_id}:${c.timestamp_seconds}:${c.phrase_text}`
      let toInsert = arr
      if (limit !== null && limit !== undefined) {
        const remaining = Math.max(0, limit - state.cards.length)
        const existingKeys = new Set(state.cards.map(naturalKey))
        const newByKey = new Map()
        for (const card of arr) {
          const key = naturalKey(card)
          if (existingKeys.has(key)) continue
          if (!newByKey.has(key)) newByKey.set(key, card)
        }
        toInsert = [...newByKey.values()]
          .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
          .slice(0, remaining)
      }
      for (const card of toInsert) if (!state.cards.some((c) => c.id === card.id)) state.cards.push(card)
    }
    return sendJson(res, 200, { ok: true })
  }

  // --- billing (Story 4.3) ------------------------------------------------
  if (pathname === '/billing/portal' && method === 'POST') {
    if (state.billing.mode === 'not_found') return apiError(res, 404, 'not_found')
    if (state.billing.mode === 'unavailable') return apiError(res, 503, 'service_unavailable')
    return sendJson(res, 200, { url: state.billing.url })
  }

  // --- unhandled: log + graceful not_found --------------------------------
  console.log(`[fake-backend] unhandled ${method} ${pathname}`)
  return apiError(res, 404, 'not_found')
})

server.listen(PORT, () => console.log(`[fake-backend] listening on http://localhost:${PORT}`))
