import { computed, onScopeDispose, ref, watch, type ComputedRef } from 'vue'
import type { Rating } from '@say-again/shared'
import { useReviewStore } from '../../stores/review'
import { dueCards } from './review-queue'
import type { usePhrasesStore } from '../../stores/phrases'
import { trackError } from '../analytics/track'
import { playerFailureCode } from './player-failure-code'

// ─────────────────────────────────────────────────────────────────────────────
// The ONE implementation of the review-session wiring (Epic 12, Stories 12.2 and
// 12.4): the due-count badge and its clock, the card mapped into the sheet's shape,
// open / start / rate, and the player's per-card availability verdict. Both
// containers — the watch App and the DashboardApp — consume this seam, so the two
// surfaces cannot drift (single enforcement boundary; a fix to the review flow
// reaches BOTH places the panel can be opened from). Behavior is lifted verbatim
// from the two apps; only the host container changed.
//
// The STORE still owns the session itself (phase, queue, ratings — stores/review.ts).
// What lives here is everything the store deliberately does not know: which card list
// the session runs over (the app's phrases store), what "now" is, and how the sheet
// and its player are wired.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * How often "now" is re-stamped for the due calculation. A frozen "now" would leave a
 * card saved after mount — or one whose interval elapsed while the panel sat open —
 * permanently absent from the badge. Slow on purpose: the badge is ambient, not a clock.
 */
const REVIEW_TICK_MS = 30_000

// The sheet's two presentational contracts, mirrored here rather than imported from
// ReviewSheet.vue: the project type-checks with plain `tsc`, whose `*.vue` shim exposes
// only a component default export, so a .ts module cannot name a type declared inside an
// SFC. Keep these in step with ReviewSheet.vue's `ReviewSheetCard` / `ReviewSheetPhase`.

/** Only the fields the sheet displays — keeps this seam off the storage types. */
export interface ReviewSheetCard {
  id: string
  phrase_text: string
  translation: string | null
  video_id: string
  video_title: string
  timestamp_seconds: number
  /** Spoken end of the phrase, when it was known at capture; null otherwise (T-66). */
  phrase_end_seconds: number | null
}

export type ReviewSheetPhase = 'start' | 'caughtUp' | 'card' | 'summary'

export interface ReviewSession {
  /** The session store itself — the sheet reads its phase/queue/tally straight off it. */
  store: ReturnType<typeof useReviewStore>
  /** Cards due right now across the WHOLE collection — the header badge (AC-91). */
  dueCount: ComputedRef<number>
  /**
   * Whether the review launcher is offered at all. A learner with NO saved cards has
   * nothing to review, and "All caught up — nothing is due right now" would be nonsense
   * to them: they have never saved anything. The brain button appears with the first
   * saved card (AC-91 assumes a collection to review).
   */
  reviewAvailable: ComputedRef<boolean>
  /** The store's phase mapped onto the sheet's four visual phases. */
  sheetPhase: ComputedRef<ReviewSheetPhase>
  /** The current card in the sheet's presentational shape, or null between cards. */
  sheetCard: ComputedRef<ReviewSheetCard | null>
  /** Whether the card can offer a player at all right now (DD-27, AC-18). */
  mediaAvailable: ComputedRef<boolean>
  /** Open the review surface over the CURRENT cards (the brain button). */
  open: () => void
  /** Begin the session the start screen was configured for. */
  start: () => void
  /** Apply a rating to the card on screen. */
  rate: (rating: Rating) => Promise<void>
  /** ReviewPlayer's `unavailable` — drop this card to text only (DD-27). */
  onPlayerUnavailable: (reason: string) => void
}

