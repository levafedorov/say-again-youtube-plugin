// The ONE seam every analytics call site uses (DD-32).
//
// No call site anywhere reaches a network, a vendor or a queue except through here.
// That is what makes the privacy promise structural instead of remembered: the scrub
// is not advisory, it runs inside this function, so AC-102 holds even for a caller
// that tries to send a phrase.
//
// `track` is synchronous and returns `void`. Everything after the scrub happens in a
// floating promise that cannot reject into the caller (AC-107): a full queue, a dead
// backend, a rejected payload and an absent key are all silent, and a save still saves.
//
// WHERE THE EVENT GOES DEPENDS ON WHERE `track` IS RUNNING, and that is the whole of
// AC-110. `local:analyticsQueue` has exactly ONE writer, the background worker:
//   * in the worker, `track` appends to the queue directly — it IS the writer;
//   * anywhere else, `track` scrubs, mints the uuid, stamps `at`, and sends ONE
//     `runtime.sendMessage`; the worker appends.
// A second writer on a record the drain deletes BY POSITION can put up to fifty
// already-sent events back on disk, or erase a fresh one. A message costs one event in
// the milliseconds before the worker's write, and only if the page is destroyed inside
// that window.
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
import type { AnalyticsSurface, AnalyticsTrackMessage } from '../messaging/analytics-message'

export type { AnalyticsSurface }

// Module-level, therefore per extension context: a content-script container sets it at
// mount, and the background worker never does. This is load-bearing rather than
// cosmetic — see `track` below.
let declaredSurface: AnalyticsSurface | null = null

/**
 * Whether THIS context is the queue's single writer.
 *
 * DECLARED, never inferred — and the inferred default is `false` (DD-33, decision 8).
 *
 * It used to be inferred, as `typeof window === 'undefined'`. That is not a test of "am I
 * the single writer"; it is a test of "am I an MV3 service worker", standing in for it. The
 * stand-in holds on Chrome and is simply WRONG on an entire browser: **a Firefox MV3
 * background is an event page and has a `window`**, so on Gecko the worker's own `track()`
 * calls would decide they are not the writer and send themselves a message that only they
 * could receive. Production was saved from that by `declareAnalyticsWriter()` being the
 * first executable statement in `background.ts` — a convention holding up a rule.
 *
 * So the fallback stops being a second, engine-dependent opinion about the same fact. The
 * fact keeps its single home (the worker's explicit declaration) and everything that has not
 * declared is treated as not the writer.
 *
 * WHY `false` IS THE SAFE DIRECTION, since a default is a guess either way. Failing closed —
 * a context that IS the writer believing it is not — costs one `runtime.sendMessage` hop
 * that lands back in the same context, and MV3 delivers it. Failing open — a context that is
 * NOT the writer believing it is — puts a second writer on a record the drain deletes BY
 * POSITION, which can put up to fifty already-sent events back on disk or erase a fresh one.
 * The two failures are not the same size, and DD-32's whole point is that there is one
 * writer.
 *
 * The inference is deliberately not made mandatory: `declareAnalyticsWriter(true)` is still
 * how the worker states it, and a test can put itself on either side of the split.
 */
let writerOverride: boolean | null = null

function isWriterContext(): boolean {
  return writerOverride ?? false
}

/** Called once by the background worker, at module scope, before anything can raise an
 *  event. Pass `false` to force the sending side (tests only). */
export function declareAnalyticsWriter(isWriter = true): void {
  writerOverride = isWriter
}

/** Test hook: forget the declaration and go back to auto-detection. */
export function resetAnalyticsWriter(): void {
  writerOverride = null
}

/**
 * Declares which surface this context is. Called once by each content-script container
 * at mount.
 *
 * ONLY a context that has declared a surface may start a session — and since the single
 * writer landed, that rule lives in the SHAPE OF THE MESSAGE rather than in this variable
 * alone: what a container declares here is simply what every message from this context
 * then carries, and the worker opens a session only for a message that carries one. So
 * the worker is structurally unable to start a session, having no surface to put in a
 * message it never sends — which is what stops a background sync failure, a machine
 * syncing while nobody is at the keyboard, from inflating the one number this feature
 * exists to measure honestly.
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
 *
 * WHERE the event goes is decided by `isWriterContext()` above: the worker appends, every
 * other context sends one message and writes no storage at all (AC-110).
 */
