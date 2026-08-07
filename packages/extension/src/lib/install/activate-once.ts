// Deciding WHETHER this worker should activate the already-open tabs, and saying WHY (DD-34).
//
// `activate-open-tabs.ts` answers "which tabs, which files, which order". This answers the question
// in front of it: this worker has just started — is now one of the moments a YouTube tab might be
// holding none of our code?
//
// THE FOUR MOMENTS, and why one event cannot name them. A matching tab can be without a content
// script after an **install**, an **update**, a **disable → enable** from `chrome://extensions`,
// and a **browser restart**. `runtime.onInstalled` reports the first two and is silent for the
// other two — measured: after the card's enable toggle a new worker starts and no `onInstalled`
// arrives at all. So the trigger cannot be that event alone, which is what left "enabled, and
// nothing works until a reload" only half fixed.
//
// WHAT THE OTHER TWO HAVE IN COMMON is not an event but a lifetime: in both, the extension has just
// been (re)loaded, so `chrome.storage.session` is empty. Session storage is cleared when the
// extension is disabled, reloaded, updated or the browser restarts, and it SURVIVES the service
// worker being evicted and revived — the distinction that makes it the right instrument, because
// worker revival is the one worker start that must NOT re-inject. Measured: five worker instances
// in four minutes, each reading its predecessor's marker; eviction is roughly once a minute, so
// re-injecting per worker start would remount the interface several times an hour, which is the
// cost DD-34 refused and the reason a plain "do it at every start" is wrong.
//
// WHY BOTH TRIGGERS AND NOT THE MARKER ALONE — the single most important decision in this file.
// A marker-only design is more elegant and would cover all four moments in one line. It also bets
// item C1's original case on the ONE clause that could not be measured: "session storage is cleared
// on reload and update" is Chrome's documentation, not an observation, because no test rig can
// reload or update a flag-loaded extension. If that clause were wrong, the marker would be present
// on an update, the routine would skip, and the defect this whole item exists to fix would come
// back SILENTLY. So `onInstalled` keeps its own trigger and runs regardless of the marker:
//
//   * clause true  → the worker-start path finds no marker, runs, and `onInstalled` then finds the
//                    work already done in this worker and skips. One run.
//   * clause false → the worker-start path finds the marker and declines; `onInstalled` runs anyway,
//                    because an install or an update is a positive statement that the extension has
//                    just changed. One run.
//
// One run under either reading. That is belt-and-braces on purpose, over a sentence nobody has been
// able to verify.

/** Why an activation ran. Carried into the durable record so a reader can tell the cases apart. */
export type ActivationTrigger = 'install' | 'update' | 'first-worker-start-since-enable'

/**
 * How long the worker-start path waits before acting, so that `onInstalled` — which arrives within
 * one or two milliseconds of the worker's module being evaluated, measured — gets to name the
 * reason when there is one.
 *
 * WITHOUT THIS DELAY THE FEATURE STILL WORKS AND THE RECORD LIES. The worker-start call is made
 * synchronously while the entrypoint's body runs, so it would always reach the claim first and
 * every install and every update would be filed as `first-worker-start-since-enable` — burying the
 * very distinction the record was added to make. The delay costs nothing where it applies: on
 * install and update `onInstalled` acts immediately and this timer finds the work done, and in the
 * two cases where no event ever comes (disable → enable, restart) a quarter of a second is
 * invisible against a page the user has not looked at yet — and far inside the ~5 s that restored
 * tabs take to finish loading.
 *
 * If the event were ever slower than this, the outcome is a MISLABELLED record, never a missed or
 * doubled activation: the module-scope guard below still allows exactly one run per worker.
 */
export const ACTIVATION_TRIGGER_GRACE_MS = 250

export interface ActivateOnceDeps {
  /** Takes the once-per-enable-session slot; `true` when THIS call took it. Never rejects. */
  claimActivation: () => Promise<boolean>
  /** Performs the activation and records it. Called at most once per worker. */
  activate: (trigger: ActivationTrigger) => Promise<void>
  /** Told about a failure. Nothing user-visible depends on this succeeding. */
  onError: (err: unknown, trigger: ActivationTrigger) => void
}

