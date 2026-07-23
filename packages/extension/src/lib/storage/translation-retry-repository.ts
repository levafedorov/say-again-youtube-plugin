import { storage } from 'wxt/storage'

export interface RetryEntry {
  attempts: number
  nextAttemptAt: number // ms since epoch
}

// Map from card id → backoff bookkeeping. Kept SEPARATE from StoredCard so
// transient client-side state never pollutes the DD §6 cloud-upload schema (T-34).
// Persisted so backoff survives background-worker termination (AC 5, MV3 lifecycle).
export type TranslationRetryState = Record<string, RetryEntry>

const retryItem = storage.defineItem<TranslationRetryState>('local:translation-retry', {
  fallback: {},
  version: 1,
  migrations: {
    // v1 baseline; no migration steps yet.
  },
})

export function getRetryState(): Promise<TranslationRetryState> {
  return retryItem.getValue()
}

export function setRetryState(state: TranslationRetryState): Promise<void> {
  return retryItem.setValue(state)
}

// Reactively observe the backoff bookkeeping across contexts (the retry pass runs in
// the worker; the content sidebar watches to derive which cards have exhausted their
// retries → "Translation failed"). Returns an unwatch fn (mirrors cardsRepo.watch).
export function watchRetryState(cb: (state: TranslationRetryState) => void): () => void {
  return retryItem.watch(cb)
}

// Drop one card's backoff entry so it becomes eligible for an immediate retry again
// (attempts reset to 0). Used by the worker's manual "Retry" path — after clearing,
// the caller runs a fresh pass. No-op if the card has no entry.
export async function clearRetryEntry(id: string): Promise<void> {
  const state = await retryItem.getValue()
  if (!(id in state)) return
  const next = { ...state }
  delete next[id]
  await retryItem.setValue(next)
}
