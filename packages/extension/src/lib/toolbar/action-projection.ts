import { applyActionState, type ActionSurface } from './action-state'

// The ORDER in which the toolbar indicator is repainted (DD-31). Separate from
// `action-state.ts`, which decides WHAT the indicator says: this decides only that two
// answers arriving at once cannot be painted on top of each other.
//
// Why it exists at all — the case is ordinary, not exotic. MV3 evicts an idle service
// worker within seconds, so the NORMAL toolbar click lands on a cold worker: the worker
// starts and projects the value it reads at start, while the very same click flips the
// flag and the storage watch projects the new value. Two independent runs of three
// separate browser calls (`setBadgeBackgroundColor`, `setBadgeText`, `setTitle`) with no
// ordering between them. The failure that buys is not a stale badge — it is a MIXED one,
// e.g. the badge cleared while the tooltip still reads "SayAgain is off", and it would
// sit there until the next flip.
//
// Running every projection on one promise chain fixes it: the later trigger paints last,
// and the later trigger is always the newer truth, because the watch fires after the
// write it is reporting.
//
// It lives here, behind the same `ActionSurface` seam `applyActionState` takes, so the
// ordering can be exercised by a unit test with no Chrome in the room — the whole point
// of that seam. Inside the background entrypoint it could not be reached by any test.

/**
 * Build the one function that repaints the toolbar indicator.
 *
 * Every call is queued behind the ones before it and resolves its own value only when
 * its turn comes — so a trigger that carries a value already in hand (the storage watch)
 * and one that has to read storage first (a worker start) are still painted in the order
 * they arrived, not in the order their reads happened to finish.
 *
 * Fire-and-forget by design: the callers are lifecycle handlers with nothing to await.
 * A projection that throws — an unreadable flag, a browser call that rejects — is handed
 * to `onError` and forgotten; the queue is kept alive with the CAUGHT promise, so one
 * failure cannot wedge every projection after it.
 */
export function createActionProjection(
  action: ActionSurface,
  onError: (err: unknown) => void,
): (resolveEnabled: () => boolean | Promise<boolean>) => void {
  let chain: Promise<unknown> = Promise.resolve()

  return (resolveEnabled) => {
    chain = chain
      .then(async () => {
        await applyActionState(action, await resolveEnabled())
      })
      .catch(onError)
  }
}
