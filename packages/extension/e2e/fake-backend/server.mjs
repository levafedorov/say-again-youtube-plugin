// Fake backend for e2e — a tiny, dependency-free stand-in for the real Hono API.
// Playwright starts it automatically (see playwright.config.ts `webServer`), so
// nothing needs to be launched by hand. It listens on the SAME port the extension
// is built to call (localhost:3000, matching host_permissions + WXT_BACKEND_URL).
//
// It never touches Supabase/Google/Stripe — it returns scripted responses that
// tests configure per-case via the control API:
//   POST /__test/reset   → restore defaults (call before each test)
//   POST /__test/config  → shallow-merge into the config (e.g. { translate: { mode: 'unavailable' } })
//   GET  /__test/health  → readiness probe for Playwright
//
// Add real endpoints here as more Epic 2–4 client flows get covered.
import { createServer } from 'node:http'

const PORT = Number(process.env.FAKE_BACKEND_PORT ?? 3000)

function defaultConfig() {
  return {
    // 'ok' → 200 { translation }; 'unavailable' → 503; 'delay' → wait then 200.
    translate: { mode: 'ok', delayMs: 0 },
  }
}
let config = defaultConfig()

function sendJson(res, status, body) {
  const s = JSON.stringify(body)
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(s) })
  res.end(s)
}
const apiError = (res, status, code) => sendJson(res, status, { error: { code } })
const delay = (ms) => new Promise((r) => setTimeout(r, ms))

async function readBody(req) {
  const chunks = []
  for await (const c of req) chunks.push(c)
  const raw = Buffer.concat(chunks).toString('utf8')
  try {
    return raw ? JSON.parse(raw) : {}
  } catch {
    return {}
  }
}

const server = createServer(async (req, res) => {
  const { pathname } = new URL(req.url, `http://localhost:${PORT}`)
  const method = req.method

  // --- control API ---------------------------------------------------------
  if (pathname === '/__test/health') return sendJson(res, 200, { ok: true })
  if (pathname === '/__test/reset' && method === 'POST') {
    config = defaultConfig()
    return sendJson(res, 200, { ok: true })
  }
  if (pathname === '/__test/config' && method === 'POST') {
    const patch = await readBody(req)
    config = { ...config, ...patch }
    return sendJson(res, 200, { ok: true, config })
  }

  // --- translation (Story 2.2) --------------------------------------------
  if (pathname === '/translate' && method === 'POST') {
    const body = await readBody(req)
    const t = config.translate ?? { mode: 'ok' }
    if (t.mode === 'unavailable') return apiError(res, 503, 'service_unavailable')
    if (t.mode === 'delay' && t.delayMs) await delay(t.delayMs)
    return sendJson(res, 200, { translation: `[${body.targetLang ?? '??'}] ${body.text ?? ''}` })
  }

  // --- anything else: log (so we can add it later) + graceful not_found ----
  console.log(`[fake-backend] unhandled ${method} ${pathname}`)
  return apiError(res, 404, 'not_found')
})

server.listen(PORT, () => console.log(`[fake-backend] listening on http://localhost:${PORT}`))
