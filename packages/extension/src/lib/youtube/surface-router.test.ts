import { describe, it, expect } from 'vitest'
import { surfaceFor, type Surface } from './surface-router'

// Item L1 of batch `shared-deck-state` (DW-76). The question this file answers is the only
// one the router is asked at runtime: given the address of the document the content script
// woke up in, which of our surfaces — if any — is allowed to paint there.
//
// It is written from AC-L1.1/AC-L1.2, DD-19 (which pages get which surface) and AC-81
// (where the dashboard tab may appear), not from the router's code. Each row is a real
// address a user's browser can be sitting on, and the expectation is what they should see.
//
// AC-L1.3 — "the file's comment agrees with the code" — is deliberately NOT tested here:
// a comment is not observable behaviour and no assertion can reach it. It is left to review.

type Case = [what: string, url: string]

// ── AC-L1.1 ────────────────────────────────────────────────────────────────────
// The popped-out live chat. The user clicks "Popout chat" on a live stream and gets a
// separate browser window whose entire purpose is a narrow column of chat messages. Nothing
// of ours belongs there: no right-edge tab, no deck, nothing.
const LIVE_CHAT: Case[] = [
  ['the popout window exactly as YouTube opens it', 'https://www.youtube.com/live_chat?v=dQw4w9WgXcQ&is_popout=1'],
  ['the same window after the address is trimmed to its bare path', 'https://www.youtube.com/live_chat'],
  ['the same path written with a trailing slash', 'https://www.youtube.com/live_chat/'],
  ['the popout with a fragment on the end', 'https://www.youtube.com/live_chat?v=dQw4w9WgXcQ&is_popout=1#chatframe'],
  ['the embedded chat frame inside the watch page', 'https://www.youtube.com/live_chat?continuation=op2w0wQ'],
]

// The same window for a stream that has already ended — YouTube serves the archived chat
// from a sibling path. A user replaying a finished stream must see the same nothing.
const LIVE_CHAT_REPLAY: Case[] = [
  ['the archived chat popout', 'https://www.youtube.com/live_chat_replay?continuation=op2w0wQ&is_popout=1'],
  ['the archived chat at its bare path', 'https://www.youtube.com/live_chat_replay'],
  ['the archived chat with a trailing slash', 'https://www.youtube.com/live_chat_replay/'],
]

