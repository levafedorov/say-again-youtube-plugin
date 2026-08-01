import { MatchPattern } from 'wxt/sandbox'

// Story 9.2 (DD-19): the content script's mount is routed by SURFACE, not just
// on/off:
//   'watch'     → the full watch app (capture, strip, panel, notices) on /watch
//   'dashboard' → the thin dashboard app (right-edge tab + cards deck) on other
//                 www.youtube.com pages — home feed, search, channels, feeds
//   null        → nothing: the pages listed in NO_SURFACE_SEGMENTS below (Shorts,
//                 embeds, /live, and the popped-out live chat), and non-www
//                 subdomains (YouTube Music, Studio, accounts)
//
// This decision lives in its own plain-TS module, apart from the entrypoint that
// acts on it, so it can be exercised directly: the entrypoint evaluates WXT's
// auto-imported globals at import time and therefore cannot be loaded by the unit
// runner at all. A routing rule that no test can reach is one nobody notices going
// wrong — which is exactly what happened to `/live_chat` below. Hence the explicit
// `wxt/sandbox` import above rather than the auto-imported `MatchPattern`: it keeps
// this file loadable outside the extension build.
export type Surface = 'watch' | 'dashboard' | null

const watchPattern = new MatchPattern('*://*.youtube.com/watch*')

// Pages that get NO surface, named by their FIRST PATH SEGMENT and compared for
// whole-segment equality — never by prefix. That distinction is the whole point of
// this shape: the previous form was a regex, `^/(shorts|embed|live)(/|$)`, whose
// hand-written boundary let `/live_chat` through — the popped-out live-chat window,
// which then got a full dashboard surface (a 300 px deck over a window that is
// nothing but a narrow column of chat), while the comment above claimed it got
// nothing (DW-76). A set of exact segments cannot make that mistake again: a new
// YouTube path that merely STARTS with one of these words is a different segment and
// has to be added here deliberately.
//
// Note this only ever sees TOP-LEVEL documents: the content script does not declare
// `allFrames`, so the live-chat <iframe> embedded in a watch page never runs it. What
// reaches us is the chat POPPED OUT into its own window — `/live_chat` for a live
// stream, `/live_chat_replay` for an archived one — each its own tab.
const NO_SURFACE_SEGMENTS = new Set(['shorts', 'embed', 'live', 'live_chat', 'live_chat_replay'])

export function surfaceFor(url: string): Surface {
  if (watchPattern.includes(url)) return 'watch'
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (parsed.hostname !== 'www.youtube.com') return null
  // pathname always starts with '/', so [1] is the first segment ('' for the home
  // feed). Query and hash are not part of pathname, so `/live_chat?v=…` matches.
  if (NO_SURFACE_SEGMENTS.has(parsed.pathname.split('/')[1] ?? '')) return null
  return 'dashboard'
}
