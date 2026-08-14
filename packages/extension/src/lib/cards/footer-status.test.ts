// The cards-panel footer's priority order (Story 5.3 + DD-41/B4).
//
// Written after review, and the review finding is the reason this file exists at all.
// B4's signal — "your cards are on this device and not in the cloud" — was appended to
// the THIRD branch of the order, below `limit` and below `subtitles`. So the person it
// was written for could not see it: anyone watching a video without captions got "No
// subtitles here" instead, and anyone at the free cap got "100/100" instead — and the
// person most likely to have an upload refused is the person with the most cards, which
// is exactly the one the `limit` branch silenced. The only coverage was an e2e that fed
// the panel a transcript first so the right line became reachable at all.
//
// So the order is asserted here, on the function that owns it, in the combinations that
// actually occur rather than the one favourable one.
import { describe, it, expect } from 'vitest'
import { deriveFooterStatus } from './footer-status'

describe('deriveFooterStatus — a failed card upload outranks everything (B4)', () => {
  it('shows the server-problem line on a video with NO transcript', async () => {
    // The commonest shape of the bug. The user signs in on a music video with no
    // captions, the upload is refused, and the old order answered "No subtitles here" —
    // true, irrelevant, and it hid the one thing they needed to know.
    expect(deriveFooterStatus({ uploadFailed: true, atLimit: false, noSubtitles: true })).toBe(
      'server-problem',
    )
  })

  it('shows the server-problem line to a user who is AT the card limit', async () => {
    // The sharpest one. A hundred cards is both the reason the upload is big enough to
    // be refused and the reason the old order answered "100/100" — so the single user
    // most exposed to DW-147 was the single user guaranteed not to be told.
    expect(deriveFooterStatus({ uploadFailed: true, atLimit: true })).toBe('server-problem')
  })

  it('shows it at the limit AND with no transcript AND offline — every competitor at once', async () => {
    expect(
      deriveFooterStatus({
        uploadFailed: true,
        atLimit: true,
        noSubtitles: true,
        serverProblem: true,
        offline: true,
        signedIn: true,
      }),
    ).toBe('server-problem')
  })

  it('says nothing while no upload has failed — the flag is the only thing that raises it', async () => {
    // The other half of the fix, and the reason the input is called `uploadFailed` and
    // not `uploadPending`: an upload that is merely in flight must not put a "Server
    // problem" line in front of somebody whose sign-in is working perfectly.
    expect(deriveFooterStatus({ uploadFailed: false, atLimit: false })).toBe('auto')
  })
})

describe('deriveFooterStatus — the rest of the order is unchanged (Story 5.3)', () => {
  it('the limit wins over no-subtitles', async () => {
    expect(deriveFooterStatus({ uploadFailed: false, atLimit: true, noSubtitles: true })).toBe(
      'limit',
    )
  })

  it('no-subtitles wins over a 503 and over being offline', async () => {
    expect(
      deriveFooterStatus({
        uploadFailed: false,
        atLimit: false,
        noSubtitles: true,
        serverProblem: true,
        offline: true,
      }),
    ).toBe('subtitles')
  })

  it("the translate path's own 503 still shows its own line", async () => {
    // Story 5.3's signal keeps its own meaning and its own position. It is not the same
    // news as a failed card upload, even though Lev chose the same wording for both.
    expect(deriveFooterStatus({ uploadFailed: false, atLimit: false, serverProblem: true })).toBe(
      'server-problem',
    )
  })

  it('offline reads differently for a signed-in user and an anonymous one', async () => {
    // A signed-in user's cards WILL sync when the connection returns ("Not synced"); an
    // anonymous user's never will, so the same words would be a lie.
    expect(
      deriveFooterStatus({ uploadFailed: false, atLimit: false, offline: true, signedIn: true }),
    ).toBe('offline')
    expect(
      deriveFooterStatus({ uploadFailed: false, atLimit: false, offline: true, signedIn: false }),
    ).toBe('offline-anon')
  })

  it('with nothing wrong it falls through to the plain card count', async () => {
    expect(
      deriveFooterStatus({
        uploadFailed: false,
        atLimit: false,
        noSubtitles: false,
        serverProblem: false,
        offline: false,
        signedIn: true,
      }),
    ).toBe('auto')
  })
})

describe('deriveFooterStatus — the dashboard passes fewer signals (Story 9.2)', () => {
  it('off the watch page there is no transcript and no connectivity signal, and that is not "false alarm"', async () => {
    // The dashboard has no video, so "no subtitles here" is meaningless there and the
    // input is simply absent. Absent must behave as "this surface cannot say", never as
    // a reason to fall into a different branch.
    expect(deriveFooterStatus({ uploadFailed: true, atLimit: false })).toBe('server-problem')
    expect(deriveFooterStatus({ uploadFailed: false, atLimit: true })).toBe('limit')
    expect(deriveFooterStatus({ uploadFailed: false, atLimit: false })).toBe('auto')
  })
})
