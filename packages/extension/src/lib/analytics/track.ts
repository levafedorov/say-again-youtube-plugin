// The ONE seam every analytics call site uses (DD-32).
//
// No call site anywhere reaches a network, a vendor or a queue except through here.
// That is what makes the privacy promise structural instead of remembered: the scrub
// is not advisory, it runs inside this function, so AC A1.2 holds even for a caller
// that tries to send a phrase.
//
// `track` is synchronous and returns `void`. Everything after the scrub happens in a
// floating promise that cannot reject into the caller (AC A1.7): a full queue, a dead
// backend, a rejected payload and an absent key are all silent, and a save still saves.
import {
  isAnalyticsEventName,
  scrubProps,
  type AnalyticsErrorCode,
  type AnalyticsEvent,
  type AnalyticsEventName,
} from '@say-again/shared'
import * as queueRepo from '../storage/analytics-queue-repository'
import * as sessionRepo from '../storage/analytics-session-repository'
import { getInstalledAt } from '../storage/install-id-repository'

export type AnalyticsSurface = 'watch' | 'dashboard'

// Module-level, therefore per extension context: a content-script container sets it at
// mount, and the background worker never does. This is load-bearing rather than
// cosmetic — see `track` below.
let declaredSurface: AnalyticsSurface | null = null

/**
 * Declares which surface this context is. Called once by each content-script container
 * at mount.
 *
 * ONLY a context that has declared a surface may start a session. The worker has none,
 * which is what structurally prevents a background sync failure — a machine syncing
 * while nobody is at the keyboard — from opening a "session" and inflating the one
 * number this whole feature exists to measure honestly.
 */
export function setAnalyticsSurface(surface: AnalyticsSurface): void {
  declaredSurface = surface
}

/** Test/teardown hook: forget the declared surface, returning this context to the
 *  worker-like state where no session may be opened. Nothing in production calls it —
 *  a real context declares once at mount and then ends. Not in any acceptance criterion
 *  and not in the fixed interface; it exists so a test can reach the undeclared state. */
export function resetAnalyticsSurface(): void {
  declaredSurface = null
}

/**
 * Fire and forget. Never throws, never rejects, never awaits anything the caller needs.
 * Safe from a content script and from the worker.
 *
 * The scrubber is not advisory: a property whose value is not an AnalyticsValue, whose
 * key is not on THIS event's allowlist, or whose value is outside the enum declared for
 * it, is DROPPED before the event leaves the calling context. Enforcement lives here,
 * not in the discipline of whoever adds the next event.
 *
 * The NAME is checked the same way, and at runtime, because `AnalyticsEventName` is a
 * TypeScript union and TypeScript is not present when this runs. A typo in a future call
 * site, or anything arriving from an untyped path, would otherwise be queued, sent, and
 * dropped by the backend — silently correct on privacy (the scrub returns `{}` for a
 * name with no row) and silently wrong on capacity: the queue is bounded at 200 and
 * drops the OLDEST, so every junk event evicts a real one. That is precisely the failure
 * the bound was chosen to make survivable, so the seam must not manufacture it.
 * An unknown name returns silently — `track` never throws, for any reason.
 */
export function track(name: AnalyticsEventName, props?: Record<string, unknown>): void {
  try {
    // Before the scrub and before the session read: an event that does not exist is not
    // a person doing something, so it must not stamp activity or open a session either.
    if (!isAnalyticsEventName(name)) return
    void raise(name, props ?? {}).catch(() => {
      // Analytics can never break the product (AC A1.7). A storage failure here is a
      // lost event and nothing else — deliberately not even a console line, because
      // the queue is drained on a timer and a transient failure would print on every
      // wake.
    })
  } catch {
    // A synchronous throw (a frozen module, a hostile `props` getter) must not reach
    // the caller either.
  }
}