export function track(name: AnalyticsEventName, props?: Record<string, unknown>): void {
  try {
    // Before the scrub and before the session read: an event that does not exist is not
    // a person doing something, so it must not stamp activity or open a session either.
    if (!isAnalyticsEventName(name)) return
    void raise(name, props ?? {}).catch(() => {
      // Analytics can never break the product (AC-107). A storage failure here is a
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
  const event = toEvent(name, scrubProps(name, props), Date.now())

  if (isWriterContext()) {
    // The worker: append directly, because here `track` is the single writer. The surface
    // it passes is whatever this context declared — which in the real worker is always
    // `null`, since nothing there ever calls `setAnalyticsSurface`. That is the same rule
    // the message carries, applied at the only other door into the queue.
    await appendWithSession(event, declaredSurface)
    return
  }

  // A content script or an extension page: one message, and no storage write at all.
  const message: AnalyticsTrackMessage =
    declaredSurface === null
      ? { type: 'analytics/track', event }
      : { type: 'analytics/track', event, surface: declaredSurface }

  // Fire and forget. A rejection here means there was no receiver — the worker was gone
  // and could not be woken, or the extension is being unloaded — and the event is simply
  // lost. That is the single named residual of the one-writer rule, and it is smaller
  // than what it replaced: MV3 WAKES the worker to deliver a message, so an evicted
  // worker is not a lost event and AC-106 still holds.
  await browser.runtime.sendMessage(message)
}

/**
 * The worker's side of the queue: append the event, opening a session ahead of it when
 * the message that carried it declared a surface and the idle window had lapsed.
 *
 * Exported so `background.ts` can hand it a message's contents. It runs in the worker and
 * nowhere else, which is what makes the read-modify-write on `local:analyticsSession`
 * indivisible: one context, one serialised chain, so two tabs can no longer both conclude
 * that the window has lapsed.
 *
 * It re-validates and re-scrubs what arrives. The sender already did both, from this same
 * module and against the same table, so for our own code this is a no-op — which is the
 * point. It makes "the queue can only ever hold allowlisted properties" a property the
 * single WRITER enforces, rather than one that holds because every sender remembered to.
 * The single-writer rule is about who may write; this is about what may be written, and
 * having gone to the trouble of having one door it would be odd not to check at it.
 */
export function receiveAnalyticsEvent(
  event: AnalyticsEvent,
  surface: AnalyticsSurface | null,
): Promise<void> {
  if (!event || !isAnalyticsEventName(event.name)) return Promise.resolve()
  return appendWithSession(
    { ...event, props: scrubProps(event.name, event.props) },
    surface,
  )
}

async function appendWithSession(
  event: AnalyticsEvent,
  surface: AnalyticsSurface | null,
): Promise<void> {
  // A surface stamps activity, and if the idle window had lapsed it raises
  // `session_started` AHEAD of the caller's own event, so the session opens before the
  // thing that happened inside it. No surface — the worker's own events, a context that
  // never declared — stamps nothing and opens nothing: a background sync failure is not a
  // person using SayAgain.
  //
  // `session_started` itself is excluded so a caller that raises it by hand cannot recurse.
  if (surface !== null && event.name !== 'session_started') {
    const now = Date.parse(event.at)
    const at = Number.isFinite(now) ? now : Date.now()
    const opened = await sessionRepo.touch(at).catch(() => false)
    if (opened) await appendSessionStarted(surface, at)
  }

  await queueRepo.append(event)
}

async function appendSessionStarted(surface: AnalyticsSurface, now: number): Promise<void> {
  // Read in the WORKER, which is also the only context that reads the install id — a page
  // no longer touches the identity repository at all, because the session decision moved
  // here with the queue.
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
  //
  // The uuid is minted HERE, once, where the event is born — not at drain time and not on
  // the backend. That is what makes a resend harmless: the batch that goes a second time
  // after a lost `204` is the same stored record, carrying the same value, so the vendor
  // drops it. Minting it later, anywhere, would give the duplicate a fresh identity and
  // there would be nothing to match on.
  return { name, props, at: new Date(now).toISOString(), uuid: crypto.randomUUID() }
}
