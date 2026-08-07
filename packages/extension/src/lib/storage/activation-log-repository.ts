// A durable record of what the open-tab activation did, the last few times it ran (DD-34).
//
// WHY THIS EXISTS AND WHY A CONSOLE LINE WAS NOT ENOUGH. The activation runs from
// `runtime.onInstalled`, and the two ways that event arrives both destroy the console you would
// read it in: pressing Reload (↻) on `chrome://extensions` tears down the service worker, and the
// DevTools window inspecting it dies with it — so the lines are printed by the NEW worker, into a
// console nobody is attached to. A store update is worse: it happens while the user is not
// looking at all. The whole path is therefore un-observable in exactly the moments it matters,
// which is how this feature (AC-111) reached a checkpoint reported as "does nothing" with no way to tell
// which of eight silent outcomes had occurred. Written to storage, the answer can be read
// afterwards with no timing pressure at all.
//
// THIS IS NOT ANALYTICS, and the association is worth refusing explicitly so nobody wires it to
// the drain by proximity. It never leaves the device: nothing reads it but a human at a console,
// there is no sender, it is not `local:analyticsQueue`, it is not on any drain's path, and it
// carries no install id. Its shape is also deliberately free of anything personal — **tab ids
// and load statuses, never tab URLs or titles** — so it cannot become a record of what the user
// watched. A tab id is a per-session integer that means nothing after the browser closes.
//
// It is also NOT on `performSignOut`'s clear list, for the same reason `local:installId` is not:
// signing out is a statement about an account, and this is a statement about a browser profile's
// last few extension updates.
import { storage } from 'wxt/storage'

/**
 * How many activations are kept. A RING RATHER THAN A SINGLE "last activation", and the choice
 * is driven by the question this record exists to answer.
 *
 * The complaint is about TIMING — the interface appearing ten to fifteen seconds late, or not at
 * all. A single record cannot tell "it ran once, late" from "it ran twice, and the second run
 * replaced the first" — those look identical when only the last one survives, and they have
 * different causes. A ring shows the sequence. It also survives the way a person actually
 * debugs: Lev pressed three different things, in some order, possibly more than once, and a
 * single slot would have kept only whichever came last while discarding the run that was
 * actually being asked about.
 *
 * Five, because a debugging session is an install plus a handful of reloads, and because the
 * whole ring is a few hundred bytes — small enough that the bounding is about tidiness rather
 * than about a storage quota (unlike `local:analyticsQueue`, which is bounded to protect the
 * user's quota from telemetry). Oldest is dropped, so the newest run is never the one lost.
 */
export const ACTIVATION_LOG_MAX = 5

/**
 * One run of the activation, as it happened.
 *
 * Every field is present on every record, including for `outcome: 'ignored'`, where the tab
 * numbers are all zero because nothing was queried rather than because nothing was found —
 * `outcome` is what tells those apart. Flat and fully populated on purpose: this is read by a
 * person squinting at JSON in a console, and optional fields would make them wonder whether an
 * absent key meant zero or meant "we did not get that far".
 */
export interface ActivationRecord {
  /** ISO 8601, so it is readable as a time without being converted. */
  at: string
  /**
   * Milliseconds from the worker's own start to the moment this activation finished — the
   * measurement the console lines could never give, and the one the "it took fifteen seconds"
   * report is about. A Reload or an update starts a FRESH worker, so this is effectively the
   * delay between the user's action and the injection landing. A large number here and a
   * successful result mean something slow, not something broken; a small number with the
   * interface still missing means the delay is downstream of this module.
   */
  msSinceWorkerStart: number
  /**
   * The `runtime.onInstalled` reason, verbatim and unmapped — including ones we ignore. For a run
   * that no event triggered, a note saying so rather than a fabricated event name.
   */
  reason: string
  /**
   * WHY this run happened, which `reason` cannot say on its own. Two of the four moments a tab can
   * be left without a content script report no `onInstalled` at all — a disable → enable from
   * `chrome://extensions`, and a browser restart — and those arrive here as
   * `first-worker-start-since-enable`. Without this field, "the extension was just re-enabled" and
   * "the extension was just installed" collapse into one indistinguishable entry, which would be
   * the same blind spot this whole record was added to remove, one level along.
   *
   * ONLY RUNS ARE RECORDED, NEVER SKIPS. A worker revival that correctly declines to inject writes
   * nothing, and that is deliberate: eviction is roughly once a minute (measured), so recording
   * declines would flush this five-slot ring within five minutes and leave it holding nothing but
   * wake-ups. The ring holds activations. Do not "improve" it by logging the quiet path.
   */
  trigger: 'install' | 'update' | 'first-worker-start-since-enable' | 'ignored-reason'
  /**
   * `'ignored'` means the reason was neither `install` nor `update`, so nothing was injected and
   * that is correct (DD-34). Recording the ignored case is the point: it is the only thing that
   * separates "the event never arrived" from "the event arrived carrying something else", and
   * those were indistinguishable while nothing was written down.
   */
  outcome: 'activated' | 'ignored'
  /** How many `content_scripts` entries the manifest reported. Zero means a broken build. */
  declaredCount: number
  /** The match-pattern union handed to the tab query. Empty means nothing would be queried. */
  urlPatterns: string[]
  /** Every tab the query returned, with the `status` that decided its fate — never its URL. */
  tabs: Array<{ id: number | null; status: string; injecting: boolean }>
  tabsSeen: number
  tabsActivated: number
  tabsFailed: number
  /**
   * Every failure the run reported, as text, newest last — empty when nothing failed.
   *
   * WITHOUT THIS THE RECORD LIES IN THE TWO WORST CASES, which is how it came to be added. The
   * injector reports failures through `onError`, and `onError` only ever reached the console —
   * the console this whole module exists because nobody can read. Two of those failures happen
   * BEFORE anything is counted: the manifest read throwing, and the tab query throwing. Both then
   * produce a record reading `declaredCount: 0, tabsSeen: 0, tabs: []` with `outcome:
   * 'activated'` — which is indistinguishable from the perfectly ordinary "the routine ran and no
   * YouTube tab was open". One of those needs a fix and the other needs nothing, and the durable
   * half of the diagnostic could not tell them apart. The third case is per-tab: `tabsFailed: 1`
   * says a tab was lost and never said why, and "a tab closed mid-injection" and "Chrome refuses
   * to script this document" are different answers.
   *
   * Text rather than the error object, because this is stored: an `Error` does not survive
   * structured cloning into `chrome.storage` with anything but its own enumerable fields, so a
   * stored one reads as `{}`. It stays on the device, so unlike an analytics field there is no
   * rule against carrying the message itself (SRS §4.19's ban on free-text error data is about
   * what LEAVES the browser).
   */
  errors: string[]
  /**
   * The on/off switch at the moment of the run. Read for this record ONLY — the injector itself
   * is flag-blind (DD-31) and nothing about which tabs are activated depends on it. It is here
   * because with the switch off a completely successful activation is INVISIBLE by design, which
   * produces the same user report and the same counts as a broken one. A string carries the
   * failure text when the flag could not be read at all.
   */
  extensionEnabled: boolean | string
}

