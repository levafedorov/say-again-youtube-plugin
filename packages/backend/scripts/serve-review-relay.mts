// Serves ONLY the review-player relay page (Epic 12, DD-25) — nothing else.
//
// For manual testing with real audio. A page on https://www.youtube.com cannot frame a
// loopback address at all (Chrome blocks internet → localhost, silently), so the relay
// has to come from a real internet address. The usual way is a tunnel:
//
//   pnpm --filter @say-again/backend relay:only          # this script, on :4700
//   cloudflared tunnel --url http://localhost:4700       # prints an https address
//
// then build the extension against it:
//
//   WXT_REVIEW_RELAY_URL=https://<tunnel>/review-player.html pnpm --filter @say-again/extension build
//
// Why not just tunnel the whole backend on :3000: a tunnel exposes the WHOLE port to
// anyone who has the address. This script exposes two static files that read no user
// data and touch no database, so the blast radius of a leaked tunnel address is nil.
// The API can stay on plain localhost — it is called by the extension's background
// worker, not by the YouTube page, so the loopback restriction does not apply to it.
import { createServer } from 'node:http'
import { Hono } from 'hono'
import { createReviewPlayerRoute } from '../src/http/routes/review-player.js'

const PORT = Number(process.env.RELAY_PORT ?? 4700)

const app = new Hono()
app.route('/', createReviewPlayerRoute())

createServer((req, res) => {
  void (async () => {
    try {
      const response = await app.fetch(
        new Request(`http://localhost:${PORT}${req.url ?? '/'}`, { method: req.method }),
      )
      const headers: Record<string, string> = {}
      response.headers.forEach((value, key) => {
        headers[key] = value
      })
      res.writeHead(response.status, headers)
      res.end(await response.text())
    } catch (err) {
      console.error('[relay] request failed', err)
      res.writeHead(500)
      res.end('relay error')
    }
  })()
}).listen(PORT, () => {
  console.log(`[relay] review player relay on http://localhost:${PORT}/review-player.html`)
  console.log('[relay] expose it with:  cloudflared tunnel --url http://localhost:' + PORT)
})
