import { storage } from 'wxt/storage'
import { EXTENSION_ENABLED_DEFAULT } from './extension-enabled'

// The ONLY module that imports `wxt/storage` for the on/off flag (DD §4.5), and the
// only home the flag has anywhere (DD-31): nothing caches it, nothing is told it, and
// every surface — the toolbar badge, every open YouTube tab — is a projection of what
// is read or watched here.
//
// Its OWN item, deliberately not a field of an existing record:
//   * not `local:settings`, which is synced to the user's cloud profile — a browser
//     switch pressed on a work laptop must not switch SayAgain off at home;
//   * not `local:ui`, which is per-surface view state that is read once at mount and
//     deliberately NOT live-watched (DD-30). This flag is live-watched, so it has a
//     different lifetime, so it gets a different item.
//
// No `version` and no `migrations`, matching `local:auth-session` and for the same
// reason: a single boolean has no shape that can change, so a version would be
// metadata about nothing. The raw key on disk is therefore a bare `extensionEnabled`
// boolean with no `$` metadata companion — which is what the e2e harness seeds.
const enabledItem = storage.defineItem<boolean>('local:extensionEnabled', {
  fallback: EXTENSION_ENABLED_DEFAULT,
})

export function getEnabled(): Promise<boolean> {
  return enabledItem.getValue()
}

// Serialize every write through one promise chain, exactly as `ui-state-repository`
// and `cards-repository` do. A toggle is a read-modify-write, and the two ends of the
// product press it from different places: without this, two clicks landing in the
// same instant could both read `true` and both write `false`, and the second click
// would simply vanish — the user presses the icon twice and SayAgain is still off.
//
// `chrome.storage` offers no compare-and-set, so a second extension context writing
// between this read and its write can still interleave; the window shrinks to one
// microtask, which is the improvement available with this API.
let writeChain: Promise<unknown> = Promise.resolve()

function enqueue<T>(op: () => Promise<T>): Promise<T> {
  // Run `op` after the current tail settles (success or failure), then keep the chain
  // alive with a swallowed copy so one failed write cannot wedge the queue.
  const run = writeChain.then(op, op)
  writeChain = run.catch(() => {})
  return run
}

/** Flips the flag under a serialized read-modify-write and resolves to the NEW value. */
export function toggleEnabled(): Promise<boolean> {
  return enqueue(async () => {
    const next = !(await enabledItem.getValue())
    await enabledItem.setValue(next)
    return next
  })
}

/**
 * Fires on every change, in every extension context — including the one that wrote
 * the value. Returns an unsubscribe.
 *
 * This is the ONE delivery mechanism for the flag (DD-31): the background worker
 * updates the badge from it and every content script updates its page from it, so the
 * toolbar and the page cannot disagree, because neither of them is told anything.
 * WXT's `item.watch` is a thin wrapper over `browser.storage.local.onChanged` and
 * applies the fallback, so the callback always receives a real boolean, and a write
 * of the value it already has fires nothing.
 */
export function watch(cb: (enabled: boolean) => void): () => void {
  return enabledItem.watch((newValue) => cb(newValue ?? EXTENSION_ENABLED_DEFAULT))
}
