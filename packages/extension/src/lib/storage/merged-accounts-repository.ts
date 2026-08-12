// Merged-accounts flag: the durable once-per-account guard for MergeService
// (Story 3.5, AC6/AC12), and — since DD-41 — the durable UPLOAD-PENDING flag beside
// it, because it is the same subject: what this device's local cards have and have
// not done with this account's cloud.
//
// The worker owns both facts and is the only writer (NFR13); background.ts is still
// the only importer of everything keyed by user id. The ONE thing the content script
// may read is the id-free `isAnyUploadPending` / `watchAnyUploadPending` pair at the
// bottom, which maps the list to a boolean before it leaves this module — the sidebar
// has no user id and must not learn one to show a status line.
//
// Keyed by user.id (not a global boolean) so:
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

// --- upload-pending (DD-41) --------------------------------------------------
// "This account has local cards that are not in the cloud." Set before the first
// bulk chunk goes out and cleared only after the last one succeeds, so a failed
// upload leaves it set — and `runSyncPass` refuses to hydrate while it is, which is
// what stops the sign-in hydrate (cloud-is-authoritative, DD-26) from deleting cards
// that never made it up.
//
// PERSISTED for the same reason `merged-user-ids` is: MV3 kills the worker
// constantly, and a flag held in memory would be gone by the next wake-up — at which
// point hydration would run and delete the cards. Same shape (a list of user ids)
// so it behaves correctly with two accounts on one device.
//
// It is deliberately NOT `hasMerged`: see the note in merge-service.ts.
const uploadPendingItem = storage.defineItem<string[]>('local:upload-pending-user-ids', {
  fallback: [],
})

export async function isUploadPending(userId: string): Promise<boolean> {
  const ids = await uploadPendingItem.getValue()
  return ids.includes(userId)
}

export async function setUploadPending(userId: string): Promise<void> {
  const ids = await uploadPendingItem.getValue()
  if (!ids.includes(userId)) {
    await uploadPendingItem.setValue([...ids, userId])
  }
}

export async function clearUploadPending(userId: string): Promise<void> {
  const ids = await uploadPendingItem.getValue()
  if (!ids.includes(userId)) return
  await uploadPendingItem.setValue(ids.filter((id) => id !== userId))
}

// Sign-out clears this along with the rest of the account's local state (the card
// cache, the profile cache, the outbox). Unlike `merged-user-ids` — which must
// SURVIVE sign-out so a re-sign-in to the same account does not re-run the one-shot
// settings merge (AC6) — a pending upload is not a fact about the account's history:
// leaving it behind would keep the sidebar showing "Server problem" to whoever signs
// in next, or to nobody at all. Clears every id, mirroring `clearOutbox`.
export async function clearAllUploadPending(): Promise<void> {
  const ids = await uploadPendingItem.getValue()
  if (ids.length === 0) return
  await uploadPendingItem.setValue([])
}

// --- the id-free view the sidebar reads --------------------------------------
// Only ONE account can be signed in on a device at a time and sign-out empties the
// list, so "is anything pending" is the same question as "is the signed-in account's
// upload pending" — asked without the sidebar ever seeing a user id (NFR13).

export async function isAnyUploadPending(): Promise<boolean> {
  const ids = await uploadPendingItem.getValue()
  return ids.length > 0
}

/** Reactively observe the same fact across contexts (mirrors `watchRetryState`).
 *  Returns an unwatch fn. The ids never leave this module — the callback gets a
 *  boolean. */
export function watchAnyUploadPending(cb: (pending: boolean) => void): () => void {
  return uploadPendingItem.watch((ids) => cb((ids ?? []).length > 0))
}
