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