export function useReviewSession(deps: {
  phrasesStore: ReturnType<typeof usePhrasesStore>
  /**
   * Called once each time a session opens. The watch page uses it to pause the host
   * page's video so the learner never hears two soundtracks at once (AC-95); the
   * dashboard omits it, because there is no video on a home/search/channel page.
   */
  onOpen?: () => void
}): ReviewSession {
  const { phrasesStore } = deps
  const store = useReviewStore()

  // "Now" for the due calculation. Re-stamped when the sheet is opened (so the badge,
  // the due list and the start screen cannot disagree) AND on a slow tick (see
  // REVIEW_TICK_MS). Armed here rather than in onMounted so the composable owns its
  // own lifecycle end to end — onScopeDispose retires it with the host component.
  const now = ref(new Date())
  const tickTimer = setInterval(() => {
    now.value = new Date()
  }, REVIEW_TICK_MS)
  onScopeDispose(() => clearInterval(tickTimer))

  // The badge counts what is due across the WHOLE collection, not the filtered view —
  // "this video only" is a browsing filter, not a scope for the learning loop.
  const dueCount = computed(() => {
    // Touch the tick so the count also refreshes on its own as intervals elapse; the
    // actual comparison uses a fresh Date so a card saved a moment ago counts at once.
    void now.value
    return dueCards(phrasesStore.cards, new Date()).length
  })

  // Nothing saved yet → no review launcher (see the interface note): the empty deck's
  // onboarding hint is the whole story a brand-new user should get.
  const reviewAvailable = computed(() => phrasesStore.count > 0)

  const sheetPhase = computed<ReviewSheetPhase>(() =>
    store.phase === 'closed' ? 'start' : (store.phase as ReviewSheetPhase),
  )

  const sheetCard = computed<ReviewSheetCard | null>(() => {
    const card = store.currentCard
    if (!card) return null
    return {
      id: card.id,
      phrase_text: card.phrase_text,
      translation: card.translation,
      video_id: card.video_id,
      video_title: card.video_title,
      timestamp_seconds: card.timestamp_seconds,
      phrase_end_seconds: card.phrase_end_seconds ?? null,
    }
  })

  // Opening reads the CURRENT cards so the due count is never stale.
  function open() {
    now.value = new Date()
    store.openReview(phrasesStore.cards, now.value)
  }

  function start() {
    store.start(phrasesStore.cards, new Date())
  }

  async function rate(rating: Rating) {
    await store.rate(rating, new Date())
  }

  // ---- Story 12.4: the review card's own player ------------------------------------
  // The player is OFFERED, never assumed (DD-27): the moment the relay or the embed says
  // it cannot play, the card drops to text only and the session carries on.
  const playerFailed = ref(false)

  function onPlayerUnavailable(reason: string) {
    playerFailed.value = true
    console.info('[SayAgain] review player unavailable:', reason)
    // SRS §4.19 (`error_occurred`) — the card has just dropped to text only: the learner sees the phrase and
    // its translation but cannot hear it, which is most of what review is for.
    //
    // The reason is TRANSLATED into a code, never carried. `error_occurred` admits one
    // property, and this string is the one field on this path that could hold a URL —
    // `player-error-${code}` is assembled from a number an embed we do not control gave
    // us. So the distinction survives (a video whose owner forbids embedding is not the
    // same failure as an unreachable relay) while the text stops here. A reason the
    // mapping has never seen falls to `review_player_unavailable`, the floor of the
    // closed list, rather than being forced into the nearest named code.
    trackError(playerFailureCode(reason))
  }

  // Each card gets a fresh verdict — one dead video must not condemn the next card.
  watch(
    () => store.currentCard?.id,
    () => {
      playerFailed.value = false
    },
  )

  const mediaAvailable = computed(() => !playerFailed.value && !!sheetCard.value?.video_id)

  // While a session is running the host page's own video is paused, so the learner never
  // hears two soundtracks at once (AC-95). It is deliberately NOT resumed afterwards —
  // opening review is a decision to stop watching. The dashboard passes no onOpen (no
  // video there), which is the ONE difference between the two surfaces.
  watch(
    () => store.open,
    (isOpen) => {
      if (isOpen) deps.onOpen?.()
    },
  )

  return {
    store,
    dueCount,
    reviewAvailable,
    sheetPhase,
    sheetCard,
    mediaAvailable,
    open,
    start,
    rate,
    onPlayerUnavailable,
  }
}
