// Cross-origin access for the extension's own pages (Firefox support).
//
// WHY THIS EXISTS AT ALL. Until 2026-08-06 this backend had no CORS handling
// anywhere, and it worked — but only by way of a Chrome-specific exemption.
// Chrome MV3 runs the extension background as a SERVICE WORKER, and a fetch it
// makes to an origin covered by `host_permissions` is exempt from CORS: no
// preflight is ever sent and no `Access-Control-*` response header is ever read.
// `packages/extension/wxt.config.ts:225-228` says exactly that in its own comment.
// Firefox MV3 runs the background as an EVENT PAGE — an ordinary DOM context with
// a real `moz-extension://<uuid>` origin — so it preflights like any web page.
// Against a backend with no OPTIONS handling the preflight met Hono's default 404
// and every single call failed before it was made: translation, sync, sign-in,
// billing. So the dependency was real, silent, and total.
//
// WHAT THIS IS NOT. CORS is not an authentication boundary and must not be read
// as one. Any non-browser client can already call every route here — `curl` needs
// no `Origin` header and ignores every one we send back. CORS only decides which
// *browser-run script* is permitted to read a response it caused. Everything that
// actually defends this service — `requireAuth`, the per-IP rate limiter, the
// 16 KB body cap, the Zod validation at each route — is untouched by this file and
// runs exactly as before.
import { cors } from 'hono/cors'
import type { MiddlewareHandler } from 'hono'

// The two schemes an extension page of ours can actually have. Deliberately not
// `safari-web-extension:` — we build no Safari artifact, and a grant for a target
// we do not ship is a grant nobody can justify later.
const EXTENSION_SCHEMES: readonly string[] = ['moz-extension:', 'chrome-extension:']

// An extension origin's host: Firefox's per-installation UUID, Chrome's 32-letter
// id. Case-insensitive because the host of a non-special scheme is an *opaque*
// host, which URL parsing does not lowercase — both engines emit lowercase today,
// and rejecting a hypothetical uppercase one would buy nothing (the scheme, not
// the host, is what a web page cannot forge).
const EXTENSION_HOST = /^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/

/**
 * Is this `Origin` header value one of our own extension pages?
 *
 * THE RULE, AND WHY IT IS A SCHEME TEST RATHER THAN AN ALLOWLIST OF VALUES.
 * There is no fixed string to allowlist. Firefox mints a fresh random UUID per
 * *installation*, so `moz-extension://<uuid>` differs for every user on earth and
 * is unknowable at build time. Chrome's `chrome-extension://<id>` is stable per
 * build but differs between the unpacked dev load, the e2e build and the store
 * artifact. Reflecting an origin that matches an extension scheme is therefore
 * the only rule that can be written at all — and it is the conventional one.
 *
 * WHY REFLECTING IS SAFE. The `Origin` header is set by the browser, not by page
 * script, and a document loaded over http(s) can never present an extension
 * scheme. So the set of origins this admits is exactly "pages loaded from some
 * browser extension" — never `https://evil.example`, which gets no
 * `Access-Control-Allow-Origin` header at all and is blocked by the browser
 * before its script sees one byte. A non-browser caller can of course send any
 * `Origin` it likes, but that changes nothing: it could already call this backend
 * with no `Origin` at all, and it is free to ignore the answer either way.
 *
 * WHAT IT DOES ADMIT, stated rather than glossed: *another* extension, in the
 * user's own browser, could read our responses. That is not a new capability —
 * such an extension can already request `host_permissions` for our origin (which
 * bypasses CORS outright on Chrome) or read the page we run in. And it buys
 * nothing without a token, which lives in our own extension's storage and is not
 * a credential the browser attaches on its own (see the note on credentials).
 *
 * The value is parsed rather than regex-matched so that userinfo, a port or a
 * path cannot smuggle something past a loose pattern, and the parse is required
 * to round-trip byte-for-byte before we echo it — which is also what makes header
 * injection impossible, since we only ever emit a string we reconstructed
 * ourselves from parsed components.
 */
export function isExtensionOrigin(origin: string): boolean {
  if (!origin) return false
  let url: URL
  try {
    url = new URL(origin)
  } catch {
    // Not a URL at all — including the literal `null` a sandboxed document sends.
    return false
  }
  if (!EXTENSION_SCHEMES.includes(url.protocol)) return false
  // A real origin carries none of these. `moz-extension://evil.com@attacker.test`
  // parses with host `attacker.test`, and is refused here rather than reflected.
  if (url.username || url.password || url.port || url.pathname || url.search || url.hash) return false
  if (!EXTENSION_HOST.test(url.hostname)) return false
  // Byte-exact round trip: what we would echo must be what was sent, or the
  // browser would reject it anyway and we would be guessing.
  return `${url.protocol}//${url.host}` === origin
}

// Every method the routes in `app.ts` actually serve. GET (`/cards`, `/profile`,
// `/health`, the static pages), POST (translate, auth, cards, merge, billing,
// analytics), PATCH (`/profile`), DELETE (`/cards/:id`). HEAD is included because
// Hono answers it for every GET route.
const ALLOW_METHODS = ['GET', 'HEAD', 'POST', 'PATCH', 'DELETE']

// The request headers the extension actually sends. `authorization` is what makes
// this work for the AUTHENTICATED routes rather than only for `/translate`:
// without it the preflight for any `requireAuth` route is refused by the browser
// even though the origin is allowed. `content-type: application/json` is not a
// CORS-safelisted value either, so it must be named too.
const ALLOW_HEADERS = ['content-type', 'authorization']

// A day, the ceiling Firefox honours for a cached preflight. Without it Gecko
// re-preflights on a short default and every backend call costs two round trips.
const MAX_AGE_SECONDS = 86_400

/**
 * The CORS middleware, mounted globally and first in `createApp`.
 *
 * ON CREDENTIALS — the deliberate omission. `Access-Control-Allow-Credentials`
 * is NOT set, and that is a decision rather than an oversight. It governs
 * *browser-managed* credentials: cookies, TLS client certificates, HTTP auth
 * entries. This backend uses none of them — it authenticates with a bearer token
 * the extension puts in the `Authorization` header itself, which is an ordinary
 * header and travels on a non-credentialed request perfectly well, provided the
 * preflight allows it (it does, above). Every `fetch` in the extension is
 * non-credentialed: `drain.ts:128` and `warm-backend.ts:120` pass
 * `credentials: 'omit'` explicitly and the rest take the `same-origin` default,
 * which sends nothing cross-origin. Setting the header anyway would widen the
 * grant beyond anything we use and would turn any future slip in the origin rule
 * from wrong into dangerous.
 *
 * What DOES matter for the authenticated routes is that the allowed origin is a
 * concrete reflected value and never `*`: `*` is refused by browsers on any
 * credentialed request and, more practically, would hand a read grant to every
 * web page on the internet. So the reflection is what makes `/cards`, `/profile`
 * and `/billing` work, and `*` is refused on both counts.
 */
export function createExtensionCors(): MiddlewareHandler {
  return cors({
    // Hono hands us the raw `Origin` (empty string when absent) and uses our
    // return value verbatim; returning null/'' emits no header at all, which is
    // exactly the right answer for a disallowed origin and for a caller — Stripe's
    // webhook, `curl`, a health probe — that sent no `Origin` in the first place.
    origin: (origin) => (isExtensionOrigin(origin) ? origin : null),
    allowMethods: ALLOW_METHODS,
    allowHeaders: ALLOW_HEADERS,
    maxAge: MAX_AGE_SECONDS,
  })
}
