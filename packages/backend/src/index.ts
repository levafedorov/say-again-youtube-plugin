// Bootstrap only (DD §5.1): validate env (fail-fast), build the real providers
// + service, create the app, and start the server with an error handler. The
// ONLY place that turns loadEnv's throw into process.exit(1) (AC2) and the only
// place that calls serve().
import { serve } from '@hono/node-server'
import { loadEnv, EnvValidationError } from './config/env.js'
import { createApp } from './app.js'
import { createSupabaseClient } from './providers/supabase.js'
import { createSupabaseTranslationsCache } from './providers/translations-cache.js'
import { createGoogleTranslationProvider } from './providers/translation-provider.js'
import { createTranslationService } from './services/translation-service.js'
import { createSupabaseIdentityProvider } from './providers/identity-provider.js'
import { createSupabaseCardsRepository } from './providers/cards-repository.js'
import { createCardsService } from './services/cards-service.js'
import { createRequireAuth } from './http/middleware/require-auth.js'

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
    const supabase = createSupabaseClient(
      config.supabaseUrl,
      config.supabaseSecretKey,
    )
    const cache = createSupabaseTranslationsCache(supabase)
    const provider = createGoogleTranslationProvider({
      projectId: config.gcpProjectId,
    })
    const translationService = createTranslationService({ provider, cache })
    const identityProvider = createSupabaseIdentityProvider(supabase)
    const cardsRepository = createSupabaseCardsRepository(supabase)
    const cardsService = createCardsService({ repository: cardsRepository })
    const requireAuth = createRequireAuth(config.supabaseJwksUrl)
    app = createApp({ translationService, identityProvider, cardsService, requireAuth })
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
