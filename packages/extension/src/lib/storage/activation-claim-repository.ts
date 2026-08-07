// The once-per-enable-session claim for activating already-open tabs (DD-34).
//
// WHY THIS IS `session:` AND NOT `local:`, which is the whole reason the mechanism works. Session
// storage lives exactly as long as the extension is LOADED — it survives the service worker being
// evicted and revived, and it is cleared when the extension is disabled, reloaded, updated, or the
// browser restarts. That lifetime is, almost exactly, the definition of "this is the first time
// the extension has run since something changed about it", which is the condition the activation
// wants and which no event reports.
//
// MEASURED, not read, because the whole batch has been bitten by confident sentences:
//   * SURVIVES worker eviction — five distinct worker instances observed in four minutes (a fresh
//     random id per instance is the proof of death), and every revived worker read the previous
//     one's marker. Eviction really is about once a minute, so without this the activation would
//     run several times an hour: exactly the cost DD-34 refused.
//   * CLEARED by disable → enable — a new worker after the toggle read no marker, twice over. That
//     is the case this whole addition exists for, and it is also where `onInstalled` fires nothing.
//   * CLEARED by browser restart — a relaunched profile read no marker.
// The one clause NOT measured is "cleared on reload and update": a flag-loaded extension cannot be
// reloaded or updated in any test rig. That clause is Chrome's documentation only
// (developer.chrome.com/docs/extensions/reference/api/storage: "The storage is cleared if the
// extension is disabled, reloaded, updated, and when the browser restarts"), which is precisely
// why the caller does NOT rely on it: `install` and `update` keep their own `onInstalled` trigger,
// so the feature is correct whether or not that sentence is true. See `lib/install/activate-once.ts`.
//
// NOT ANALYTICS and not user data: one timestamp, in memory, never sent anywhere, gone when the
// extension unloads.
import { storage } from 'wxt/storage'

/**
 * The moment some worker in this enable-session claimed the activation. The VALUE is only ever
 * read by a human debugging; the code cares about presence alone.
 */
const claimItem = storage.defineItem<string | null>('session:activationClaimedAt', {
  fallback: null,
})

// One serialised chain, the folder's discipline. It matters more here than anywhere else in the
// folder: this module's whole job is a read-then-write that decides whether an injection happens,
// and its two callers can arrive within a millisecond or two of each other (the worker-start path
// and `onInstalled`). Unserialised, both would read "absent" and both would inject.
let writeChain: Promise<unknown> = Promise.resolve()

function enqueueWrite<T>(op: () => Promise<T>): Promise<T> {
  const run = writeChain.then(op, op)
  writeChain = run.catch(() => {})
  return run
}

/**
 * Take the once-per-enable-session slot. Resolves `true` when THIS call took it, `false` when
 * some earlier worker in the same enable-session already had.
 *
 * THE CLAIM IS WRITTEN BEFORE THE CALLER INJECTS ANYTHING, and that ordering is deliberate even
 * though the opposite looks more careful. Claiming afterwards would mean a crash between the claim
 * and the injection leaves the slot open, so the next worker revival tries again — and revivals
 * come about once a minute, so a persistently failing activation would become a re-injection loop,
 * remounting the interface in front of the user over and over. Claiming first means such a failure
 * costs one un-activated tab, which is the floor that existed before this feature at all. The
 * quiet failure is chosen over the loud one on purpose.
 *
 * Never rejects: a storage failure resolves `false`, so the caller declines to act rather than
 * acting on an unknown. Same direction as the ordering above.
 */
export async function claimActivation(): Promise<boolean> {
  try {
    return await enqueueWrite(async () => {
      const held = await claimItem.getValue()
      if (typeof held === 'string' && held !== '') return false
      await claimItem.setValue(new Date().toISOString())
      return true
    })
  } catch {
    return false
  }
}

/** The claim's timestamp, or `null`. For diagnostics only — nothing branches on the value. */
export async function getActivationClaim(): Promise<string | null> {
  try {
    return await claimItem.getValue()
  } catch {
    return null
  }
}
