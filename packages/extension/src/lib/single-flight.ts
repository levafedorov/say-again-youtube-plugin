// One pass at a time, and never a request silently dropped (DW-52).
//
// THE PROBLEM THIS EXISTS FOR. The translation retry pass is woken from four places — the
// once-a-minute retry alarm, the cards storage watch, the manual `translate/retry` message and
// the worker's own start. Three of those can land on top of each other, and one of them wakes
// the pass with the pass's OWN writes: a completed translation patches the card, the card list
// changes, the watch fires, and a second pass starts while the first is still walking its list.
// Both passes read the same still-`pending` card and both send it to `POST /translate`, so the
// paid vendor is billed twice for one phrase — both requests miss the server's cache at the
// same instant, which is exactly why the cache does not save us here. The two passes then write
// the retry bookkeeping (`attempts` / `nextAttemptAt`) over each other, because each rebuilt the
// whole map from the snapshot it read when it started.
//
// WHY DROPPING THE SECOND REQUEST IS NOT THE ANSWER, and this is the whole design. A plain
// "already running, go away" guard fixes the double charge and introduces a slower bug in its
// place: a card that becomes pending WHILE a pass is running — the ordinary case of saving a
// phrase mid-pass — has its wake-up thrown away, and then waits up to a full minute for the next
// alarm with nothing at all happening. So a request that arrives during a pass is REMEMBERED and
// causes exactly one more pass afterwards. N requests during one pass cost one extra pass, not N
// and not zero: a trailing coalesce, not a queue.
//
// This is the shape `runSync` in the background entrypoint has carried by hand for as long as the
// outbox has had a watch; it is written out here, behind a seam, because nothing in that file is
// reachable by a test — the same reason `install/activate-once.ts`, `toolbar/action-projection.ts`
// and
// `analytics/drain.ts` are seams. `runSync`'s own copy is deliberately NOT converted to this one
// (recorded as deferred): it carries three extra conditions this seam has no opinion about — only
// chase after a pass that actually drained, flush analytics at the end, and re-read the outbox
// before chasing — and rewriting a working latch would risk the sync path for nothing visible.

export interface SingleFlightDeps {
  /**
   * The work to serialise. Called with no arguments and at most once at a time.
   *
   * IT OWNS ITS OWN FAILURES. There is no `onError` here and that is deliberate: every caller
   * above this seam is a lifecycle handler — an alarm, a storage watch, a message listener —
   * with nothing above IT to catch anything, and a trailing pass has no caller at all, so a
   * rejection it produced could only ever become an unhandled rejection in the worker. So `run`
   * is expected to report and absorb its own failures, and this seam treats a rejection as an
   * anomaly it must survive rather than as a signal it can deliver.
   */
  run: () => Promise<void>
}

export interface SingleFlight {
  /**
   * Ask for a pass. The returned promise settles when a pass that COVERS this request has
   * finished — the one it starts when nothing is running, or the trailing one when something is.
   *
   * So it never resolves early and never claims work that has not been done yet, and a caller
   * that has to answer somebody (the manual Retry message) can simply answer when it settles.
   * What it does NOT promise is exclusivity: several requests can share one covering pass, which
   * is the whole point of the coalesce.
   *
   * Never rejects — see `run` above for why there is nowhere for a rejection to go. A failed
   * pass still counts as covering: the outcome is the pass's to report, not this seam's.
   */
  trigger: () => Promise<void>
}

export function createSingleFlight(deps: SingleFlightDeps): SingleFlight {
  let inFlight = false
  // The callers waiting for a pass that has not started yet, i.e. everyone who asked while one
  // was running. Non-empty IS the "one more pass is owed" flag — there is no separate boolean,
  // so the promise a caller is holding and the decision to run again can never disagree.
  let waitingForNextPass: Array<() => void> = []

  async function pass(): Promise<void> {
    // Set BEFORE anything can await, so two triggers arriving in the same task — the alarm and
    // the watch firing off one another is precisely that — cannot both find `false`. An `async`
    // body runs synchronously up to its first `await`, so by the time this function has returned
    // its promise to the caller the latch is already closed.
    inFlight = true

    // Taken at the START, which is what makes "covered" mean what it says: these callers asked
    // before this pass began, so this pass will see whatever they were asking about. Anyone
    // arriving from here on is asking about a state this pass may already have read past, and is
    // owed the NEXT one instead — that is the whole trailing coalesce, in two lines.
    const covered = waitingForNextPass
    waitingForNextPass = []

    try {
      await deps.run()
    } catch {
      // Swallowed on purpose, and it is not a shrug: `run` owns its failures (above), so a
      // rejection reaching here means that contract was broken. The one thing this seam must not
      // do about it is leave the latch shut — a single thrown pass would then wedge translation
      // for the whole life of the worker, which is a far worse outcome than a lost error line.
    } finally {
      inFlight = false
    }

    for (const answer of covered) answer()

    // The trailing pass, and it runs WHATEVER the last one did. `runSync` chases only after a
    // pass that actually drained, because chasing a failed sync spends a token refresh on a
    // network that has just proved itself unhealthy. That reasoning does not transfer: this pass
    // spends nothing on a card that is not due (the backoff bookkeeping is read from storage
    // first and an undue card is skipped without a request), and the outcome it would skip is
    // the one where `runPass` never reached its own alarm bookkeeping — so declining to chase
    // could strand a pending card with no armed alarm behind it. Any policy richer than this
    // belongs to `run`, which is the thing that knows what a failure meant.
    //
    // ONE trailing pass however many requests arrived, because they are all waiting on the same
    // list and this consumes the list whole. N wake-ups during a pass cost one extra pass, not N.
    //
    // IT TERMINATES, which is worth saying out loud for a routine whose own writes wake it: a
    // trailing pass only earns another one if something triggered while it ran, and the trigger
    // this seam exists for — the cards watch — fires only when the pass CHANGED a card, i.e.
    // when one more card left `pending`. That is a strictly decreasing count.
    if (waitingForNextPass.length > 0) {
      // Un-awaited: the callers it belongs to are holding their own promises, and `pass` never
      // rejects (the catch above), so there is no floating rejection to handle either.
      void pass()
    }
  }

  return {
    trigger() {
      if (inFlight) {
        return new Promise<void>((resolve) => {
          waitingForNextPass.push(resolve)
        })
      }
      return pass()
    },
  }
}
