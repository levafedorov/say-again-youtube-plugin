// Deploy smoke-test endpoint (CI/CD plan P4). Depends on NOTHING — no auth, no
// services, no store: a 200 here asserts only "the process is up and serving
// HTTP", so deploys can be verified (curl /health) without touching real
// Supabase/Stripe/Google. Keep it dependency-free on purpose; a deeper
// readiness probe would turn every upstream blip into a "failed deploy".
import { Hono } from 'hono'

export function createHealthRoute(): Hono {
  const app = new Hono()
  app.get('/', (c) => c.json({ status: 'ok' }))
  return app
}