// No `version` and no `migrations`, matching `local:installId` and `local:analyticsQueue`. Here
// the reasoning is not "the shape cannot change" — it plainly can, since this is a diagnostic
// record someone will want to add a field to. It is that a migration would be the wrong answer
// if it did: these records are DISPOSABLE by nature, describing browser events that have already
// happened and been read, so the correct treatment of a record written by an older shape is to
// drop it, not to carry it forward. The guard below does exactly that.
const activationLogItem = storage.defineItem<ActivationRecord[]>('local:activationLog', {
  fallback: [],
})

// One serialised chain, the same discipline the card, install-identity and analytics-queue
// repositories in this folder use. (Named in prose rather than by filename on purpose: AC-110's
// boundary test in `lib/analytics/` decides who "imports" a guarded module by scanning raw file
// text for its filename, so pasting one into a comment fails that test. The scan is deliberately
// crude because it guards a privacy boundary; the cost of its crudeness belongs on comments, not
// on the boundary.) `chrome.storage` has no compare-and-set (DD-30), and this
// module's whole job is a read-modify-write, so without the chain two activations in quick
// succession — an install immediately followed by a reload — would each read the same array and
// the second would erase the first. That is not hypothetical here: it is precisely the
// "did it run twice?" case the ring exists to show.
let writeChain: Promise<unknown> = Promise.resolve()

function enqueueWrite<T>(op: () => Promise<T>): Promise<T> {
  const run = writeChain.then(op, op)
  writeChain = run.catch(() => {})
  return run
}

/**
 * Is this a record THIS build wrote? Unversioned means the raw key on disk is a bare array with
 * no `$` metadata companion, so it is hand-editable from `chrome://extensions` and hand-seedable
 * by the harness — `fallback` covers absent and `null`, never a value of the wrong type. Anything
 * unrecognised is dropped rather than repaired, per the note on versioning above.
 */
function isRecord(value: unknown): value is ActivationRecord {
  if (typeof value !== 'object' || value === null) return false
  const r = value as Partial<ActivationRecord>
  return (
    typeof r.at === 'string' &&
    typeof r.reason === 'string' &&
    typeof r.trigger === 'string' &&
    (r.outcome === 'activated' || r.outcome === 'ignored') &&
    typeof r.msSinceWorkerStart === 'number' &&
    Array.isArray(r.tabs) &&
    // Records written before `errors` existed are dropped rather than read with the field
    // missing, which is the versioning note above being applied rather than restated: these
    // records describe events that have already happened, so the right treatment of an older
    // shape is to discard it. In practice this costs at most the five entries on a developer
    // profile, once.
    Array.isArray(r.errors)
  )
}

async function readAll(): Promise<ActivationRecord[]> {
  const stored = await activationLogItem.getValue()
  if (!Array.isArray(stored)) return []
  return stored.filter(isRecord)
}

/**
 * Append one run, keeping the newest `ACTIVATION_LOG_MAX`.
 *
 * Never rejects. This is a diagnostic side effect of a lifecycle handler: failing to write the
 * note about what happened must not change what happened, and there is nowhere to report a
 * failure to anyway — the report IS the thing that failed.
 */
export async function recordActivation(record: ActivationRecord): Promise<void> {
  try {
    await enqueueWrite(async () => {
      const kept = [...(await readAll()), record]
      await activationLogItem.setValue(kept.slice(Math.max(0, kept.length - ACTIVATION_LOG_MAX)))
    })
  } catch {
    /* a diagnostic that cannot be written is not worth a second failure */
  }
}

/** The kept runs, oldest first. Empty means this profile has never run an activation. */
export async function getActivationLog(): Promise<ActivationRecord[]> {
  try {
    return await readAll()
  } catch {
    return []
  }
}
