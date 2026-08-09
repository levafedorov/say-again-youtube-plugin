import type { SupportedLanguageCode, ErrorCode } from '@say-again/shared'
import type { StoredCard } from '../storage/card'
import type { RetryEntry, TranslationRetryState } from '../storage/translation-retry-repository'
import type { TranslateMessageResponse } from '../messaging/translate-message'

// Exponential backoff constants (AC 4 / T-34).
// BASE matches the alarm period (1 min) so the first retry fires on the next
// wake-up. MAX caps at 1 hour; MAX_ATTEMPTS prevents indefinite hammering on
// a persistent outage (card stays `pending` after exhaustion rather than
// surfacing a new "failed" state — T-34).
export const BASE_BACKOFF_MS = 60_000
export const MAX_BACKOFF_MS = 3_600_000
export const MAX_ATTEMPTS = 6

// Failure codes that will NEVER succeed on retry with the same card input — e.g.
// a too-long phrase or an unsupported `translation_lang` (which round-trips as
// `validation_failed`). Retrying these just burns the attempt budget pointlessly,
// so we park the card at the cap instead of backing it off. Transient codes
// (`translation_unavailable`/`service_unavailable`/`internal`/`network_error`)
// are NOT here — those are the real outage case the backoff exists for (AC 4).
// No new "failed" status is introduced (T-34); the card stays `pending`.
const NON_RETRYABLE_CODES = new Set<ErrorCode | 'network_error'>([
  'validation_failed',
  'unauthenticated',
  'not_found',
  'limit_reached',
])

// Pure — no side-effect inside the fn; all output is the return value.
export function backoff(attempts: number): number {
  return Math.min(BASE_BACKOFF_MS * Math.pow(2, attempts - 1), MAX_BACKOFF_MS)
}

export interface RetryPassDeps {
  getPendingCards: () => Promise<StoredCard[]>
  requestTranslation: (req: {
    text: string
    targetLang: SupportedLanguageCode
  }) => Promise<TranslateMessageResponse>
  updateCard: (id: string, patch: Partial<StoredCard>) => Promise<void>
  getRetryState: () => Promise<TranslationRetryState>
  setRetryState: (state: TranslationRetryState) => Promise<void>
  now: () => number
}

