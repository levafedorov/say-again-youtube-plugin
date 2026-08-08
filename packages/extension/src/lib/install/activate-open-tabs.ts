// Activating the YouTube tabs that were ALREADY OPEN when the extension was installed or
// updated (AC-111, FR43, A-24, DD-34).
//
// The defect this exists for, stated once: Chrome injects a `content_scripts` entry only into
// documents that BEGIN LOADING after the install or the update. A YouTube tab the user was
// already watching therefore contains no SayAgain code at all — not a stale copy, not an inert
// one, none. No strip, no deck tab, no capture, and nothing in the page that could report the
// absence. Until this module the only cure was a page reload, and nothing told the user that.
//
// It also answers the question that looks like an alternative and is not: switching the
// on/off flag OFF by default would have fixed nothing. The only thing inside a page that
// reacts to `local:extensionEnabled` is the content script's own `storage.onChanged` watch
// (DD-31) — and a tab that never received a content script HAS NO WATCH, so flipping the flag
// in either direction from any tab reaches nothing in it. The injection below is precisely
// what creates that watch. Off-by-default would have changed which state the empty tab was in
// and still required the reload.
//
// Lifted out of `background.ts` behind an injected seam for the reason `createAnalyticsFlusher`,
// `registerUninstallUrl` and `createActionProjection` were: nothing inside that entrypoint is
// reachable by a test, and `runtime.onInstalled` cannot be dispatched from one either. So the
// decision — WHICH files, into WHICH tabs, in WHICH order — lives here where a test can hold
// it, and the entrypoint keeps only the listener and the four real browser calls (`DW-90`).

/**
 * One content script as the manifest declares it — read from the manifest, never hardcoded,
 * so a WXT output rename fails the unit test instead of silently injecting nothing.
 */
export interface DeclaredContentScript {
  js?: string[]
  matches?: string[]
  world?: 'MAIN' | 'ISOLATED'
}

export interface ActivateOpenTabsDeps {
  getContentScripts: () => DeclaredContentScript[]
  /**
   * `status` is the tab's loading state — `'complete'`, `'loading'` or (Chrome only)
   * `'unloaded'`. It is NOT one of the permission-gated `Tab` fields: Chrome gates exactly
   * `url`, `pendingUrl`, `title` and `favIconUrl` behind `tabs`/host permissions, and Gecko
   * gates `url`, `title` and `favIconUrl`. So reading it costs no permission — which matters,
   * because `tabs` DOES carry a user-facing warning and would disable every installed copy
   * pending re-acceptance, the exact property `scripting` was chosen for not having.
   */
  queryTabs: (urlPatterns: string[]) => Promise<Array<{ id?: number; status?: string }>>
  injectScript: (opts: {
    tabId: number
    files: string[]
    world: 'MAIN' | 'ISOLATED'
  }) => Promise<void>
  /** Per-tab failure is normal and never fatal — a tab may close mid-injection. */
  onError: (err: unknown, tabId: number | undefined) => void
  /**
   * A trace of what this routine SAW and DECIDED, so that a run which does nothing becomes
   * distinguishable from a run that never happened. Optional only so the shape stays
   * back-compatible; production passes it.
   *
   * WHY IT EXISTS WHEN THE THREE COUNTS ARE ALREADY RETURNED: because the counts cannot say why
   * they are zero. `tabsSeen: 0` is ambiguous between "no YouTube tab was open at all" and "tabs
   * were open and every one of them was skipped as still loading" — skipped tabs sit outside all
   * three counts by design (see the filter below). Those two readings have opposite fixes.
   * DD-34's promise that the counts "are for a log and a test" bought nothing while no log
   * existed: every failure on this path was indistinguishable from success from the outside,
   * which is how a broken activation (AC-111) reached Lev's checkpoint looking fine.
   */
  onDetail?: (step: string, data: Record<string, unknown>) => void
}

