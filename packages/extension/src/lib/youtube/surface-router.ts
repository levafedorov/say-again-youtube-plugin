// Story 9.2 (DD-19): the content script's mount is routed by SURFACE, not just
// on/off:
//   'watch'     → the full watch app (capture, strip, panel, notices) on /watch
//   'dashboard' → the thin dashboard app (right-edge tab + cards deck) on the other
//                 pages of the main site — home feed, search, channels, feeds
//   null        → nothing: the pages listed in NO_SURFACE_SEGMENTS below (Shorts,
//                 embeds, /live, and the popped-out live chat), every host that is
//                 not the main site (YouTube Music, Studio, accounts, mobile), and
//                 any address that cannot be parsed at all (see below)
//
// A PARSED address is decided the same two ways, in this order — host first, then
// the WHOLE first path segment. Both rules are hoisted above the surface outcomes on
// purpose, because both have already been wrong once by being applied to one branch
// only: `/watch` used to be matched by prefix (so `/watch_videos`, a real endpoint
// that carries no player, mounted the full watch app) and the host was checked only
// on the dashboard branch (so `music.youtube.com/watch?v=…` mounted the subtitle
// strip and the capture UI over YouTube Music, which DD-19 excludes in as many
// words). One shared gate cannot drift between branches the way three private ones
// did, and any surface added later inherits it without knowing it exists.
//
// An address that cannot be parsed is the third outcome, and it is decided by
// neither rule: it returns `null` — no surface — and must never throw (DW-82). That
// is why the parse is the FIRST thing the function does, with every input inside the
// `try`: this function is asked on every navigation, BEFORE anything is mounted, so a
// throw here does not degrade one surface — it takes the whole plugin off the page,
// leaving a user on an ordinary-looking YouTube page with no extension and one
// console line nobody will ever read. The `try/catch` is therefore load-bearing, not
// defensive noise; the earlier shape called MatchPattern.includes() before it and did
// throw. Keep the parse first, and keep the catch returning `null`.
//
// This decision lives in its own plain-TS module, apart from the entrypoint that
// acts on it, so it can be exercised directly: the entrypoint evaluates WXT's
// auto-imported globals at import time and therefore cannot be loaded by the unit
// runner at all. A routing rule that no test can reach is one nobody notices going
// wrong — which is what happened to all three defects above.
export type Surface = 'watch' | 'dashboard' | null

// The hosts that are the main YouTube site. `www.youtube.com` is what the browser
// actually sits on; the bare apex is admitted with it because DD-19 excludes non-www
// *subdomains*, and the apex is not a subdomain — it is the same site, and a bare
// `youtube.com/watch?v=…` link is a thing people click. YouTube redirects it to `www`
// almost at once, so blocking it would only leave a window with no extension for no
// benefit. Everything else is a different product: Music has no captions and not the
// player we drive, Studio and accounts are not viewing surfaces at all.
const SITE_HOSTS = new Set(['www.youtube.com', 'youtube.com'])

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
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (!SITE_HOSTS.has(parsed.hostname)) return null
  // pathname always starts with '/', so [1] is the first segment ('' for the home
  // feed). Query and hash are not part of pathname, so `/live_chat?v=…` matches, and
  // `/watch_videos` does not match `watch`.
  const segment = parsed.pathname.split('/')[1] ?? ''
  if (segment === 'watch') return 'watch'
  if (NO_SURFACE_SEGMENTS.has(segment)) return null
  return 'dashboard'
}
