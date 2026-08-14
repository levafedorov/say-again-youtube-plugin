// Bootstrap only (DD §5.1): validate env (fail-fast), build the real providers
// + service, create the app, and start the server with an error handler. The
// ONLY place that turns loadEnv's throw into process.exit(1) (AC2) and the only
// place that calls serve().
import { serve } from '@hono/node-server'
import Stripe from 'stripe'
import { loadEnv, EnvValidationError } from './config/env.js'
import { createApp } from './app.js'
import { createSupabaseClient } from './providers/supabase.js'
import { createSupabaseTranslationsCache } from './providers/translations-cache.js'
import { createSupabaseTranslationBudget } from './providers/translation-budget.js'
import { createGoogleTranslationProvider } from './providers/translation-provider.js'
import { createTranslationService } from './services/translation-service.js'
import { createSupabaseIdentityProvider } from './providers/identity-provider.js'
import { createSupabaseCardsRepository } from './providers/cards-repository.js'
import { createCardsService } from './services/cards-service.js'
import { createSupabaseProfilesRepository } from './providers/profiles-repository.js'
import { createProfilesService } from './services/profiles-service.js'
import { createStripeWebhookVerifier } from './providers/stripe-webhook-verifier.js'
import { createStripeSubscriptions } from './providers/stripe-subscriptions.js'
import { createSupabaseStripeEventsRepository } from './providers/stripe-events-repository.js'
import { createStripeBillingPortal } from './providers/stripe-billing-portal.js'
import { createSubscriptionService } from './services/subscription-service.js'
import { createBillingService } from './services/billing-service.js'
import { createPostHogProvider } from './providers/posthog-provider.js'
import { createAnalyticsService } from './services/analytics-service.js'
import { createRequireAuth } from './http/middleware/require-auth.js'
import { createRateLimiter } from './http/middleware/rate-limit.js'

