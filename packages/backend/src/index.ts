import { Hono } from 'hono'
import { serve } from '@hono/node-server'

const app = new Hono()

// No routes in Story 1.1 — routes added in later stories

serve({ fetch: app.fetch, port: 3000 }, (info) => {
  console.log(`Backend running on http://localhost:${info.port}`)
})
