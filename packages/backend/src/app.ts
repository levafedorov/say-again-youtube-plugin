// App factory (DD §5.1). Wires routes + the single onError handler and accepts
// its collaborators as INJECTED dependencies so Vitest can pass mocks and drive
// the app via `app.request(...)` with no server bind and no real network (DD-11).
// Bootstrapping (loadEnv, real providers, serve()) lives in index.ts, not here.
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { errorHandler } from './http/error-handler.js'
import { createExtensionCors } from './http/middleware/cors.js'
import { createTranslateRoute } from './http/routes/translate.js'
import { createReviewPlayerRoute } from './http/routes/review-player.js'
import { createAnalyticsRoute } from './http/routes/analytics.js'
import { createGoodbyeRoute } from './http/routes/goodbye.js'
import { createAuthRoute } from './http/routes/auth.js'
import { createCardsRoute } from './http/routes/cards.js'
import { createProfileRoute } from './http/routes/profile.js'
import { createBillingRoute } from './http/routes/billing.js'
import { createStripeWebhookRoute } from './http/routes/webhooks-stripe.js'
import { createHealthRoute } from './http/routes/health.js'
import { validationFailed } from './services/errors.js'
import type { TranslationService } from './services/translation-service.js'
import type { IdentityProvider } from './providers/identity-provider.js'
import type { CardsService } from './services/cards-service.js'
import type { ProfilesService } from './services/profiles-service.js'
import type { BillingService } from './services/billing-service.js'
import type { SubscriptionService } from './services/subscription-service.js'
import type { StripeWebhookVerifier } from './providers/stripe-webhook-verifier.js'
import type { AnalyticsService } from './services/analytics-service.js'
import type { RequireAuth } from './http/middleware/require-auth.js'
import type { RateLimiter } from './http/middleware/rate-limit.js'

export interface AppDeps {
  translationService: TranslationService
  identityProvider: IdentityProvider
  cardsService: CardsService
  profilesService: ProfilesService
  // Story 4.3 — POST /billing/portal: mints a Stripe Customer Portal session for
  // the authed caller (reads their internal stripe_customer_id, writes nothing).
  billingService: BillingService
  // Story 4.1 — the public, signature-verified Stripe webhook: the SDK boundary
  // that verifies the raw body, and the service that maps event → status write.
  stripeWebhookVerifier: StripeWebhookVerifier
  subscriptionService: SubscriptionService
  // DD-32 — the analytics ingest + uninstall answer. Injected like every other
  // collaborator so the routes are drivable with a mock provider and no real network.
  // Optional for the same reason `rateLimit` is (below): a unit test about cards or
  // auth has no opinion about analytics. Omitted, the routes still exist and still
  // answer 204 — they simply discard, which is exactly the unconfigured state a deploy
  // without `POSTHOG_API_KEY` is in. index.ts always injects the real one.
  analyticsService?: AnalyticsService
  // Typed rather than a bare `MiddlewareHandler` so this seam NAMES the contract it
  // carries — but read the next paragraph before trusting it.
  //
  // THIS ANNOTATION DOCUMENTS THE CONTRACT; IT DOES NOT ENFORCE IT. Hono declares
  // `MiddlewareHandler<E extends Env = any>`, and `any` assigns in both directions, so
  // a bare `MiddlewareHandler` — which is what the route tests pass — still lands here
  // without complaint. The enforcement lives at the two ends instead: the WRITE is
  // checked by `createMiddleware<{ Variables: AuthVariables }>` in
  // `http/middleware/require-auth.ts`, which is what makes `c.set('userId', …)` a typed
  // operation; the READS are checked by each router's own
  // `new Hono<{ Variables: AuthVariables }>()`, which is what lets `cards`, `profile`
  // and `billing` say `c.get('userId')` with no `as string` behind it.
  //
  // WHY A GREEN TYPECHECK IS NOT EVIDENCE HERE, since this is the trap worth handing
  // on: with `E extends Env = any`, the compiler's answer is identical whether the
  // typing is present or erased entirely. A guard whose passing state is
  // indistinguishable from its absence proves nothing by passing — so if this seam is
  // ever to be genuinely enforced, that has to be measured by making it FAIL on a
  // deliberately wrong value, not by observing that it still compiles.
  requireAuth: RequireAuth
  // Optional per-IP rate limiter for the public routes (auth + translate +
  // webhook). When omitted (unit tests), those routes run unthrottled exactly as
  // before; index.ts injects a real limiter in production (Epic 3 retro audit).
  rateLimit?: RateLimiter
}

// Hard cap on the request body, enforced BEFORE JSON.parse runs. The 1000-char
// Zod text cap (shared) only applies AFTER parsing, so without this an unbounded
// body is fully read into memory first — a cheap abuse vector on a public,
// unauthenticated endpoint (DD §5.3, T-17 narrowed — see DD §5.4). 16 KB
// comfortably covers a 1000-char multibyte `text` plus the JSON envelope.
const MAX_BODY_BYTES = 16 * 1024

// The routes that opt OUT of the global cap above, by exact path. Each one mounts a
// larger, still-bounded limit of its own inside its factory — never none (see the
// middleware below for which bound belongs to which path).
const BODY_LIMIT_EXEMPT_PATHS = new Set(['/webhooks/stripe', '/cards/bulk'])

// The "no analytics collaborator was injected" stand-in: accept and discard, which is
// byte-for-byte what the real service does when no PostHog key is configured.
const DISCARDING_ANALYTICS: AnalyticsService = {
  async ingest() {},
  async recordUninstall() {},
}