// Pure-ish retry pass: reads pending cards and bookkeeping from storage (AC 5 —
// the queue is derived from storage, never from surviving in-memory state), retries
// each eligible card, and writes back the updated bookkeeping. Calling `updateCard`
// AFTER the network round-trip (not before) is what prevents the cross-context
// write race from dropping concurrently-added cards (AC 8, T-33).
export async function runRetryPass(deps: RetryPassDeps): Promise<{ pendingRemaining: number }> {
  const pendingCards = await deps.getPendingCards()
  const retryState = await deps.getRetryState()
  const nowMs = deps.now()

  // Reconcile: drop bookkeeping entries whose card is no longer pending
  // (succeeded, deleted, or changed status) — prevents unbounded growth (AC 10).
  const pendingIds = new Set(pendingCards.map((c) => c.id))
  const nextState: TranslationRetryState = {}
  for (const [id, entry] of Object.entries(retryState)) {
    if (pendingIds.has(id)) nextState[id] = entry
  }

  const successIds = new Set<string>()

  // What THIS pass decided, kept apart from the snapshot it decided against (DW-52).
  // `nextState` above is the pass's working view — the snapshot, pruned — and it is what the
  // per-card decisions below are made against. These two are the pass's own edits to it, and
  // they are what actually gets written at the end. See the merge below for why the difference
  // matters.
  const wroteEntry = new Map<string, RetryEntry>()
  const droppedEntry = new Set<string>()

  for (const card of pendingCards) {
    // AC 7: no target language → skip (Story 2.4 resolves the null case).
    if (card.translation_lang === null) continue

    const entry = nextState[card.id] ?? { attempts: 0, nextAttemptAt: 0 }

    // At attempt cap: leave pending but stop retrying (T-34).
    if (entry.attempts >= MAX_ATTEMPTS) continue

    // Not yet due: skip this pass but remain eligible for the next wake-up.
    if (entry.nextAttemptAt > nowMs) continue

    // Per-card try/catch: a thrown storage write (e.g. `updateCard` on a full
    // quota) on ONE card must not abort the whole pass and discard every other
    // card's updated bookkeeping below `setRetryState`. Log and move on — the
    // card stays pending and is retried next pass.
    try {
      const result = await deps.requestTranslation({
        text: card.phrase_text,
        targetLang: card.translation_lang as SupportedLanguageCode,
      })

      if (result.ok) {
        // Success: patch the card (fresh read-modify-write inside updateCard — AC 8)
        // and remove the bookkeeping entry (AC 10).
        await deps.updateCard(card.id, {
          translation: result.translation,
          translation_status: 'done',
          translation_lang: card.translation_lang,
        })
        delete nextState[card.id]
        droppedEntry.add(card.id)
        successIds.add(card.id)
      } else if (NON_RETRYABLE_CODES.has(result.code)) {
        // Non-retryable failure: park at the cap so it's skipped on every future
        // pass and the alarm can quiesce — no point spending the backoff budget
        // on a request that can never succeed (card stays `pending`, T-34).
        nextState[card.id] = { attempts: MAX_ATTEMPTS, nextAttemptAt: nowMs }
        wroteEntry.set(card.id, nextState[card.id])
      } else {
        // Transient failure: increment attempts and advance next-due time.
        const newAttempts = entry.attempts + 1
        nextState[card.id] = {
          attempts: newAttempts,
          nextAttemptAt: nowMs + backoff(newAttempts),
        }
        wroteEntry.set(card.id, nextState[card.id])
      }
    } catch (err) {
      console.error('[SayAgain] retry for card failed', card.id, err)
    }
  }

  // THE WRITE IS A MERGE, NOT A REPLACEMENT (DW-52), and this is the line that keeps the manual
  // Retry button honest. The pass builds its picture of the bookkeeping when it STARTS and
  // finishes some seconds later, with a network round-trip per card in between. Writing that
  // whole picture back at the end silently undoes anything that touched the map meanwhile — and
  // there is exactly such a writer: `clearRetryEntry`, the manual Retry button's reset. A person
  // whose card had burned all six automatic attempts presses Retry while a pass happens to be in
  // the air; the reset is written, and this line used to put the exhausted entry straight back,
  // so the next pass skipped the card as "out of attempts" and the button looked broken for ever.
  //
  // So the state is re-read here and only THIS pass's own edits are laid on top: the entries it
  // wrote for the cards it actually attempted, and the removals for the ones that succeeded.
  // Everything else is taken from whatever is in storage now rather than from the snapshot. The
  // pruning of entries whose card is no longer pending (AC 10) is applied to that fresh read, so
  // the map still cannot grow without bound.
  //
  // The pass's own edits win over the fresh read where both have an opinion, and that is the
  // right way round: an attempt this pass genuinely made is newer than the count that was in
  // storage when it began. The only case it costs anything is Retry pressed on the very card the
  // pass is attempting in that instant — and that card is by definition not the stuck one the
  // button is offered for, and it is retried on the next pass regardless.
  const storedNow = await deps.getRetryState()
  const merged: TranslationRetryState = {}
  for (const [id, entry] of Object.entries(storedNow)) {
    if (pendingIds.has(id) && !droppedEntry.has(id)) merged[id] = entry
  }
  for (const [id, entry] of wroteEntry) merged[id] = entry

  await deps.setRetryState(merged)

  // Count cards still eligible for future retries so the caller can manage the
  // alarm cadence (AC 9): stop when nothing is left to retry. Read off the map that was
  // actually written, so a card whose backoff someone reset mid-pass counts as work to do and
  // the alarm stays armed for it.
  const pendingRemaining = pendingCards.filter((c) => {
    if (c.translation_lang === null) return false
    if (successIds.has(c.id)) return false
    const entry = merged[c.id] ?? { attempts: 0 }
    return entry.attempts < MAX_ATTEMPTS
  }).length

  return { pendingRemaining }
}