/**
 * Builds the one function both triggers call. At most one activation per worker instance, and at
 * most one per enable-session except where `onInstalled` deliberately overrides that (above).
 *
 * EVERY CALL IS SERIALISED ON ONE CHAIN, and that is not tidiness. The two callers can arrive
 * within a millisecond or two of each other — the entrypoint's body calls one while `onInstalled`
 * is already queued — and both begin with an asynchronous claim. Unserialised, both would read
 * "not done yet", both would pass the guard, and the page would take two injections in the same
 * task, which is precisely the case where WXT's handshake annihilates both content scripts and the
 * tab ends with no interface at all. The `done` flag is only meaningful if nothing can interleave
 * between reading it and setting it.
 */
export function createActivateOnce(
  deps: ActivateOnceDeps,
): (trigger: ActivationTrigger) => Promise<void> {
  let doneInThisWorker = false
  let chain: Promise<unknown> = Promise.resolve()

  return async (trigger) => {
    // THE WAIT LIVES HERE, INSIDE THE RETURNED FUNCTION, and it is asymmetric BY TRIGGER: the
    // worker-start path waits, `install` and `update` never do. That asymmetry is the whole point —
    // it is what makes "the lifecycle event names the reason when there is one" a rule this function
    // enforces, rather than an accident of which of two timers a queue happens to run first.
    //
    // It was briefly wired in the entrypoint instead, and that was wrong in a way worth recording:
    // the entrypoint is the one file nothing can test, so the wait was unreachable by any assertion,
    // and dropping it would have left every visible behaviour intact while the activation record
    // filed every install as a plain worker start — the only report of this path lying about every
    // install, silently, for ever.
    //
    // DELIBERATELY BEFORE JOINING THE CHAIN, not inside it. The chain serialises, so waiting inside
    // would make the worker-start call hold the queue for the whole grace and force `onInstalled` to
    // wait behind it — the exact inversion of what the grace is for, and it would then activate under
    // the wrong trigger anyway.
    if (trigger === 'first-worker-start-since-enable') {
      await new Promise<void>((resolve) => setTimeout(resolve, ACTIVATION_TRIGGER_GRACE_MS))
    }

    const run = chain.then(async () => {
      // ONE GUARD AROUND THE WHOLE BODY. Every failure goes to `onError` and the promise still
      // resolves, because the callers are lifecycle handlers with nothing above them to catch: an
      // escaping rejection would surface as an unhandled rejection in the worker and nothing else.
      // It covers the CLAIM as well as the activation, and that is the point — the claim reaches
      // `browser.storage`, which in a dying worker is simply `undefined`, so it throws
      // SYNCHRONOUSLY, before any promise exists. `try` here catches both shapes. Relying on the
      // storage seam's own "never rejects" promise would rest this protection on one comment in
      // another file, and the first edit to that repository would turn a silent skip into an
      // unhandled rejection.
      try {
        // Already activated by the other trigger in this same worker. The ordinary outcome on an
        // install or an update: `onInstalled` acts, and the grace timer then finds nothing to do.
        if (doneInThisWorker) return

        const won = await deps.claimActivation()

        // An earlier worker in this enable-session already did it, so this is a worker REVIVAL —
        // the one worker start that must not re-inject. `install` and `update` fall through
        // regardless: see the note on both triggers above.
        if (!won && trigger === 'first-worker-start-since-enable') return

        // Set BEFORE awaiting the activation, so a second trigger arriving while it is still in
        // flight cannot start a second one. The chain makes that safe to reason about.
        doneInThisWorker = true
        await deps.activate(trigger)
      } catch (err) {
        // Whatever failed, the flag's state is left as it is: an activation that got as far as
        // being claimed is not retried, for the same reason the claim is written first — a retry
        // loop on a once-a-minute revival would remount the interface in front of the user, and the
        // un-retried failure is the floor that existed before this feature.
        deps.onError(err, trigger)
      }
    })
    chain = run.catch(() => {})
    return run
  }
}