export function createApp(deps: AppDeps): Hono {
  const app = new Hono()

  app.onError(errorHandler)
  // CORS is mounted FIRST, ahead of every other middleware and route, for two
  // reasons that are both load-bearing (see http/middleware/cors.ts for the why
  // of the origin rule itself).
  //
  // 1. A preflight must be ANSWERED, not routed. `OPTIONS /translate` has no
  //    handler of its own, so without this it fell through to Hono's default 404
  //    carrying no `Access-Control-*` header — which is exactly the Firefox
  //    failure this fixes. This middleware short-circuits every OPTIONS with 204
  //    before the router can 404 it, so the grant covers every route the
  //    extension calls without any route having to know about it.
  // 2. It must wrap the ERROR path too. Hono's `cors` sets the allow-origin
  //    header on `c.res` BEFORE calling `next()`, and `c.json()` in `onError`
  //    inherits the headers already on `c.res`. So a 401 from `requireAuth`, a
  //    429 from the rate limiter and a 400 from Zod all keep the header and stay
  //    READABLE by the extension. Mounted after them, the browser would hide the
  //    error code and the extension would see an opaque network failure instead
  //    of "your token expired" — the same class of invisible breakage, one layer
  //    down. There is a test for this.
  //
  // Chrome is unaffected, and this is measured rather than hoped: it sends no
  // preflight at all (its service-worker fetch under `host_permissions` is exempt
  // from CORS), and for a request carrying no `Origin` the middleware emits no
  // `Access-Control-*` header. There is a test asserting exactly that absence.
  //
  // ONE observable difference on Chrome, stated rather than glossed: every
  // response now carries `Vary: Origin`. That is required, not incidental — an
  // origin-reflecting server that omits it lets a shared cache hand one caller a
  // grant minted for another. It is a caching directive with no CORS meaning to a
  // client that never preflights, so Chrome's behaviour does not change; what it
  // costs is that the two long-cached static routes (the review relay and the
  // uninstall page, both `Cache-Control: public, max-age=3600`) are now cached
  // per-origin. A duplicated cache entry for two documents is the whole price.
  app.use(createExtensionCors())
  const globalBodyLimit = bodyLimit({
    maxSize: MAX_BODY_BYTES,
    // Throw the shared domain error so the single onError seam maps it to the
    // standard { error: { code, message } } shape (AC7) — no bespoke response.
    onError: () => {
      throw validationFailed('Request body is too large.')
    },
  })
  // Two routes are EXEMPT from the 16 KB global cap, and each enforces its OWN,
  // larger bound inside its own factory:
  //
  //   /webhooks/stripe — real Stripe events (expanded subscription/checkout
  //     objects) routinely exceed 16 KB, and rejecting them pre-handler would make
  //     Stripe redeliver forever (AC8). Its own bound is 1 MB.
  //   /cards/bulk — the first-sign-in merge sends up to MAX_BULK_CARDS cards in one
  //     array; a realistic 100-card payload is ~68 KB, so the global cap rejected it
  //     pre-handler and the failed merge then let the client's hydrate delete the
  //     user's local cards (DW-147, DD-41). Its own bound is MAX_BULK_BODY_BYTES.
  //
  // Each exemption is the EXACT path, never a prefix — a future route under
  // /webhooks/ or /cards/ must opt out here deliberately, so it can never run
  // uncapped by accident (review 2026-07-07). The list is a Set for the same
  // reason: adding a third entry must not mean editing a boolean expression.
  //
  // The global 16 KB default is unchanged for every other route.
  app.use(async (c, next) => {
    if (BODY_LIMIT_EXEMPT_PATHS.has(c.req.path)) return next()
    return globalBodyLimit(c, next)
  })
  // Mounted first and dependency-free (CI/CD prereq P4): the platform health check has
  // to distinguish "the container came up" from "a collaborator is unhappy", so this
  // route must not touch Supabase, Stripe or the translation provider.
  app.route('/health', createHealthRoute())
  // The review player relay (Epic 12, DD-27): a static, unauthenticated page mounted at
  // the root so its URL is stable and cache-friendly. It exists only because YouTube
  // refuses its own embed inside youtube.com / chrome-extension:// documents (A-21).
  app.route('/', createReviewPlayerRoute())
  // The uninstall page (DD-32): static, unauthenticated, mounted at the root beside the
  // relay because `setUninstallURL` points a browser straight at it. It carries its OWN
  // CSP — the relay's is written for a page framed BY YouTube and would be wrong here.
  app.route('/', createGoodbyeRoute())
  // Analytics ingest (DD-32): `POST /a/e` and `POST /a/uninstall`. Both public and
  // unauthenticated by design — they carry no account data, and a token would attach an
  // identity to the one thing built not to have one. The 16 KB body cap above applies.
  app.route('/a', createAnalyticsRoute(deps.analyticsService ?? DISCARDING_ANALYTICS, deps.rateLimit))
  app.route('/translate', createTranslateRoute(deps.translationService, deps.rateLimit))
  app.route('/auth', createAuthRoute(deps.identityProvider, deps.requireAuth, deps.rateLimit))
  // The limiter reaches this route for POST /cards/bulk ONLY (DD-41 / B8): that is
  // the one path whose body bound is 16x the global one, and a widened body with
  // nothing bounding the rate is a wider hole than the one being closed. The rest of
  // /cards is unchanged — still auth-gated, still under the global 16 KB cap.
  app.route('/cards', createCardsRoute(deps.cardsService, deps.requireAuth, deps.rateLimit))
  app.route('/profile', createProfileRoute(deps.profilesService, deps.requireAuth))
  app.route('/billing', createBillingRoute(deps.billingService, deps.requireAuth))
  app.route(
    '/webhooks/stripe',
    createStripeWebhookRoute(deps.stripeWebhookVerifier, deps.subscriptionService, deps.rateLimit),
  )

  return app
}