function main(): void {
  let config
  try {
    config = loadEnv()
  } catch (err) {
    if (err instanceof EnvValidationError) {
      // AC2: exit immediately with a clear message naming the missing variable.
      console.error(`[startup] ${err.message}`)
      process.exit(1)
    }
    throw err
  }

  // Build the real dependency graph (HTTP → service → provider, DD §5.1).
  // Constructing the Supabase/Google clients can throw synchronously on a
  // malformed URL or bad credentials — fail fast with a clear message and a
  // clean exit(1), same as the env guard above, rather than an uncaught stack.
  let app
  try {
    // Data client: pure service-role, used by every RLS-bypassing DB write
    // (translations, cards, profiles). It must NEVER carry a user session, so it
    // is kept strictly separate from all auth operations.
    const supabase = createSupabaseClient(
      config.supabaseUrl,
      config.supabaseSecretKey,
    )
    // Auth uses a per-operation FACTORY, not a shared instance: each auth call
    // gets a fresh, short-lived client. supabase-js keeps the user session that
    // verifyOtp/signInWithPassword returns in the client's in-memory auth state
    // (persistSession:false only skips disk) and then sends the user's JWT as
    // Authorization. A shared client would leak that identity into later requests
    // (RLS 403 / privilege downgrade on the data path) and let concurrent
    // sign-ins race on one mutable session. A fresh client per operation makes
    // each auth request fully isolated. `createClient` is lazy (no network until
    // a call), so this is cheap. See providers/identity-provider.ts.
    const cache = createSupabaseTranslationsCache(supabase)
    const provider = createGoogleTranslationProvider({
      projectId: config.gcpProjectId,
    })
    // DD-36 / NFR21: the daily character budget rides the SAME service-role data client
    // as the cache — the count must be shared by every instance, so it lives in Postgres
    // and not in this process. It reaches the service as a REQUIRED dependency: if this
    // line is ever deleted, the build fails rather than the guard silently disappearing.
    const budget = createSupabaseTranslationBudget(
      supabase,
      config.translateDailyCharBudget,
    )
    const translationService = createTranslationService({ provider, cache, budget })
    const identityProvider = createSupabaseIdentityProvider(() =>
      createSupabaseClient(config.supabaseUrl, config.supabaseSecretKey),
    )
    const cardsRepository = createSupabaseCardsRepository(supabase)
    const profilesRepository = createSupabaseProfilesRepository(supabase)
    const profilesService = createProfilesService({ repository: profilesRepository })
    // cardsService reuses profilesService for the 4.2 limit backstop (single source
    // of the derived card_limit), mirroring the subscriptionService reuse below.
    const cardsService = createCardsService({
      repository: cardsRepository,
      profilesService,
    })
    // Stripe webhook (Story 4.1): the SDK instance lives here; the verifier is
    // its only consumer. `new Stripe(secret)` lets the SDK pin its default
    // apiVersion — verification is a pure local HMAC and apiVersion-independent.
    // The subscription service reuses the SAME profilesRepository (one write path).
    const stripe = new Stripe(config.stripeSecretKey)
    const stripeWebhookVerifier = createStripeWebhookVerifier(
      stripe,
      config.stripeWebhookSecret,
    )
    // DD-42: the webhook no longer trusts the order events arrive in. It re-reads the
    // subscription from the SAME stripe instance (no second client, no new secret) and
    // journals each event.id in Postgres on the SAME service-role data client.
    const subscriptionService = createSubscriptionService({
      repository: profilesRepository,
      subscriptions: createStripeSubscriptions(stripe),
      events: createSupabaseStripeEventsRepository(supabase),
    })
    // Billing portal (Story 4.3): reuse the SAME stripe instance + profilesRepository
    // (one Stripe client, one profiles read path). The provider is the only SDK
    // boundary; the service is SDK-free and maps store/Stripe failures to 404/503.
    const billingPortal = createStripeBillingPortal(stripe, config.stripePortalReturnUrl)
    const billingService = createBillingService({
      portal: billingPortal,
      repository: profilesRepository,
    })
    // Analytics (DD-32). BOTH variables must be present for the provider to exist: a
    // key with no host has nowhere to go and a host with no key would be rejected on
    // every call. Either one missing means UNCONFIGURED — the routes still exist, still
    // validate, still scrub and still answer 204, and nothing is forwarded. That is the
    // state the store build is in until a key is set, and it is deliberately NOT a
    // startup failure (the vars are not in REQUIRED_VARS, on the
    // GOOGLE_APPLICATION_CREDENTIALS precedent): an unconfigured deploy must boot.
    const posthogProvider =
      config.posthogApiKey && config.posthogHost
        ? createPostHogProvider({ apiKey: config.posthogApiKey, host: config.posthogHost })
        : null
    if (posthogProvider === null) {
      console.log('[startup] analytics is unconfigured (POSTHOG_API_KEY / POSTHOG_HOST) — /a/e will accept and discard')
    } else {
      // Printed on purpose: a production service that forgot `POSTHOG_ENVIRONMENT` says
      // so in its own first log line, which is the cheapest place to catch the mistake
      // the `dev` default is designed to make loud. No secret is printed — the key is
      // not named here and its value never is.
      console.log(`[startup] analytics is configured; events will be stamped environment=${config.analyticsEnvironment}`)
    }
    const analyticsService = createAnalyticsService({
      provider: posthogProvider,
      // AC-109: the environment stamp comes from OUR configuration (POSTHOG_ENVIRONMENT)
      // and never from a request. Unset means `dev`, deliberately — see config/env.ts.
      environment: config.analyticsEnvironment,
    })
    const requireAuth = createRequireAuth(config.supabaseJwksUrl)
    // Per-IP rate limiter for the public routes (Epic 3 retro audit). One in-memory
    // instance for the process lifetime; unit tests omit it (routes run unthrottled).
    // DD-40: the identity it keys on comes from configuration, and it is believed only
    // when our edge's shared secret comes with it. Unset — local dev and the e2e harness
    // — is today's X-Forwarded-For keying, unchanged.
    //
    // The pair is passed as one object or not at all. `loadEnv` has already refused to
    // start on a half-configured deploy, so this condition can only be "both" or
    // "neither"; the `&&` is what carries that guarantee into the type.
    const rateLimit = createRateLimiter({
      trusted:
        config.trustedClientIpHeader && config.edgeSharedSecret
          ? { header: config.trustedClientIpHeader, secret: config.edgeSharedSecret }
          : undefined,
    })
    app = createApp({
      translationService,
      identityProvider,
      cardsService,
      profilesService,
      billingService,
      stripeWebhookVerifier,
      subscriptionService,
      analyticsService,
      requireAuth,
      rateLimit,
    })
  } catch (err) {
    console.error('[startup] failed to initialize backend dependencies', err)
    process.exit(1)
  }

  serve({ fetch: app.fetch, port: config.port }, (info) => {
    console.log(`Backend running on http://localhost:${info.port}`)
  }).on('error', (err: NodeJS.ErrnoException) => {
    // A port conflict (or any listen error) exits cleanly instead of throwing
    // uncaught (Epic-1 retro item 4 / deferred-work.md).
    if (err.code === 'EADDRINUSE') {
      console.error(`[startup] port ${config.port} is already in use (EADDRINUSE)`)
    } else {
      console.error('[startup] server failed to start', err)
    }
    process.exit(1)
  })
}

main()
