// Why the review card lost its player, as one code from the closed list (SRS §4.19, DD-32).
//
// A pure function on purpose, and in its own module on purpose: this is the one part of
// the review player's failure path a unit test can reach, and putting it inside the
// composable would have buried it behind a Vue effect scope.
//
// WHAT THIS REPLACES, AND WHY IT HAD TO. This was first specified as counting the failure
// "with its existing reason string, which is already an enum". Neither half of that was
// true. `error_occurred` admits exactly one property — `code` — so a reason could not
// travel beside it; and the reason is not an enum, because `player-error-${event.code}`
// is built by string concatenation from a number an embed we do not control handed us.
// Mapping the reason onto codes keeps the distinction and lets the string die here,
// which is where it has to die: it is the one field on this path that could carry a
// URL, and today's `giveUp('player-error-…')` is assembled from third-party input.
import type { AnalyticsErrorCode } from '@say-again/shared'

/**
 * The player-error codes that mean "the owner of this video will not let it play here".
 *
 * 101 and 150 are YouTube's documented embedding refusals; 152 and 153 are the
 * undocumented ones the DD-27 spike measured (embedded inside youtube.com, and inside an
 * extension page). They are kept apart from every other error because they are not a
 * fault: nothing is broken, the video simply may not be embedded, and a rate that rises
 * here says something about the videos people save rather than about our player.
 *
 * `embedded-player.ts` treats 2, 5, 100 and `bridge` as fatal too, but those are a
 * broken parameter, a broken HTML5 player, a missing/private video and our own relay
 * bridge — all of them "something went wrong", which is `review_player_error`.
 */
const EMBED_REFUSED_PLAYER_CODES = new Set(['101', '150', '152', '153'])

const PLAYER_ERROR_PREFIX = 'player-error-'

/**
 * Maps a `ReviewPlayer` `unavailable` reason onto the code that gets counted.
 *
 * An unrecognised reason returns `review_player_unavailable` rather than being forced
 * into the nearest named code. That is the floor of the closed list and it is
 * deliberate: the day somebody adds a sixth reason and forgets this file, the number
 * moves somewhere visible instead of quietly inflating one of the five.
 */
export function playerFailureCode(reason: string): AnalyticsErrorCode {
  if (reason === 'offline') return 'review_player_offline'
  if (reason === 'timeout') return 'review_player_timeout'
  if (reason === 'relay-misconfigured') return 'review_player_relay_unreachable'
  if (reason.startsWith(PLAYER_ERROR_PREFIX)) {
    const code = reason.slice(PLAYER_ERROR_PREFIX.length)
    return EMBED_REFUSED_PLAYER_CODES.has(code)
      ? 'review_player_embed_refused'
      : 'review_player_error'
  }
  return 'review_player_unavailable'
}