export interface ActivateOpenTabsResult {
  tabsSeen: number
  tabsActivated: number
  tabsFailed: number
}

/**
 * The manifest's own default for a `content_scripts` entry that names no world. Written out
 * because the ordering below turns on it: an entry read as `MAIN` by mistake would be injected
 * BEFORE the sniffer and the transcript would be lost with nothing to say so.
 */
const DEFAULT_WORLD = 'ISOLATED' as const

/** MAIN strictly before ISOLATED — see `activateOpenTabs`'s note on why this is the design. */
const WORLD_ORDER = ['MAIN', DEFAULT_WORLD] as const

const EMPTY: ActivateOpenTabsResult = { tabsSeen: 0, tabsActivated: 0, tabsFailed: 0 }

/**
 * Injects every declared content script into every already-open matching tab that has FINISHED
 * LOADING, MAIN world before ISOLATED, and never rejects. A tab still loading is skipped, and
 * see the note at the filter for why that is correctness rather than thrift.
 *
 * **Why the manifest is the file list.** WXT derives every output name from its entrypoint's
 * file name, so "which files are SayAgain's content scripts" already has a definition site:
 * the manifest WXT generates. An array of paths written out here would be a second one, and
 * the two would diverge the first time an entrypoint is added or renamed — in the WORSE
 * direction, because an added third entrypoint would simply not be injected, the tab would be
 * half-activated, and nothing would say so. A wrong path at least throws and reaches
 * `onError`. Reading the manifest also carries `matches` and `world` along with the files, so
 * the tab query and the ordering rule are derived from the same one source.
 *
 * **Why MAIN goes first, and why the order is the whole design.** On an already-loaded page the
 * page has already made whatever timedtext request it was going to make, so the only body this
 * tab will ever produce is the one YouTube makes when the caption track is re-selected — and the
 * whole of that machinery (`autoEnableCaptions`, `forceFreshFetch`, the off→on toggle, the
 * in-flight latch) lives in the SNIFFER, in the MAIN world, because only that world can call
 * `#movie_player`'s methods. The isolated app's entire part is to POST a request for it:
 * `requestAutoEnableCaptions` in `lib/capture/transcript-source-mainworld-body.ts` does nothing
 * else.
 *
 * That is what makes the order load-bearing, and it is a LOST MESSAGE rather than an unpatched
 * fetch. The app posts that request exactly ONCE, from `App.vue`'s `onMounted`, and there is
 * exactly one call site of it in the codebase — grep `requestAutoEnableCaptions` to confirm that
 * is still true before relying on it. A `postMessage` with no listener is not an error and is not
 * queued — it
 * is simply gone. So inject the app first and the request goes out into a page where no sniffer
 * is listening yet: nothing toggles, no `/api/timedtext` is ever requested, no body is ever
 * captured, and **nothing re-issues the request** — the strip stays empty for the life of that
 * tab with nothing in any log. Note what does NOT happen, so nobody looks for it: there is no CC
 * flicker (nothing toggled) and YouTube's own captions are not left hidden either, because the
 * hiding is driven by our strip actually drawing (`RollingSubtitles.vue`'s `watch(active, …)` →
 * `setNativeCaptionsHidden`) and it never draws. The failure is silent in both directions, which
 * is exactly why the order must not be "simplified" by someone who has checked that no fetch is
 * in flight. So the injections are AWAITED in order, per tab. Across tabs they run in parallel —
 * the ordering rule is about one document, and serialising tabs would buy nothing.
 *
 * **Browser-blind and flag-blind, both deliberately.** No `browser` check: Gecko already
 * injects into already-open tabs itself, so this run is merely redundant there and is absorbed
 * by WXT's invalidation handshake — and asking "which engine am I on" is the build-time branch
 * DD-33 refused. No read of the on/off flag either: the flag has ONE enforcement boundary, the
 * content script's own gate (DD-31), and a tab injected while SayAgain is off mounts nothing
 * and sits there holding the storage watch that lets the NEXT flip reach it. Gating here would
 * put the switch's policy in a second place and defeat its own purpose.
 *
 * **Never rejects, and never throws.** The caller is a lifecycle listener with nothing to
 * await and nowhere to report to. Every failure — the manifest read, the tab query, one tab —
 * goes to `onError` and is counted; the result is always resolved.
 */
