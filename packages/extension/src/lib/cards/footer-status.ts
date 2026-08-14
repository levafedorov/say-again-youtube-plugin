// The cards-panel footer status line, in ONE place (Story 5.3 + DD-41/B4).
//
// It used to be a computed written out twice — once in `content/App.vue` (the watch
// page) and once in `content/DashboardApp.vue` — with the two already disagreeing about
// what fed the "server problem" line. A priority order is exactly the kind of rule that
// must not exist twice: appending a new condition to one copy and not the other is
// invisible in review and invisible on screen until the wrong two things are true at
// once. Same seam, same reason, as `use-account-actions.ts` (Story 9.2).
//
// It is a plain function of plain booleans rather than a composable, so it can be
// tested for what it actually is — an ordering — without mounting a Vue app, a player,
// a store or a browser.
import type { FooterStatus } from '../../components/redesign/CardsPanel.vue'

export interface FooterStatusInput {
  /** The sign-in upload of this device's cards was REFUSED, so the cards are on the
   *  device and not in the cloud (DD-41 / B4). Not "an upload is in flight" — see
   *  `merged-accounts-repository.ts` for why those are two different facts. */
  uploadFailed: boolean
  /** The effective card cap is reached (subscription-aware). */
  atLimit: boolean
  /** This video is known to have no transcript. Left out on surfaces where the
   *  question is meaningless (the dashboard has no video). */
  noSubtitles?: boolean
  /** A 503 from the backend on the translate path (Story 5.3). */
  serverProblem?: boolean
  /** No connectivity. */
  offline?: boolean
  /** Only consulted for the offline wording. */
  signedIn?: boolean
}

/**
 * The FIXED priority: upload-failed → limit → no-subtitles → server-problem → offline,
 * falling back to the plain card count.
 *
 * Why upload-failed goes FIRST, above `limit`, and this is the whole point of the
 * ordering rather than a detail of it. The person most likely to have an upload
 * refused is the person with the most cards — which is precisely the person the
 * `limit` branch would otherwise silence, and the `subtitles` branch silences anyone
 * watching a video with no captions, which is most of the reasons the panel is open at
 * all. Put anywhere but first, the one line that says "your cards are not in the cloud"
 * is unreachable in the cases that produce it.
 *
 * The cost, named so it is a choice: while cards are unsynced, someone at the cap does
 * not see the upgrade prompt. A permanent state (you are at 100 cards, you will still
 * be at 100 cards tomorrow) yields to a temporary one that needs action, and the prompt
 * comes back the moment the upload succeeds.
 */
export function deriveFooterStatus(input: FooterStatusInput): FooterStatus {
  if (input.uploadFailed) return 'server-problem'
  if (input.atLimit) return 'limit'
  // DW-71: the footer carries the SAME "No subtitles here" wording as the player
  // notice, so it tells the same lie in the same moment. Held back by the same term —
  // while a transcript may still land the footer falls through to the plain card
  // count, which claims nothing about the video. The caller decides when that is
  // known; this only orders it.
  if (input.noSubtitles) return 'subtitles'
  // 503 (backend reached but erroring) → "Server problem" (signed-in). Story 5.3's own
  // signal, kept as its own condition in its own position: it means the translation
  // path is erroring right now, which is not the same news as "your cards never
  // uploaded", even though both wear the same wording (Lev's call, DD-41).
  if (input.serverProblem) return 'server-problem'
  // No connectivity → signed-in "Not synced" (cards sync when back online); anonymous
  // "Offline" (an anon never syncs, so "Not synced" would mislead).
  if (input.offline) return input.signedIn ? 'offline' : 'offline-anon'
  return 'auto'
}
