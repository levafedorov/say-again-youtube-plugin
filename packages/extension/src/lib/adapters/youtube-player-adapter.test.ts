import { describe, it, expect } from 'vitest'
import { YouTubePlayerAdapter, watchNavigationEndpoint } from './youtube-player-adapter'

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