// ── AC-L1.2, the negative control ──────────────────────────────────────────────
// Silencing the chat window is worth nothing if it also silences the pages the product
// lives on. These are the pages that must still get their surface.
const WATCH: Case[] = [
  ['an ordinary video', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'],
  ['a video opened at a timestamp, as our own deck opens it', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s'],
  ['a video reached from a playlist', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PLabc123&index=4'],
  ['a live stream watched in its own tab', 'https://www.youtube.com/watch?v=jfKfPfyJRdk'],
]

// AC-81: every www page without a watch player carries the right-edge tab.
const DASHBOARD: Case[] = [
  ['the home feed', 'https://www.youtube.com/'],
  ['a search results page', 'https://www.youtube.com/results?search_query=spanish+lesson'],
  ['a channel opened by its handle', 'https://www.youtube.com/@easyspanish/videos'],
  ['the subscriptions feed', 'https://www.youtube.com/feed/subscriptions'],
  ['a channel opened by its id', 'https://www.youtube.com/channel/UCLA_DiR1FfKNvjuUpBHmylQ'],
  ['a playlist page', 'https://www.youtube.com/playlist?list=PLabc123'],
]

// The other pages that have always been left alone: a Short has no transcript column and no
// room for a panel, an embed is somebody else's page, and a channel's live redirect is a
// stopover, not a place to paint.
const NO_SURFACE_PAGES: Case[] = [
  ['the Shorts feed', 'https://www.youtube.com/shorts'],
  ['a single Short', 'https://www.youtube.com/shorts/abc123XYZ'],
  ['an embedded player on someone else’s site', 'https://www.youtube.com/embed/dQw4w9WgXcQ'],
  ['an embedded player with playback parameters', 'https://www.youtube.com/embed/dQw4w9WgXcQ?autoplay=1&mute=1'],
  ['the bare live path', 'https://www.youtube.com/live'],
  ['a live stream reached by its live link', 'https://www.youtube.com/live/jfKfPfyJRdk'],
]

// Not www: different products entirely, and our UI has no business in any of them.
// DD-19: "none on /shorts, /embed, /live, or non-www subdomains."
//
// These three were red when this spec was first written — a /watch path on ANY *.youtube.com
// host returned 'watch', so the whole watch app mounted inside YouTube Music. Fixed in L1 by
// hoisting the host check above both branches; the rows stay as the guard against it coming
// back, since a per-branch host check is exactly how it escaped the first time.
const OTHER_SUBDOMAINS: Case[] = [
  ['YouTube Music', 'https://music.youtube.com/watch?v=dQw4w9WgXcQ'],
  ['YouTube Music’s own home', 'https://music.youtube.com/'],
  ['YouTube Studio', 'https://studio.youtube.com/channel/UCLA_DiR1FfKNvjuUpBHmylQ/videos'],
  ['the mobile site', 'https://m.youtube.com/watch?v=dQw4w9WgXcQ'],
  ['the mobile home feed', 'https://m.youtube.com/'],
]

// ── The apex host is admitted, subdomains are not ──────────────────────────────
// A deliberate reading of DD-19, decided in L1: the rule excludes non-www SUBDOMAINS, and
// `youtube.com` with nothing in front of it is not a subdomain — it is the root of the same
// site. Links shared without the `www.` are ordinary and YouTube serves them, so the surfaces
// belong there for the same reason they belong on `www`.
//
// The dashboard half of this is a CHANGE, not a restatement: while the host check sat only on
// the dashboard branch, `youtube.com/` returned nothing at all, and `youtube.com/watch` slipped
// through the branch that had no check. One shared gate above both makes the two agree.
const APEX_HOST: Array<[what: string, url: string, expected: Surface]> = [
  ['a video opened from a link shared without the www', 'https://youtube.com/watch?v=dQw4w9WgXcQ', 'watch'],
  ['the home feed at the bare domain', 'https://youtube.com/', 'dashboard'],
  ['a search at the bare domain', 'https://youtube.com/results?search_query=spanish+lesson', 'dashboard'],
  ['the live chat popout at the bare domain', 'https://youtube.com/live_chat?v=dQw4w9WgXcQ&is_popout=1', null],
  ['a Short at the bare domain', 'https://youtube.com/shorts/abc123XYZ', null],
]

function expectSurface(url: string, expected: Surface) {
  expect(surfaceFor(url)).toBe(expected)
}

describe('surfaceFor — the popped-out live chat gets nothing (AC-L1.1)', () => {
  it.each(LIVE_CHAT)('paints nothing over %s', (_what, url) => {
    expectSurface(url, null)
  })

  it.each(LIVE_CHAT_REPLAY)('paints nothing over %s', (_what, url) => {
    expectSurface(url, null)
  })
})

describe('surfaceFor — the pages that must still get their surface (AC-L1.2)', () => {
  it.each(WATCH)('mounts the watch app on %s', (_what, url) => {
    expectSurface(url, 'watch')
  })

  it.each(DASHBOARD)('mounts the dashboard surface on %s (AC-81)', (_what, url) => {
    expectSurface(url, 'dashboard')
  })

  it.each(NO_SURFACE_PAGES)('still paints nothing on %s', (_what, url) => {
    expectSurface(url, null)
  })

  it.each(OTHER_SUBDOMAINS)('still paints nothing on %s', (_what, url) => {
    expectSurface(url, null)
  })
})

describe('surfaceFor — one host gate above both branches: the apex is us, a subdomain is not', () => {
  it.each(APEX_HOST)('treats %s exactly as it would with the www', (_what, url, expected) => {
    expectSurface(url, expected)
  })

  it('admits the apex without admitting anything that merely ends in youtube.com', () => {
    // The pair is the whole point: the same path decides differently on the root and on a
    // subdomain, so this reads as "the apex is us" and not as "the host check was loosened".
    expectSurface('https://youtube.com/results?search_query=x', 'dashboard')
    expectSurface('https://music.youtube.com/results?search_query=x', null)
    expectSurface('https://youtube.com/watch?v=dQw4w9WgXcQ', 'watch')
    expectSurface('https://m.youtube.com/watch?v=dQw4w9WgXcQ', null)
  })
})

// ── The class of bug, not only the instance ────────────────────────────────────
// DW-76 was not "we forgot live_chat". It was a hand-written segment boundary: the rule
// matched the prefix `live` and assumed the segment ended at a `/` or at the end of the
// address, so `live_chat` — where an underscore follows — walked straight past it. Any page
// whose first path segment merely BEGINS with one of our words must be judged on the whole
// segment, so that the next `live_…` or `shorts…` page YouTube ships is decided on purpose
// instead of inheriting a decision nobody made.
//
// The addresses below do not exist today. That is the point: they stand in for the page that
// will exist, and they pin the shape of the rule rather than its current inputs. Under DD-19
// the blocked set is a closed list of whole first segments — `shorts`, `embed`, `live`, and
// now `live_chat`/`live_chat_replay` — and anything else on www is an ordinary no-video page,
// which by AC-81 carries the dashboard tab.
const NEIGHBOURS_OF_A_BLOCKED_WORD: Case[] = [
  ['a future page whose first segment starts with "live"', 'https://www.youtube.com/livestreams'],
  ['a future page whose first segment starts with "live" after an underscore', 'https://www.youtube.com/live_events'],
  ['a future page whose first segment starts with "shorts"', 'https://www.youtube.com/shortsfeed'],
  ['a future page whose first segment starts with "embed"', 'https://www.youtube.com/embeds'],
]

// The same trap on the other side of the ledger: a first segment that merely begins with
// `watch` is not a watch page, and mounting the full watch app there would wire the capture
// UI, the subtitle strip and the player adapter to a document that has no player at all.
// `/watch_videos?video_ids=…` is a real YouTube endpoint (an ad-hoc playlist) and is one of
// these, not a `/watch` page.
//
// This row was red when the spec was first written — the watch branch was still decided by a
// prefix, the same shape of mistake as DW-76 on the other side of the ledger. Fixed in L1.
const NEIGHBOURS_OF_WATCH: Case[] = [
  ['YouTube’s ad-hoc playlist endpoint', 'https://www.youtube.com/watch_videos?video_ids=abc123,def456'],
]

describe('surfaceFor — a first segment is matched whole, never by its prefix (the DW-76 class)', () => {
  it.each(NEIGHBOURS_OF_A_BLOCKED_WORD)('treats %s as an ordinary no-video page, not as a blocked one', (_what, url) => {
    expectSurface(url, 'dashboard')
  })

  it.each(NEIGHBOURS_OF_WATCH)('does not mount the watch app on %s', (_what, url) => {
    expectSurface(url, 'dashboard')
  })

  it('does not let a blocked word buried deeper in the path silence a real page', () => {
    // A channel that happens to be called "live_chat" is still a channel page.
    expectSurface('https://www.youtube.com/@live_chat/videos', 'dashboard')
    expectSurface('https://www.youtube.com/feed/live_chat', 'dashboard')
  })
})

// ── An address it cannot make sense of must cost nothing (DW-82) ───────────────
// This is the router's blast radius, not a curiosity about odd strings. The content script
// asks this one question on every navigation, before anything is mounted. If the answer can
// be an exception instead of a value, then one address the parser dislikes takes the entire
// mount down with it — no subtitle strip, no deck, no capture, no settings, on a page that
// looks perfectly normal to the user — and the only trace is a line in a console nobody
// opens. "No surface" is a decision the caller can act on; a throw is not.
//
// Until L1 the function did throw here, because the path was inspected before the address was
// parsed. Hoisting the host check made parsing the first thing that happens, which put every
// input inside the guard. That is why this is asserted as a requirement and not recorded as a
// quirk: the shape of the code no longer has a place for the old behaviour to hide.
const UNUSABLE_ADDRESSES: Case[] = [
  ['plain text that is not an address at all', 'not a url'],
  ['an empty string', ''],
  ['a bare path with no scheme or host', '/watch?v=dQw4w9WgXcQ'],
  ['a host with no scheme', 'www.youtube.com/watch?v=dQw4w9WgXcQ'],
  ['a scheme with nothing after it', 'https://'],
]

describe('surfaceFor — an address it cannot parse yields no surface, never an exception (DW-82)', () => {
  it.each(UNUSABLE_ADDRESSES)('answers "no surface" for %s instead of taking the mount down', (_what, url) => {
    expect(() => surfaceFor(url)).not.toThrow()
    expectSurface(url, null)
  })
})
