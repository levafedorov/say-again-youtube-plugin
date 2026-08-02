import { describe, it, expect, vi, afterEach } from 'vitest'
import { YouTubePlayerAdapter, watchNavigationEndpoint } from './youtube-player-adapter'

// The landing watcher is timing over the live DOM and has its own unit tests; here we
// only care that the adapter OWNS the cancel handle it hands back, so it is replaced
// with a stub that reports which landing was armed and when it was retired.
const landOnMomentStub = vi.hoisted(() => vi.fn())
vi.mock('../navigation/land-on-moment', () => ({ landOnMoment: landOnMomentStub }))

// getSubtitleSelectableCss returns a plain string (no DOM), so it's unit-testable
// directly. Story 10.2 (DD-21): the selectable-caption rules must be scoped so they
// stop applying while an ad is showing, so native captions can't be selected/captured
// during an ad. The e2e ad-quiescence spec covers the JS guard end-to-end; this pins
// the CSS scope itself (the bare e2e fixtures have no base user-select:none to observe).
describe('YouTubePlayerAdapter.getSubtitleSelectableCss (ad scoping, DD-21)', () => {
  const css = new YouTubePlayerAdapter().getSubtitleSelectableCss()

  it('scopes the selectable rules to non-ad playback', () => {
    // Every selectable rule sits under a player-root selector that excludes the ad classes.
    expect(css).toContain(':not(.ad-showing):not(.ad-interrupting)')
    expect(css).toContain('user-select: text')
    expect(css).toContain('.ytp-caption-segment')
  })

  it('does not expose an un-scoped (ad-blind) selectable rule', () => {
    // No line makes captions selectable without the non-ad guard — otherwise the rule
    // would still apply during an ad. Assert every `user-select: text` line carries the guard.
    const selectableLines = css
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.includes('user-select: text'))
    expect(selectableLines.length).toBeGreaterThan(0)
    for (const line of selectableLines) {
      expect(line).toContain(':not(.ad-showing):not(.ad-interrupting)')
    }
  })
})

// Story 11.3 (DD-23): a cross-video deck jump asks YouTube's router to navigate
// in-page instead of reloading the tab. The endpoint is the contract with YouTube —
// build it wrong and the navigation is a silent no-op, so its shape is pinned here.
describe('watchNavigationEndpoint (in-page deck navigation, DD-23)', () => {
  it('carries the video id and a PATH-relative url, as YouTube’s own links do', () => {
    const ep = watchNavigationEndpoint('ABC123', 'https://www.youtube.com/watch?v=ABC123&t=42')

    expect(ep.watchEndpoint.videoId).toBe('ABC123')
    // Path + query only — YouTube's router builds its own absolute URL.
    expect(ep.commandMetadata.webCommandMetadata.url).toBe('/watch?v=ABC123&t=42')
    expect(ep.commandMetadata.webCommandMetadata.webPageType).toBe('WEB_PAGE_TYPE_WATCH')
  })

  it('passes an already-relative url through unchanged', () => {
    const ep = watchNavigationEndpoint('XYZ', '/watch?v=XYZ')
    expect(ep.commandMetadata.webCommandMetadata.url).toBe('/watch?v=XYZ')
  })

  it('does NOT claim a start time — YouTube ignores it on an in-page navigation', () => {
    // Verified live 2026-07-25: with startTimeSeconds set, the address bar gets `&t=`
    // but playback still begins at 0. The timestamp is applied by our own seek, so
    // advertising it here would imply a guarantee that does not exist.
    expect(ep2()).not.toHaveProperty('watchEndpoint.startTimeSeconds')
    function ep2() {
      return watchNavigationEndpoint('ABC123', 'https://www.youtube.com/watch?v=ABC123&t=42')
    }
  })
})

