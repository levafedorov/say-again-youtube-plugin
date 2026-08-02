// The one shared `lastActivityAt` behind `session_started` (AC A2.7, DD-32).
//
// Its own bare, unversioned `local:analyticsSession` item, holding a single number, so
// every tab of the profile shares one stamp: a second open tab starts no session of its
// own. It is NOT on `performSignOut`'s clear list — a session window is not about an
// account.
//
// READ AND WRITTEN ONLY BY THE BACKGROUND WORKER (AC A1.11). The decision moved here with
// the queue, and that removed the residual this file used to name: when two tabs each
// evaluated the window themselves, both could conclude it had lapsed and both open a
// session, and no API available to them could close the gap. Now neither of them decides
// — one context does, on one serialised chain, so the read-modify-write is indivisible.
import { storage } from 'wxt/storage'
import { isNewSession } from '../analytics/session'

const sessionItem = storage.defineItem<number | null>('local:analyticsSession', {
  fallback: null,
})

// Same serialised chain every repository in DD §4.5 uses. `touch` is a
// read-modify-write and the whole decision hangs on the value read, so two calls
// landing in the same instant must not both see the stale stamp and both open a
// session.
let writeChain: Promise<unknown> = Promise.resolve()

function enqueue<T>(op: () => Promise<T>): Promise<T> {
  const run = writeChain.then(op, op)
  writeChain = run.catch(() => {})
  return run
}

/**
 * Stamps `now` as the latest activity and answers whether that activity OPENED a new
 * session — i.e. whether the idle window had lapsed.
 *
 * It is reached only for an event whose MESSAGE carried a surface. That is the rule, and
 * it now lives in the shape of the message rather than in module-level state each context
 * has to set correctly: a background sync failure is not a person using SayAgain, and the
 * worker has no surface to put in a message it never sends, so its own events cannot
 * stamp activity or suppress a session start they are not entitled to make.
 *
 * The two-tabs residual this used to carry is GONE, not merely smaller. It existed
 * because two contexts each evaluated the window and each wrote the stamp; both could see
 * the stale value and both open a session, and with no compare-and-set (DD-30) nothing
 * available to them closed it. One writer on one serialised chain makes the
 * read-modify-write indivisible by construction.
 */
export function touch(now: number): Promise<boolean> {
  return enqueue(async () => {
    const lastActivityAt = await sessionItem.getValue()
    const opened = isNewSession(lastActivityAt, now)
    await sessionItem.setValue(now)
    return opened
  })
}

/** Reads the stamp without moving it. Exported for tests and diagnostics only. */
export async function getLastActivityAt(): Promise<number | null> {
  await writeChain.catch(() => {})
  return sessionItem.getValue()
}
