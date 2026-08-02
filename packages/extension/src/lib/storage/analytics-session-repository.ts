// The one shared `lastActivityAt` behind `session_started` (AC A2.7, DD-32).
//
// Its own bare, unversioned `local:analyticsSession` item, holding a single number, so
// every tab of the profile reads the same stamp: a second open tab sees the first
// tab's fresh value and starts no session of its own. It is NOT on `performSignOut`'s
// clear list — a session window is not about an account.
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
 * Only a context that has declared a surface may call this (`track` enforces it): a
 * background sync failure is not a person using SayAgain, and letting the worker stamp
 * activity would suppress the very session start it is not entitled to make.
 *
 * The residual, named rather than papered over: two tabs whose first activity after a
 * long idle lands in the same microtask can both see the stale stamp and both open a
 * session. No API available here closes it (there is no compare-and-set — DD-30), and
 * the cost is one duplicated session in a retention chart.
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
