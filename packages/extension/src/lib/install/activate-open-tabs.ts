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
  queryTabs: (urlPatterns: string[]) => Promise<Array<{ id?: number }>>
  injectScript: (opts: {
    tabId: number
    files: string[]
    world: 'MAIN' | 'ISOLATED'
  }) => Promise<void>
  /** Per-tab failure is normal and never fatal — a tab may close mid-injection. */
  onError: (err: unknown, tabId: number | undefined) => void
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
 * Injects every declared content script into every already-open matching tab, MAIN world
 * before ISOLATED, and never rejects.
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
 * **Why MAIN goes first, and why the order is the whole design.** The transcript path depends
 * on the sniffer having patched `window.fetch` and `XMLHttpRequest.prototype` BEFORE anything
 * asks the player for a caption body. On an already-loaded page the page has already made
 * whatever timedtext request it was going to make, so the sniffer's buffer is empty — and that
 * emptiness is exactly what makes the isolated side's `forceFreshFetch` fire: it self-gates on
 * the buffer, finds nothing, and performs the off→on caption toggle that makes YouTube
 * re-request `/api/timedtext` (DD-16). That forced re-request is the ONLY body this tab will
 * ever produce. Inject the isolated app first and the toggle can be issued into an unpatched
 * page: the response is fetched, the sniffer never sees it, and the strip stays empty for the
 * life of the tab with no error anywhere. So the injections are AWAITED in order, per tab.
 * Across tabs they run in parallel — the ordering rule is about one document, and serialising
 * tabs would buy nothing.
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

  // Nothing to inject, or nowhere that may be injected into. Both are returns rather than
  // errors, and the SECOND one is a safety rule rather than tidiness: `tabs.query({ url: [] })`
  // does not mean "no tabs", it means the filter is empty — so querying on an empty pattern
  // list would hand us tabs we have no business touching. The guard against a manifest that
  // stopped declaring content scripts at all is the built-manifest assertion beside the
  // build-target checks, not a runtime complaint nobody would read (DD-34).
  if (batches.length === 0 || urlPatterns.length === 0) return { ...EMPTY }

  let tabs: Array<{ id?: number }>
  try {
    tabs = await deps.queryTabs(urlPatterns)
  } catch (err) {
    deps.onError(err, undefined)
    return { ...EMPTY }
  }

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
