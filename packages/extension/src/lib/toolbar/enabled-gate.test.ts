import { describe, it, expect } from 'vitest'
import { targetSurface } from './enabled-gate'
import { surfaceFor, type Surface } from '../youtube/surface-router'

// What should be present in a YouTube page right now — AC-98, reduced to the one predicate
// the published interface fixed: `targetSurface(url, enabled)`.
//
// Written from those criteria and from `surface-router`'s own spec, not from the gate's
// code. The gate has exactly two obligations and the file is split along them: while
// SayAgain is ON it must not have changed what any page shows, and while it is OFF it must
// answer "nothing" for every address in the world — including the ones that would otherwise
// mount, which is the only case the user can actually see.

type Row = [what: string, url: string, surfaceWhenOn: Surface]

// Every kind of address the content script can wake up in, with what the user should see
// there while SayAgain is on. The expectations are written out literally rather than
// borrowed from `surfaceFor`, so this table would still catch the gate quietly rewriting
// the routing rules; agreement with `surfaceFor` is then asserted separately, as its own
// requirement.
const PAGES: Row[] = [
  ['an ordinary video', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'watch'],
  ['a video opened at a timestamp, as our own deck opens it', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s', 'watch'],
  ['a video reached from a playlist', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PLabc123&index=4', 'watch'],
  ['a video opened from a link shared without the www', 'https://youtube.com/watch?v=dQw4w9WgXcQ', 'watch'],
  ['the home feed', 'https://www.youtube.com/', 'dashboard'],
  ['a search results page', 'https://www.youtube.com/results?search_query=spanish+lesson', 'dashboard'],
  ['a channel opened by its handle', 'https://www.youtube.com/@easyspanish/videos', 'dashboard'],
  ['the subscriptions feed', 'https://www.youtube.com/feed/subscriptions', 'dashboard'],
  ['a playlist page', 'https://www.youtube.com/playlist?list=PLabc123', 'dashboard'],
  ['the home feed at the bare domain', 'https://youtube.com/', 'dashboard'],
  ['a single Short', 'https://www.youtube.com/shorts/abc123XYZ', null],
  ['an embedded player on someone else’s site', 'https://www.youtube.com/embed/dQw4w9WgXcQ', null],
  ['the popped-out live chat', 'https://www.youtube.com/live_chat?v=dQw4w9WgXcQ&is_popout=1', null],
  ['a live stream reached by its live link', 'https://www.youtube.com/live/jfKfPfyJRdk', null],
  ['YouTube Music', 'https://music.youtube.com/watch?v=dQw4w9WgXcQ', null],
  ['YouTube Studio', 'https://studio.youtube.com/channel/UCLA_DiR1FfKNvjuUpBHmylQ/videos', null],
  ['the mobile site', 'https://m.youtube.com/watch?v=dQw4w9WgXcQ', null],
  ['somebody else’s site entirely', 'https://example.com/watch?v=dQw4w9WgXcQ', null],
]

// The pages that mount something. These are the rows where "off" is visible to a person,
// so they carry the weight of AC-98's "clears every surface" and "leaves no stylesheet".
const MOUNTING_PAGES = PAGES.filter(([, , surface]) => surface !== null)

describe('while SayAgain is on, nothing about the page has changed (AC-97, FR41)', () => {
  it.each(PAGES)('%s still gets the surface it always got', (_what, url, surfaceWhenOn) => {
    expect(targetSurface(url, true)).toBe(surfaceWhenOn)
  })

  it.each(PAGES)('%s is decided exactly as the router decides it', (_what, url) => {
    // The gate is a wrapper, not a second routing table. If the two ever disagree, one of
    // them is a rule nobody wrote down — and the user meets it as "the strip appears on a
    // page it never used to" or "the deck tab vanished from search results".
    expect(targetSurface(url, true)).toBe(surfaceFor(url))
  })
})

describe('while SayAgain is off, every page gets nothing (AC-98)', () => {
  it.each(PAGES)('%s shows no SayAgain UI at all', (_what, url) => {
    expect(targetSurface(url, false)).toBeNull()
  })

  it.each(MOUNTING_PAGES)('%s — the page that WOULD have mounted — mounts nothing', (_what, url) => {
    // Stated twice on purpose. The rows above pass trivially for the pages that were
    // already `null`; only these carry the criterion, so they are named in their own test
    // and would fail loudly rather than hide inside a mostly-green table.
    expect(surfaceFor(url)).not.toBeNull()
    expect(targetSurface(url, false)).toBeNull()
  })

  it('the answer is null, not undefined — "nothing" has one spelling', () => {
    // The caller compares this against what is currently mounted. `undefined` where `null`
    // is expected turns a strict comparison into a permanent "these differ", which is a
    // remount on every navigation — the flicker AC-98 is trying to avoid.
    expect(targetSurface('https://www.youtube.com/watch?v=dQw4w9WgXcQ', false)).toBe(null)
    expect(targetSurface('https://www.youtube.com/', false)).toBe(null)
  })
})

describe('the flag decides, whatever the page was doing before (AC-98)', () => {
  // AC-98's real content: a tab that was navigated several times while SayAgain was off
  // gets the surface its CURRENT address deserves when it comes back on. The predicate has
  // no memory to be stale, and the way to prove that is to ask it the same questions in a
  // different order and get the same answers.

  it('a watch page turned off and on again is a watch page, not whatever came before', () => {
    const watchUrl = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'
    expect(targetSurface(watchUrl, true)).toBe('watch')
    expect(targetSurface(watchUrl, false)).toBeNull()
    expect(targetSurface(watchUrl, true)).toBe('watch')
  })

  it('browsing while off and landing on the home page comes back as the deck tab, not the strip', () => {
    // The exact journey AC-98 describes: off on a watch page, then home, a search, three
    // channels, then on again.
    expect(targetSurface('https://www.youtube.com/watch?v=dQw4w9WgXcQ', false)).toBeNull()
    expect(targetSurface('https://www.youtube.com/', false)).toBeNull()
    expect(targetSurface('https://www.youtube.com/results?search_query=spanish+lesson', false)).toBeNull()
    expect(targetSurface('https://www.youtube.com/@easyspanish/videos', false)).toBeNull()

    expect(targetSurface('https://www.youtube.com/@easyspanish/videos', true)).toBe('dashboard')
  })

  it('coming back on inside a Short still shows nothing — the flip is invisible there', () => {
    // AC-98's quiet half: on a page that never had a surface, both states look identical,
    // and that is correct rather than a missed mount.
    expect(targetSurface('https://www.youtube.com/shorts/abc123XYZ', false)).toBeNull()
    expect(targetSurface('https://www.youtube.com/shorts/abc123XYZ', true)).toBeNull()
  })
})

// ── An address it cannot make sense of must cost nothing ───────────────────────
// The gate is asked this question on every navigation, before anything is mounted, and now
// in two states instead of one. If the answer can be an exception rather than a value, one
// odd address takes the whole mount down — no strip, no deck, no capture — on a page that
// looks perfectly normal, and the only trace is a line in a console nobody opens.
const UNUSABLE_ADDRESSES: Array<[what: string, url: string]> = [
  ['plain text that is not an address at all', 'not a url'],
  ['an empty string', ''],
  ['a bare path with no scheme or host', '/watch?v=dQw4w9WgXcQ'],
  ['a host with no scheme', 'www.youtube.com/watch?v=dQw4w9WgXcQ'],
  ['a scheme with nothing after it', 'https://'],
]

describe('an address it cannot parse yields no surface in either state, never an exception', () => {
  it.each(UNUSABLE_ADDRESSES)('%s, while on', (_what, url) => {
    expect(() => targetSurface(url, true)).not.toThrow()
    expect(targetSurface(url, true)).toBeNull()
  })

  it.each(UNUSABLE_ADDRESSES)('%s, while off', (_what, url) => {
    expect(() => targetSurface(url, false)).not.toThrow()
    expect(targetSurface(url, false)).toBeNull()
  })
})