export async function activateOpenTabs(deps: ActivateOpenTabsDeps): Promise<ActivateOpenTabsResult> {
  let declared: DeclaredContentScript[]
  try {
    declared = deps.getContentScripts() ?? []
  } catch (err) {
    // `runtime.getManifest()` is synchronous and local, so this is close to impossible. It is
    // caught anyway because the contract above says never throws, and a lifecycle listener has
    // no `catch` of its own to fall back on.
    deps.onError(err, undefined)
    return { ...EMPTY }
  }

  // One executeScript call per WORLD, not per entry: `files` is injected in the order given,
  // so grouping preserves each world's declaration order while keeping the awaited MAIN →
  // ISOLATED boundary — the one ordering that matters — as exactly two steps.
  const batches = WORLD_ORDER.map((world) => ({
    world,
    files: declared
      .filter((script) => (script.world ?? DEFAULT_WORLD) === world)
      .flatMap((script) => script.js ?? []),
  })).filter((batch) => batch.files.length > 0)

  // The union of every declared match pattern, de-duplicated, first appearance kept. This is
  // what confines the whole routine to YouTube (AC-111: a tab that is not a YouTube tab is
  // untouched) and it needs no `tabs` permission — `*://*.youtube.com/*` is already a host
  // permission, which is what `tabs.query({ url })` reads.
  const urlPatterns = [...new Set(declared.flatMap((script) => script.matches ?? []))]

  // What the manifest actually reported, before any of it is acted on. This is the line that
  // separates "the manifest named no content scripts" and "a WXT rename left the file list
  // empty" from every other way of doing nothing.
  deps.onDetail?.('plan', {
    declaredCount: declared.length,
    batches: batches.map((batch) => ({ world: batch.world, files: batch.files })),
    urlPatterns,
  })

  // Nothing to inject, or nowhere that may be injected into. Both are returns rather than
  // errors, and the SECOND one is a safety rule rather than tidiness: `tabs.query({ url: [] })`
  // does not mean "no tabs", it means the filter is empty — so querying on an empty pattern
  // list would hand us tabs we have no business touching. The guard against a manifest that
  // stopped declaring content scripts at all is the built-manifest assertion beside the
  // build-target checks, not a runtime complaint nobody would read (DD-34).
  if (batches.length === 0 || urlPatterns.length === 0) {
    deps.onDetail?.('nothing-to-inject', {
      why: batches.length === 0 ? 'no declared content script had any js file' : 'no match pattern',
    })
    return { ...EMPTY }
  }

  let queried: Array<{ id?: number; status?: string }>
  try {
    queried = await deps.queryTabs(urlPatterns)
  } catch (err) {
    deps.onError(err, undefined)
    return { ...EMPTY }
  }

  // A TAB THAT HAS NOT FINISHED LOADING IS THE ONE TAB THIS ROUTINE MUST LEAVE ALONE, and it is
  // a correctness rule rather than an optimisation.
  //
  // THE REASON IS AN ASYMMETRY OF COSTS, NOT A CLAIM ABOUT WHAT CHROME IS DOING. `status` says
  // whether loading has finished; it does NOT say when loading BEGAN, so it cannot tell a tab
  // that started loading after the install (Chrome will inject into it) from one that started
  // before (Chrome will not). We therefore cannot know which case we are in — and do not need to,
  // because the two mistakes are not the same size. Skipping a tab Chrome will not serve forgoes
  // an improvement and leaves it as it was: inert until reloaded, exactly as before this item
  // existed. Injecting into a tab Chrome IS serving DESTROYS the interface Chrome had already put
  // there. So we skip on uncertainty, which is DD-34's argument. (The residual gap — a tab
  // mid-load at the moment of install stays inert until a reload — is recorded in `srs.md` §4.20's
  // fence and in DD-34; it is not restated here.)
  //
  // What destroying it looks like, since "a second copy is harmless" is the intuition to kill:
  // the injection lands a SECOND copy beside the declarative one, and when the
  // two land in the same task WXT's single-instance handshake does not pick a winner, it
  // annihilates both: `ContentScriptContext` identifies "my own started-message" by POSITION —
  // `listenForNewerScripts({ ignoreFirstEvent: true })` — so the second instance consumes the
  // first instance's message as its own, then reads its OWN message as "a newer script started"
  // and invalidates itself, having already invalidated the first. Measured in the harness on
  // 2026-08-07: two `content` starts 1 ms apart, and `say-again-ui` never appears again for the
  // life of the tab. Not a blink and not a late mount — no interface at all, which is the very
  // defect this item exists to remove, reintroduced in a narrower window.
  //
  // AN ABSENT `status` MEANS INJECT, deliberately fail-open — the same reasoning as
  // `world ?? 'ISOLATED'` above. A runtime that does not report the field must not silently turn
  // the whole routine off; the cost of injecting into a tab we could not classify is one
  // remount, while the cost of skipping every tab is the bug we came to fix, in every tab.
  // Chrome's `'unloaded'` (a discarded tab) is skipped along with `'loading'`: it has no
  // renderer to inject into, and activating it makes Chrome load it fresh — declaratively.
  //
  // A SKIPPED TAB IS OUTSIDE ALL THREE COUNTS, which is why the filter runs before them. It is
  // not a failure — nothing went wrong and nobody needs telling — and counting it as `seen` and
  // then as neither activated nor failed would break the invariant that those three add up,
  // which is what makes a genuinely dropped tab visible.
  const tabs = queried.filter((tab) => tab.status === undefined || tab.status === 'complete')

  // THE MOST IMPORTANT LINE IN THE TRACE, because it is the one the counts cannot reconstruct:
  // every tab the query returned, with the `status` that decided its fate. `queried: 0` means no
  // matching tab was open; `queried: 1, injectable: 0` means one was and we declined it, and the
  // status says why. Those two look identical in the result (`tabsSeen: 0`) and have opposite
  // fixes.
  deps.onDetail?.('tabs', {
    queried: queried.length,
    injectable: tabs.length,
    seen: queried.map((tab) => ({
      id: tab.id,
      status: tab.status ?? '(not reported)',
      injecting: tab.status === undefined || tab.status === 'complete',
    })),
  })

  const outcomes = await Promise.all(
    tabs.map(async (tab) => {
      const tabId = tab.id
      if (tabId === undefined) {
        // A tab the browser will not name cannot be injected into. Reported through the same
        // channel as any other per-tab failure — which is why `onError`'s second argument is
        // allowed to be undefined — and counted as a failure, so `tabsSeen` always equals
        // `tabsActivated + tabsFailed` and a silent shortfall is not representable.
        deps.onError(new Error('an open matching tab has no id, so it cannot be activated'), undefined)
        return false
      }
      try {
        for (const batch of batches) {
          await deps.injectScript({ tabId, files: batch.files, world: batch.world })
        }
        return true
      } catch (err) {
        // Ordinary: a tab may close, navigate away, or be a page Chrome refuses to script
        // (an interstitial, a crashed renderer) between the query and the injection. It costs
        // that tab and no other — which is why the tabs run in `Promise.all` with the failure
        // caught INSIDE each one rather than around the whole set.
        deps.onError(err, tabId)
        return false
      }
    }),
  )

  const tabsActivated = outcomes.filter(Boolean).length
  return {
    tabsSeen: tabs.length,
    tabsActivated,
    tabsFailed: outcomes.length - tabsActivated,
  }
}
