// The anonymous install identity (AC-103, DD-32).
//
// Two bare, unversioned scalars, minted TOGETHER in one serialised read-modify-write
// on first read: `local:installId` (a v4 UUID) and `local:installedAt` (epoch ms).
//
// Where they are NOT, and why each absence is load-bearing:
//   * NOT in `local:settings` — that record syncs to the cloud profile, which would
//     tie the id to an account and make it the very join AC-103 forbids.
//   * NOT on `performSignOut`'s clear list — signing out is a statement about an
//     account, and this is not about an account. The clear list is where a future
//     change breaks this quietly, so the test for it belongs beside sign-out.
//   * NOT minted from a `runtime.onInstalled` listener. Lazy minting is chosen because
//     the fact has exactly one consumer and no ordering requirement; a listener whose
//     only job is to write a value a getter would write anyway is a second definition
//     site for when the value appears.
//
// BOTH are read by the background worker and by no other context (AC-110, DD §4.5).
// The id has exactly TWO readers, and both of them are the worker: the drain, which
// attaches it once per request and never stores it on a queued event, and start-up, which
// builds the uninstall URL from it (`lib/analytics/uninstall-url.ts`). An earlier draft of
// this line said "exactly one place, the worker's drain" — true only until the goodbye
// page existed, and DD-32 names the second reader. The property that actually matters is
// unchanged: no PAGE context reads it. `getInstalledAt` used to be an exception a content
// script called for `days_since_install`; it is not any more, because the session decision
// moved into the worker with the queue, and `session_started` is now built there. So no
// page context reaches this module at all.
import { storage } from 'wxt/storage'
import { INSTALL_ID_RE } from '@say-again/shared'

// No `version` and no `migrations`, matching `local:auth-session` and
// `local:extensionEnabled`: a UUID and a timestamp have no shape that can change, so a
// version would be metadata about nothing. The raw keys on disk are therefore a bare
// string and a bare number with no `$` metadata companion.
const installIdItem = storage.defineItem<string | null>('local:installId', {
  fallback: null,
})
const installedAtItem = storage.defineItem<number | null>('local:installedAt', {
  fallback: null,
})

// One serialised chain, exactly as `cards-repository` and `extension-enabled-repository`
// use. `chrome.storage` offers no compare-and-set (DD-30), so this shrinks the race to
// one microtask within a context; the read-back below closes what is left across them.
let writeChain: Promise<unknown> = Promise.resolve()

function enqueue<T>(op: () => Promise<T>): Promise<T> {
  const run = writeChain.then(op, op)
  writeChain = run.catch(() => {})
  return run
}

interface Identity {
  id: string
  at: number
}

function isMintedId(value: unknown): value is string {
  return typeof value === 'string' && INSTALL_ID_RE.test(value)
}

async function ensureMinted(): Promise<Identity> {
  return enqueue(async () => {
    const [storedId, storedAt] = await Promise.all([
      installIdItem.getValue(),
      installedAtItem.getValue(),
    ])

    let id = storedId
    if (!isMintedId(id)) {
      const minted = crypto.randomUUID()
      await installIdItem.setValue(minted)
      // Read BACK after writing and return what is stored, not what we generated: a
      // context that lost a race then adopts the winner's value instead of keeping its
      // own, so the two never diverge into two identities for one install.
      const readBack = await installIdItem.getValue()
      id = isMintedId(readBack) ? readBack : minted
    }

    let at = storedAt
    if (typeof at !== 'number' || !Number.isFinite(at) || at <= 0) {
      const minted = Date.now()
      await installedAtItem.setValue(minted)
      const readBack = await installedAtItem.getValue()
      at = typeof readBack === 'number' && Number.isFinite(readBack) && readBack > 0
        ? readBack
        : minted
    }

    return { id, at }
  })
}

/** Mints on the first call, then stable for the life of this browser profile. */
export async function getInstallId(): Promise<string> {
  return (await ensureMinted()).id
}

/**
 * Epoch ms of the first time this install minted an identity.
 *
 * It means "days since this install first minted an id", which for everyone upgrading
 * from a build without analytics is the UPDATE date rather than the true install date
 * — so `days_since_install` reads young for the whole existing population before
 * self-correcting. Stated here because an analyst reading the field name would not
 * guess it (DD-32).
 */
export async function getInstalledAt(): Promise<number> {
  return (await ensureMinted()).at
}
