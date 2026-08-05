// The ONE place the extension asks "what has the user selected inside this root?" (DD-33).
//
// WHY A MODULE EXISTS FOR ONE EXPRESSION. Reading a selection that lives inside a shadow
// tree has no standard answer that both engines implement, and the two vendor behaviours
// point in OPPOSITE directions:
//
//   * Chromium implements the non-standard `ShadowRoot.getSelection()`, and its
//     `window.getSelection()` re-scopes a shadow-internal selection up to the HOST — so the
//     document-level read comes back anchored on a light-DOM `<div>` and the phrase is gone.
//   * Gecko has no `ShadowRoot.getSelection()` at all, and its `window.getSelection()`
//     hands back the shadow-internal range as it is.
//
// So `root.getSelection?.() ?? window.getSelection()` is correct on both engines TODAY —
// measured on 2026-08-05 in Firefox 151 against the real strip topology, with a genuine
// mouse drag, returning `"bravo charlie delta"` byte-identical to Chromium. **Capture is
// not broken on Firefox, and this module is not a fix for a bug.**
//
// What it is a fix for is that the expression is correct BY ACCIDENT, and the accident is
// one vendor keeping a behaviour the Selection-plus-Shadow-DOM specification defines away:
// the spec's answer is re-scoping, which is what Chromium already does. The day Gecko
// converges, that expression starts returning a selection anchored OUTSIDE the strip, and a
// call site that then reads `range.toString()` gets a phrase taken from the wrong nodes —
// silently, with no error, on the product's central action. And the expression was written
// out three times (`RollingSubtitles.vue`, `use-selection-overlay.ts`,
// `use-subtitle-capture.ts`), so the day it needs correcting it needs correcting in three
// places that nothing links together.
//
// THIS MODULE THEREFORE DOES NOT GUESS AND DOES NOT ASK WHICH ENGINE IT IS ON. It asks each
// candidate in turn and returns the first one whose range ACTUALLY RESOLVES inside the root
// it was asked about; if none does, it returns `null`. A converged Gecko then costs `null`
// — no capture, plainly nothing — instead of a wrong phrase. That is the same self-verifying
// idiom as DD-22's navigation trigger and DD-23's "acceptance is checked, not assumed", and
// it is chosen for the same reason: a browser check answers "who are you", which goes stale,
// while a capability check answers "did that work", which cannot.
//
// WHAT THIS SEAM DELIBERATELY CANNOT DO. The standards-track answer is
// `Selection.getComposedRanges({ shadowRoots })`, which returns `StaticRange[]` — a function
// whose return type is `Selection | null` cannot express it. It could not be preferred yet
// in any case: `getComposedRanges` arrives in Firefox 142, fourteen versions above the 128
// floor this batch sets. The migration to a range-returning seam is recorded as T-71.
//
// A NAMED RESIDUAL: `null` here is indistinguishable from "the user selected nothing", so if
// a future engine change does turn capture off on Firefox, no telemetry sees it (DD-33,
// consequences).

/**
 * Everything this module needs from a root, stated structurally rather than by DOM type.
 *
 * The declared parameter type is `ShadowRoot | Document` because those are the only two
 * things any call site passes, but the checks below are all `typeof … === 'function'`: the
 * seam must survive a root that is neither (an element's `getRootNode()` on a detached
 * subtree returns the element itself) by failing closed rather than by throwing into a
 * mouseup handler.
 */
interface SelectionRoot {
  getSelection?: () => Selection | null
  contains?: (node: Node | null) => boolean
  defaultView?: Window | null
  ownerDocument?: Document | null
}

/**
 * The selection the user has made INSIDE `root`, or `null`.
 *
 * Candidates are tried in order — the root's own `getSelection()` first, then the root's
 * window — and each one is VERIFIED before it is returned: its first range must resolve to
 * a node the root contains. An unverifiable candidate (no range at all, a root that cannot
 * answer `contains`, a getter that throws) is not returned; it is skipped, and when every
 * candidate is skipped the answer is `null`.
 *
 * Never throws. It is called from mouseup and selectionchange handlers, where an exception
 * would take the rest of the handler — the seek suppression, the overlay teardown — with it.
 */
export function getSelectionWithin(root: ShadowRoot | Document | null): Selection | null {
  if (!root) return null
  const target = root as unknown as SelectionRoot

  // Root first, then window. The order is not a preference between engines — both are
  // verified identically — it is that the root-scoped read is the more precise question,
  // so when both would verify, the answer that was asked about this exact tree wins.
  for (const candidate of [ownSelection(target), windowSelection(target)]) {
    if (candidate && resolvesWithin(candidate, target)) return candidate
  }
  return null
}

/** `ShadowRoot.getSelection()` / `Document.getSelection()` where the root implements it. */
function ownSelection(root: SelectionRoot): Selection | null {
  try {
    return typeof root.getSelection === 'function' ? root.getSelection() : null
  } catch {
    return null
  }
}

/**
 * `window.getSelection()`, taken from the root's OWN view rather than from the ambient
 * global — the strip lives in the top document today, but a seam that reaches for a global
 * `window` is one that quietly reads the wrong document the first time anything of ours is
 * mounted inside a frame. The ambient global is the last resort, and it is what makes this
 * reachable from a test with no DOM.
 */
function windowSelection(root: SelectionRoot): Selection | null {
  try {
    const view =
      root.defaultView ??
      root.ownerDocument?.defaultView ??
      (globalThis as { window?: Window }).window ??
      null
    return view && typeof view.getSelection === 'function' ? view.getSelection() : null
  } catch {
    return null
  }
}

/**
 * Does this selection actually live inside this root?
 *
 * `getRangeAt(0)` rather than a `rangeCount` test, because a real `Selection` throws
 * `IndexSizeError` when there is no range and the try/catch already has to be here — one
 * rule ("ask for the range; no range means no answer") instead of two.
 *
 * A root that cannot answer `contains` returns `false`, not `true`: the whole point of the
 * module is that an unverified candidate is never handed back.
 */
function resolvesWithin(selection: Selection, root: SelectionRoot): boolean {
  try {
    if (typeof selection.getRangeAt !== 'function') return false
    const range = selection.getRangeAt(0)
    if (!range) return false
    if (typeof root.contains !== 'function') return false
    return root.contains(range.commonAncestorContainer)
  } catch {
    return false
  }
}
