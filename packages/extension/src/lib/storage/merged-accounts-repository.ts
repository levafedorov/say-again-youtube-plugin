// Merged-accounts flag: the durable once-per-account guard for MergeService
// (Story 3.5, AC6/AC12). Background worker is the SOLE owner (NFR13) — only
// background.ts imports this. Keyed by user.id (not a global boolean) so:
//   - sign out + back in to the SAME account → hasMerged true → skip (AC6);
//   - a DIFFERENT account on the same device → merges correctly.
// The id is added ONLY after a successful merge (background wiring), so a failed
// merge leaves it absent and retries on the next sign-in/wake-up (AC12).
import { storage } from 'wxt/storage'

const mergedItem = storage.defineItem<string[]>('local:merged-user-ids', {
  fallback: [],
})

export async function hasMerged(userId: string): Promise<boolean> {
  const ids = await mergedItem.getValue()
  return ids.includes(userId)
}

export async function markMerged(userId: string): Promise<void> {
  const ids = await mergedItem.getValue()
  // Append-if-absent (single worker — a simple read-append-write is safe).
  if (!ids.includes(userId)) {
    await mergedItem.setValue([...ids, userId])
  }
}
