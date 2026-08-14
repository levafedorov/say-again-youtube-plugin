// Merged-accounts flag: the durable once-per-account guard for MergeService
// (Story 3.5, AC6/AC12), and — since DD-41 — the durable UPLOAD-PENDING flag beside
// it, because it is the same subject: what this device's local cards have and have
// not done with this account's cloud.
//
// The worker owns these facts and is the only writer (NFR13); background.ts is still
// the only importer of everything keyed by user id. The ONE thing the content script
// may read is the id-free `isAnyUploadFailed` / `watchAnyUploadFailed` pair at the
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
// It is deliberately NOT `hasMerged`: see the note in merge-service.ts. And it is
// deliberately not what the SIDEBAR reads either — that is `upload-failed` below.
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

/** The debt is paid: this account's cards are all in the cloud. Clears the memory of
 *  an earlier refusal along with it — see `uploadFailedItem` for why the two always
 *  clear together and never separately. */
export async function clearUploadPending(userId: string): Promise<void> {
  const ids = await uploadPendingItem.getValue()
  if (ids.includes(userId)) {
    await uploadPendingItem.setValue(ids.filter((id) => id !== userId))
  }
  await clearUploadFailed(userId)
}

// --- upload-FAILED, the second fact (DD-41 / B4) ------------------------------
// "…and the last attempt to pay that debt was refused."
//
// Why this is a SECOND fact and not another value of the one above. The flag above
// is deliberately conservative: it goes up before the first chunk, so at every
// instant between then and the last success the honest answer to "are this account's
// cards all in the cloud?" is no — and a worker evicted mid-upload leaves it up,
// which is exactly what keeps the next wake-up from hydrating over those cards.
// That makes it useless as a signal to the USER: an ordinary, perfectly healthy
// sign-in has it set for as long as the upload takes, and a footer driven by it
// would tell someone whose sign-in is working that their server is having problems.
// Alarming a user whose sign-in is fine is a worse bug than the one B4 is closing.
//
// So the sidebar reads this one instead, and it goes up only after an upload has
// actually been REFUSED. The two cannot be collapsed into a tri-state, because they
// have to answer the unknown case in opposite directions (an evicted worker: block
// the hydrate, say nothing) and because the memory of a refusal has to SURVIVE the
// start of the retry — `setUploadPending` on the retry would erase it.
//
// The invariant, and the reason `clearUploadPending` above clears this one too:
// failed ⇒ pending. A refusal always leaves the debt outstanding, and the only thing
// that clears the debt is a completed upload, which also ends the refusal. There is
// no path that clears one and leaves the other.
const uploadFailedItem = storage.defineItem<string[]>('local:upload-failed-user-ids', {
  fallback: [],
})

export async function isUploadFailed(userId: string): Promise<boolean> {
  const ids = await uploadFailedItem.getValue()
  return ids.includes(userId)
}

export async function markUploadFailed(userId: string): Promise<void> {
  const ids = await uploadFailedItem.getValue()
  if (!ids.includes(userId)) {
    await uploadFailedItem.setValue([...ids, userId])
  }
}

export async function clearUploadFailed(userId: string): Promise<void> {
  const ids = await uploadFailedItem.getValue()
  if (!ids.includes(userId)) return
  await uploadFailedItem.setValue(ids.filter((id) => id !== userId))
}

// Sign-out clears BOTH along with the rest of the account's local state (the card
// cache, the profile cache, the outbox). Unlike `merged-user-ids` — which must
// SURVIVE sign-out so a re-sign-in to the same account does not re-run the one-shot
// settings merge (AC6) — an outstanding upload is not a fact about the account's
// history: leaving it behind would keep the sidebar showing "Server problem" to
// whoever signs in next, or to nobody at all. Clears every id, mirroring `clearOutbox`.
export async function clearAllUploadState(): Promise<void> {
  const pending = await uploadPendingItem.getValue()
  if (pending.length > 0) await uploadPendingItem.setValue([])
  const failed = await uploadFailedItem.getValue()
  if (failed.length > 0) await uploadFailedItem.setValue([])
}

// --- the id-free view the sidebar reads --------------------------------------
// Only ONE account can be signed in on a device at a time and sign-out empties the
// list, so "did any upload fail" is the same question as "did the signed-in
// account's upload fail" — asked without the sidebar ever seeing a user id (NFR13).

export async function isAnyUploadFailed(): Promise<boolean> {
  const ids = await uploadFailedItem.getValue()
  return ids.length > 0
}

/** Reactively observe the same fact across contexts (mirrors `watchRetryState`).
 *  Returns an unwatch fn. The ids never leave this module — the callback gets a
 *  boolean. */
export function watchAnyUploadFailed(cb: (failed: boolean) => void): () => void {
  return uploadFailedItem.watch((ids) => cb((ids ?? []).length > 0))
}
