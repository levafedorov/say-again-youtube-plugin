import { describe, it, expect } from 'vitest'
import { YouTubePlayerAdapter } from './youtube-player-adapter'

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
