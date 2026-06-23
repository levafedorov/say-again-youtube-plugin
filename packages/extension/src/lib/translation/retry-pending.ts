import type { SupportedLanguageCode, ErrorCode } from '@say-again/shared'
import type { StoredCard } from '../storage/card'
import type { TranslationRetryState } from '../storage/translation-retry-repository'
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
        successIds.add(card.id)
      } else if (NON_RETRYABLE_CODES.has(result.code)) {
        // Non-retryable failure: park at the cap so it's skipped on every future
        // pass and the alarm can quiesce — no point spending the backoff budget
        // on a request that can never succeed (card stays `pending`, T-34).
        nextState[card.id] = { attempts: MAX_ATTEMPTS, nextAttemptAt: nowMs }
      } else {
        // Transient failure: increment attempts and advance next-due time.
        const newAttempts = entry.attempts + 1
        nextState[card.id] = {
          attempts: newAttempts,
          nextAttemptAt: nowMs + backoff(newAttempts),
        }
      }
    } catch (err) {
      console.error('[SayAgain] retry for card failed', card.id, err)
    }
  }

  await deps.setRetryState(nextState)

  // Count cards still eligible for future retries so the caller can manage the
  // alarm cadence (AC 9): stop when nothing is left to retry.
  const pendingRemaining = pendingCards.filter((c) => {
    if (c.translation_lang === null) return false
    if (successIds.has(c.id)) return false
    const entry = nextState[c.id] ?? { attempts: 0 }
    return entry.attempts < MAX_ATTEMPTS
  }).length

  return { pendingRemaining }
}