/**
 * `error_occurred` with a per-code bound (DD-32 risk list).
 *
 * NOT in any acceptance criterion and not in the batch's fixed interface — it is an
 * implementation answer to a risk DD-32 names, so the number and the reset rule below
 * are stated here rather than assumed, and both are open to being overruled.
 *
 * **What it bounds.** A YouTube layout change can make one code fire on every
 * navigation for every user — a self-inflicted flood arriving exactly when the backend
 * is already stressed, filling a 200-slot queue that drops the oldest and so evicting
 * every OTHER event to hold copies of one. Three per code carries all the information
 * there is: the code IS the whole payload, so the tenth occurrence is byte-identical to
 * the first, and how widespread a failure is remains visible in the number of contexts
 * that reported it at all.
 *
 * **When the budget resets: whenever this MODULE is newly evaluated, and never
 * otherwise.** That is one lifetime per JavaScript context, which differs sharply by
 * context and is the known limitation:
 *   * the background worker — MV3 evicts it within seconds of going idle, so the budget
 *     resets often and a recurring worker-side failure keeps being counted;
 *   * a content script — one lifetime per document. A tab left open for hours stops
 *     counting a recurring failure after its third occurrence, and the data cannot tell
 *     that apart from "the failure stopped". Counting rate rather than occurrence would
 *     need a stored window, which is a storage write per error on a path that is already
 *     failing; the trade is recorded rather than made silently.
 */
export const ERROR_EVENTS_PER_CODE = 3

const errorCounts = new Map<AnalyticsErrorCode, number>()

export function trackError(code: AnalyticsErrorCode): void {
  const seen = errorCounts.get(code) ?? 0
  if (seen >= ERROR_EVENTS_PER_CODE) return
  errorCounts.set(code, seen + 1)
  track('error_occurred', { code })
}

/** Test hook: forget the per-code counters, i.e. simulate a fresh context. Nothing in
 *  production calls it — the reset that matters is the module being evaluated again. */
export function resetErrorBudget(): void {
  errorCounts.clear()
}

async function raise(name: AnalyticsEventName, props: Record<string, unknown>): Promise<void> {
  const scrubbed = scrubProps(name, props)
  const now = Date.now()
  const surface = declaredSurface

  // A surface-declaring context stamps activity on every event, and if the idle window
  // had lapsed it raises `session_started` AHEAD of the caller's own event so the
  // session opens before the thing that happened inside it.
  //
  // `session_started` itself is excluded so a caller that raises it by hand cannot
  // recurse, and the worker is excluded by having no surface at all.
  if (surface !== null && name !== 'session_started') {
    const opened = await sessionRepo.touch(now).catch(() => false)
    if (opened) await appendSessionStarted(surface, now)
  }

  await queueRepo.append(toEvent(name, scrubbed, now))
}

async function appendSessionStarted(surface: AnalyticsSurface, now: number): Promise<void> {
  // `days_since_install` is the one thing a page context reads from the identity
  // repository, and it reads only the DATE — the install id itself never enters a
  // content script's data flow (it is attached once per request by the worker's drain).
  let daysSinceInstall: number | null = null
  try {
    const installedAt = await getInstalledAt()
    daysSinceInstall = Math.max(0, Math.floor((now - installedAt) / (24 * 60 * 60 * 1000)))
  } catch {
    // A brand-new install whose identity is being minted in the same millisecond
    // reports null rather than a wrong zero-that-means-unknown.
  }

  await queueRepo.append(
    toEvent(
      'session_started',
      scrubProps('session_started', { surface, days_since_install: daysSinceInstall }),
      now,
    ),
  )
}

function toEvent(
  name: AnalyticsEventName,
  props: AnalyticsEvent['props'],
  now: number,
): AnalyticsEvent {
  // The client clock, so an event queued before an eviction still lands at the right
  // time — PostHog accepts a past `timestamp`. The honest caveat: a machine whose clock
  // is wrong produces events that land at the wrong time and nothing here detects that.
  return { name, props, at: new Date(now).toISOString() }
}