// A landing armed by a deck jump keeps polling for up to five minutes, because it has
// to be able to sit out a pre-roll ad (DD-23). That makes it something the adapter must
// OWN: a jump whose landing is never retired keeps a DOM poll alive long after the user
// has moved on, and every further jump adds another one. These pin the ownership.
describe('YouTubePlayerAdapter.navigateTo (one landing at a time, DD-23)', () => {
  // `environment: 'node'` — no DOM at all, so the watch page the adapter reads
  // (location, the player root, ytd-app, the media element) is stubbed by hand. The
  // router stub mirrors the one behaviour the adapter depends on: `yt-navigate` is
  // handled SYNCHRONOUSLY, so the URL already names the destination by the time
  // dispatchEvent returns.
  function fakeWatchPage(startId: string) {
    const page = { videoId: startId }
    const player = { classList: { contains: () => false } }
    const app = {
      dispatchEvent: (e: CustomEvent) => {
        page.videoId = e.detail.endpoint.watchEndpoint.videoId
        return true
      },
    }
    const video = {
      currentSrc: 'blob:previous-video',
      readyState: 1,
      duration: 600,
      currentTime: 0,
      paused: false,
      play: () => Promise.resolve(),
      pause: () => {},
    }
    vi.stubGlobal('location', {
      get href() {
        return `https://www.youtube.com/watch?v=${page.videoId}`
      },
    })
    vi.stubGlobal('document', {
      querySelector: (sel: string) => {
        if (sel === '#movie_player' || sel === '.html5-video-player') return player
        if (sel === 'ytd-app') return app
        if (sel === 'video') return video
        return null
      },
    })
    return page
  }

  afterEach(() => {
    vi.unstubAllGlobals()
    landOnMomentStub.mockReset()
  })

  it('retires the previous landing when a second deck jump starts', () => {
    // The user opens a card for video B, changes their mind while it is still loading
    // and opens a card for video C. Without this, B's watcher stays armed for five
    // minutes and grabs the user the next time they open B on their own.
    const cancelB = vi.fn()
    const cancelC = vi.fn()
    landOnMomentStub.mockReturnValueOnce(cancelB).mockReturnValueOnce(cancelC)
    const adapter = new YouTubePlayerAdapter()
    fakeWatchPage('AAA')

    adapter.navigateTo('https://www.youtube.com/watch?v=BBB', 120)
    expect(landOnMomentStub).toHaveBeenCalledTimes(1)
    expect(cancelB).not.toHaveBeenCalled()

    adapter.navigateTo('https://www.youtube.com/watch?v=CCC', 30)
    expect(cancelB).toHaveBeenCalledTimes(1)
    expect(landOnMomentStub).toHaveBeenCalledTimes(2)
    // The new jump's own landing is left running — it is the one the user asked for.
    expect(cancelC).not.toHaveBeenCalled()
  })

  it('retires a pending landing even when the next jump is a seek within one video', () => {
    // Landing on B is still pending when the user picks a card from the video they are
    // already watching. That seek is the newer intent, so B's watcher must go too —
    // hence the cancel happens before navigateTo's same-video early return.
    const cancelB = vi.fn()
    landOnMomentStub.mockReturnValueOnce(cancelB)
    const adapter = new YouTubePlayerAdapter()
    const page = fakeWatchPage('AAA')

    adapter.navigateTo('https://www.youtube.com/watch?v=BBB', 120)
    expect(page.videoId).toBe('BBB')

    adapter.navigateTo('https://www.youtube.com/watch?v=BBB', 300)
    expect(cancelB).toHaveBeenCalledTimes(1)
    // Same video: seek in place, no new landing armed.
    expect(landOnMomentStub).toHaveBeenCalledTimes(1)
  })

  // Switching SayAgain off at the toolbar (DD-31) is the second thing that can end a
  // jump early, and the first one that is not itself a jump. Without this the watcher
  // keeps polling while the extension is off and, when the ad finally ends, seeks the
  // video to the saved moment and pauses it — the extension moving the playhead after
  // the user switched it off.
  it('retires a pending landing when SayAgain is switched off', () => {
    const cancelB = vi.fn()
    landOnMomentStub.mockReturnValueOnce(cancelB)
    const adapter = new YouTubePlayerAdapter()
    fakeWatchPage('AAA')

    adapter.navigateTo('https://www.youtube.com/watch?v=BBB', 120)
    expect(cancelB).not.toHaveBeenCalled()

    adapter.cancelPendingLanding()
    expect(cancelB).toHaveBeenCalledTimes(1)
    // No new landing is armed by the cancel — switching off arms nothing.
    expect(landOnMomentStub).toHaveBeenCalledTimes(1)
  })

  it('cancelling twice, or with nothing pending, does nothing at all', () => {
    // The gate calls this on every switch-off, which a user can press repeatedly and
    // from a page that never made a deck jump. A throw here would take the rest of the
    // teardown (the page-level stylesheet removal) with it.
    const cancelB = vi.fn()
    landOnMomentStub.mockReturnValueOnce(cancelB)
    const adapter = new YouTubePlayerAdapter()
    fakeWatchPage('AAA')

    expect(() => adapter.cancelPendingLanding()).not.toThrow()

    adapter.navigateTo('https://www.youtube.com/watch?v=BBB', 120)
    adapter.cancelPendingLanding()
    adapter.cancelPendingLanding()
    expect(cancelB).toHaveBeenCalledTimes(1)
  })
})
