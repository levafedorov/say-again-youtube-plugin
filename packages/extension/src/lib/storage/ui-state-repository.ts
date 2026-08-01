import { storage } from 'wxt/storage'
import { UI_STATE_DEFAULT, UI_STATE_SCHEMA_VERSION, type UiState } from './ui-state'

// The ONLY module that imports `wxt/storage` for UI state — the ui store goes
// through this repository (DD §4.5 repository abstraction), mirroring
// cards-repository.ts. WXT's version/migrations runs lazily on first getValue,
// so any future migration runs before the store reads (migrate-before-read, A-12).
const uiItem = storage.defineItem<UiState>('local:ui', {
  fallback: UI_STATE_DEFAULT,
  version: UI_STATE_SCHEMA_VERSION, // 6 — cards_panel_open + dashboard_open → deck_open (DD-30)
  migrations: {
    // v2 (Story 6.2): add first_capture_hint_done. Existing installs default to
    // false; the store's mount-time watcher then marks it done immediately for any
    // user who already has saved cards, so returning users never see the hint.
    2: (old: Record<string, unknown>) => ({ ...old, first_capture_hint_done: false }),
    // v3 (Story 6.3): add first_run_language_prompted. Existing installs default to
    // false — the first-run language window shows on their next no-language selection
    // (harmless; it's the same one-time onboarding a fresh install gets).
    3: (old: Record<string, unknown>) => ({ ...old, first_run_language_prompted: false }),
    // v4 (redesign): add cards_panel_open (persist the deck open/closed across nav).
    4: (old: Record<string, unknown>) => ({ ...old, cards_panel_open: false }),
    // v5 (Story 9.2): add dashboard_open — the dashboard deck's own persisted
    // open/closed state, independent of the watch-page panel's (DD-19).
    5: (old: Record<string, unknown>) => ({ ...old, dashboard_open: false }),
    // v6 (DD-30): the two open flags collapse into ONE — `deck_open`. Merge rule:
    // EITHER open means open, so no "open" the user themselves set is ever discarded
    // (an unexpected open is visible and carries its own close affordance; an
    // unexpected close is an absence and reads as a broken deck). Each side is
    // compared with `=== true`, so a missing key, an undefined, or anything an older
    // build left behind reads as false and the result is always a real boolean.
    //
    // This step is deliberately TOTAL — it cannot throw for any input. WXT swallows a
    // rejected migration (`migrate().catch(console.error)`), and a swallowed failure
    // leaves the version meta un-advanced and the record in its v5 shape, so
    // `state.deck_open` would come back `undefined` with nothing on screen to say so.
    // Hence: no JSON.parse, no non-null assertions, no property access that can fail.
    // The old keys are DROPPED rather than spread through — two stale copies of one
    // fact on disk is the very split this change removes.
    6: (old: unknown): UiState => {
      const prev = (old ?? {}) as Record<string, unknown>
      const isTrue = (value: unknown) => value === true
      return {
        sidebar_open: isTrue(prev.sidebar_open),
        current_video_only: isTrue(prev.current_video_only),
        first_capture_hint_done: isTrue(prev.first_capture_hint_done),
        first_run_language_prompted: isTrue(prev.first_run_language_prompted),
        deck_open: isTrue(prev.cards_panel_open) || isTrue(prev.dashboard_open),
      }
    },
  },
})

export function getState(): Promise<UiState> {
  return uiItem.getValue()
}

// Serialize every write through one promise chain, exactly as cards-repository does
// for the card list: a patch is a read-modify-write, and two of them interleaving
// would lose one of the two fields. This module lives for the whole page session
// (only the Vue app + Pinia re-mount per `/watch` navigation), so the chain spans
// navigations.
let writeChain: Promise<unknown> = Promise.resolve()

function enqueue<T>(op: () => Promise<T>): Promise<T> {
  // Run `op` after the current tail settles (success or failure), then keep the
  // chain alive with a swallowed copy so one failed write can't wedge the queue.
  const run = writeChain.then(op, op)
  writeChain = run.catch(() => {})
  return run
}

/**
 * Write ONLY the given fields, leaving every other field as it is on disk (DD-30).
 *
 * The store used to rebuild the whole record from its in-memory refs on every
 * setter, and every mount starts those refs at their defaults and fills them
 * asynchronously — so a surface holding a stale ref wrote staleness back over
 * fields it never touched. With two YouTube tabs open, opening the deck in one and
 * merely toggling "current video only" in the other wrote the deck closed again.
 * Under one shared `deck_open` that is a direct contradiction of what the feature
 * promises, so the fix lives here, at the boundary, rather than in every caller.
 *
 * `chrome.storage` has no compare-and-set, so two tabs writing in the same instant
 * can still interleave between this read and its write; the window shrinks from the
 * lifetime of a mount to one microtask, which is the improvement worth having.
 */
export function patchState(patch: Partial<UiState>): Promise<void> {
  return enqueue(async () => {
    const current = await uiItem.getValue()
    await uiItem.setValue({ ...current, ...patch })
  })
}
