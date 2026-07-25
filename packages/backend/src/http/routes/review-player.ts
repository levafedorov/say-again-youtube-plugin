// The review player relay page (Epic 12, DD-27, A-21).
//
// Why the backend serves a UI asset at all — the one and only reason: YouTube's embed
// REFUSES to play when its immediate parent document is `youtube.com` itself (onError
// 152) or a `chrome-extension://` page (onError 153). An ordinary https parent is
// accepted even when nested inside a YouTube page. Measured, with controls, in
// docs/temp/review-embedded-player-feasibility.md.
//
// So the review card frames THIS page, and this page frames the player:
//
//   youtube.com  →  <iframe> https://<backend>/review-player.html  →  <iframe> youtube embed
//
// The page is static, unauthenticated, reads no user data and holds no state. It only
// relays play / pause / seek / loop / state, and it validates origins in both directions.
import { Hono } from 'hono'

/** Origins allowed to frame the relay (the host pages the extension runs on). */
const FRAME_ANCESTORS = [
  'https://www.youtube.com',
  'https://youtube.com',
  'https://m.youtube.com',
]

/** Origins whose postMessages the relay accepts as commands. */
const COMMAND_ORIGINS = FRAME_ANCESTORS

const RELAY_SCRIPT = `
(function () {
  'use strict'
  var COMMAND_ORIGINS = ${JSON.stringify(COMMAND_ORIGINS)}
  var YT_ORIGIN = 'https://www.youtube.com'
  var CHANNEL = 'sayagain-review-player'

  var frame = document.getElementById('player')
  var listening = null
  var ready = false

  function toParent(msg) {
    msg.channel = CHANNEL
    // The parent is the extension's card on a YouTube page; '*' is safe here because
    // the payload carries no user data — only player state.
    parent.postMessage(msg, '*')
  }

  function toPlayer(func, args) {
    if (!frame.contentWindow) return
    try {
      frame.contentWindow.postMessage(
        JSON.stringify({ event: 'command', func: func, args: args || [], id: 'sa', channel: 'widget' }),
        YT_ORIGIN
      )
    } catch (e) {
      toParent({ type: 'error', code: 'bridge' })
    }
  }

  function startListening() {
    if (!frame.contentWindow) return
    try {
      frame.contentWindow.postMessage(
        JSON.stringify({ event: 'listening', id: 'sa', channel: 'widget' }),
        YT_ORIGIN
      )
    } catch (e) {}
  }

  function load(videoId, startSeconds) {
    ready = false
    var t = Math.max(0, Math.floor(Number(startSeconds) || 0))
    frame.src =
      YT_ORIGIN + '/embed/' + encodeURIComponent(videoId) +
      '?enablejsapi=1&rel=0&modestbranding=1&playsinline=1&autoplay=1&start=' + t
  }

  frame.addEventListener('load', function () {
    startListening()
    setTimeout(startListening, 250)
    setTimeout(startListening, 900)
  })

  // ---- commands from the extension --------------------------------------------
  window.addEventListener('message', function (ev) {
    if (COMMAND_ORIGINS.indexOf(ev.origin) === -1) return
    var d = ev.data
    if (!d || d.channel !== CHANNEL || !d.type) return
    if (d.type === 'load') return load(d.videoId, d.start)
    if (d.type === 'play') return toPlayer('playVideo')
    if (d.type === 'pause') return toPlayer('pauseVideo')
    if (d.type === 'seek') return toPlayer('seekTo', [Number(d.seconds) || 0, true])
    if (d.type === 'stop') {
      frame.src = 'about:blank'
      ready = false
      return
    }
  })

  // ---- events from the player ---------------------------------------------------
  window.addEventListener('message', function (ev) {
    if (ev.origin !== YT_ORIGIN && ev.origin !== 'https://www.youtube-nocookie.com') return
    var d = ev.data
    if (typeof d === 'string') { try { d = JSON.parse(d) } catch (e) { return } }
    if (!d || !d.event) return
    if (d.event === 'onError') return toParent({ type: 'error', code: String(d.info) })
    if (d.event === 'onReady') { ready = true; return toParent({ type: 'ready' }) }
    if (d.event === 'onStateChange') return toParent({ type: 'state', state: d.info })
    if (d.info) {
      if (typeof d.info.playerState !== 'undefined' && !ready) {
        ready = true
        toParent({ type: 'ready' })
      }
      // Forward the clock on EVERY delivery that carries one, not only on a state change.
      // The card's replay/loop needs a ticking position to know when the saved moment is
      // over; state changes alone arrive far too rarely for that.
      if (typeof d.info.currentTime === 'number') {
        toParent({
          type: 'progress',
          time: d.info.currentTime,
          state: typeof d.info.playerState === 'number' ? d.info.playerState : undefined,
          rate: typeof d.info.playbackRate === 'number' ? d.info.playbackRate : undefined,
        })
      }
    }
  })

  toParent({ type: 'relay-ready' })
})()
`

const RELAY_HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<title>SayAgain review player</title>
<style>html,body{margin:0;height:100%;background:#000;overflow:hidden}
iframe{border:0;width:100%;height:100%;display:block}</style>
</head><body>
<iframe id="player" src="about:blank" allow="autoplay; encrypted-media" title="Review player"></iframe>
<script src="/review-player.js"></script>
</body></html>
`

export function createReviewPlayerRoute() {
  const route = new Hono()

  const frameAncestors = FRAME_ANCESTORS.join(' ')

  route.get('/review-player.html', (c) => {
    // `frame-ancestors` is the whole point: only our own YouTube surfaces may frame it.
    // `script-src 'self'` keeps the page from being turned into an injection surface.
    c.header(
      'Content-Security-Policy',
      `default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; frame-src https://www.youtube.com https://www.youtube-nocookie.com; frame-ancestors ${frameAncestors}`,
    )
    c.header('Cache-Control', 'public, max-age=3600')
    return c.html(RELAY_HTML)
  })

  route.get('/review-player.js', (c) => {
    c.header('Content-Type', 'application/javascript; charset=utf-8')
    c.header('Cache-Control', 'public, max-age=3600')
    return c.body(RELAY_SCRIPT)
  })

  return route
}
