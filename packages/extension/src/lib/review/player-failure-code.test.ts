// Why the review card lost its player, as one code from the closed list (SRS §4.19, `error_occurred`).
//
// The mapping exists as a pure function precisely so it can be tested, and it was the one
// piece of A2 that shipped without a test. It deserves one for two reasons that are not
// about tidiness:
//
//   * A wrong mapping is INVISIBLE. Every branch returns a legal member of the closed
//     list, so nothing downstream complains — the numbers simply describe the wrong
//     failure, and "videos whose owner forbids embedding" and "our relay is unreachable"
//     are the two the product would act on most differently.
//   * The reason string is assembled by concatenation from a number a third-party embed
//     handed us (`player-error-${code}`), so this function is the seam where that string
//     dies. A branch that let it through would be the one place on this path a URL could
//     reach the wire.
import { describe, it, expect } from 'vitest'
import { ANALYTICS_ERROR_CODES } from '@say-again/shared'
import { playerFailureCode } from './player-failure-code'

// The exact strings `ReviewPlayer.vue` emits: `giveUp('timeout')`,
// `emit('unavailable', 'offline')`, `emit('unavailable', 'relay-misconfigured')` and
// `giveUp(`player-error-${event.code}`)`.
describe('playerFailureCode — one code per reason (SRS §4.19, `error_occurred`)', () => {
  it('tells the three named failures apart', () => {
    expect(playerFailureCode('offline')).toBe('review_player_offline')
    expect(playerFailureCode('timeout')).toBe('review_player_timeout')
    expect(playerFailureCode('relay-misconfigured')).toBe('review_player_relay_unreachable')
  })

  it.each(['101', '150', '152', '153'])(
    'reads player error %s as the video owner refusing to be embedded',
    (code) => {
      // Nothing is broken on our side here, and a rate that rises says something about
      // the videos people save rather than about our player. Folding these in with the
      // rest would bury the one code we could not act on inside the ones we could.
      expect(playerFailureCode(`player-error-${code}`)).toBe('review_player_embed_refused')
    },
  )

  it.each(['2', '5', '100', 'bridge', '999'])(
    'reads player error %s as something going wrong, which it is',
    (code) => {
      // A broken parameter, a broken HTML5 player, a missing or private video and our own
      // relay bridge are all "it went wrong" — ours to look at, unlike an embed refusal.
      expect(playerFailureCode(`player-error-${code}`)).toBe('review_player_error')
    },
  )

  it('falls to the floor of the list for a reason it has never seen', () => {
    // The day somebody adds a sixth reason and forgets this file, the number must move
    // somewhere visible instead of quietly inflating one of the five named codes.
    expect(playerFailureCode('some-new-reason')).toBe('review_player_unavailable')
    expect(playerFailureCode('')).toBe('review_player_unavailable')
  })

  it('never returns anything outside the closed list', () => {
    // A value the allowlist does not know is not a mislabelled event — it is an event
    // with NO code at all, because the enum check drops the property and leaves the rest.
    const reasons = [
      'offline',
      'timeout',
      'relay-misconfigured',
      'player-error-101',
      'player-error-2',
      'player-error-',
      'player-error-<script>',
      'nonsense',
      '',
    ]
    for (const reason of reasons) {
      expect(ANALYTICS_ERROR_CODES).toContain(playerFailureCode(reason))
    }
  })

  it('lets nothing from the reason string travel with the code', () => {
    // The reason is the one field on this path that could carry a URL — it is built by
    // concatenation from an embed we do not control. The code must be a fixed literal,
    // not the string with a prefix swapped.
    const code = playerFailureCode('player-error-101?v=dQw4w9WgXcQ')
    expect(code).not.toContain('dQw4w9WgXcQ')
    expect(ANALYTICS_ERROR_CODES).toContain(code)
  })
})
