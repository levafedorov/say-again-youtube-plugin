// What the browser-toolbar icon SAYS about the switch (DD-31, SRS §4.18 AC-99). The state is
// never stored here or anywhere else: this module is a pure projection of the one
// flag — given `enabled`, it puts the toolbar into the matching state, and calling it
// twice with the same value changes nothing.
//
// It talks to a narrow `ActionSurface` seam rather than to `browser.action` directly,
// so the indicator logic can be exercised by a unit test with no Chrome in the room.
// The worker passes the real `browser.action`, which satisfies the seam structurally.

// Off is shown as a badge on the normal icon rather than a greyed-out icon variant:
// no new artwork at four sizes, legible at every icon size, and identical on every
// platform. Lev's call, recorded as a batch question; a greyed icon can be added
// later without touching this file (DW-85).
export const ACTION_BADGE_OFF = 'OFF'

// YouTube's own secondary-text grey, the same value the in-page theme uses for muted
// text (`--sa-text-2` in lib/theme/theme-tokens.css). A neutral badge reads as "idle",
// which is what off means — a red or orange one would read as an error.
export const ACTION_BADGE_OFF_COLOR = '#606060'

// The tooltip is the other half of the indicator, and it is the ONLY home for these
// two strings: `default_title` is deliberately left out of the manifest so the "on"
// wording does not live in two places (DD-31). Each line says the state first and the
// consequence of clicking second, because the state is what the user came to check.
export const ACTION_TITLE_ON = 'SayAgain is on — click to turn it off on YouTube'
export const ACTION_TITLE_OFF = 'SayAgain is off — click to turn it on'

/** Narrow seam over `browser.action` so the state logic is unit-testable without Chrome. */
export interface ActionSurface {
  setBadgeText(details: { text: string }): Promise<void>
  setBadgeBackgroundColor(details: { color: string }): Promise<void>
  setTitle(details: { title: string }): Promise<void>
}

/**
 * The toolbar API this runtime actually has, or `null`.
 *
 * WHAT THIS IS FOR. `background.ts` used to dereference `browser.action` at module scope,
 * and `browser.action.onClicked.addListener` inside `defineBackground`'s body. On a runtime
 * where the API is absent, the first is a `TypeError` thrown while the worker's module is
 * being evaluated — which does not cost the toolbar switch, it costs EVERY listener
 * registered after it: sync, translation, auth, the analytics receiver, the lot. That total
 * collapse is what `DW-86` described, and the difference between it and losing one switch is
 * the difference between an extension that is degraded and one that is dead.
 *
 * WHY IT IS A RUNTIME READ AND NOT A BUILD FLAG (DD-33, decision 6). `import.meta.env.FIREFOX`
 * was available and is rejected: it bakes the answer in at build time, so the Chrome bundle
 * could never take the null branch, no test could reach it through the real path, and the
 * project would be shipping a production escape hatch keyed to a browser name (DD-31 refuses
 * those). Asking the runtime what it has is also the honest question — "does this API exist
 * here" — rather than a stand-in for it.
 *
 * Under this batch's `manifestVersion: 3` pin the null branch is unreachable, because MV3
 * Firefox HAS `browser.action`. It is written anyway, because "unreachable given a build flag
 * someone remembers to pass" and "unreachable by construction" are different claims and only
 * the second survives the next script somebody adds.
 *
 * It checks the three methods rather than just the object's presence, because an API that
 * exists under a different shape is the same failure as one that is missing, arriving one
 * call later.
 *
 * NAMED LIMIT, accepted rather than worked around (DD-33): `onClicked` is not a member of
 * `ActionSurface`, whose shape is fixed by this batch's public interface. So the click
 * registration in `background.ts` is GUARDED by this resolver's answer but still reaches
 * `browser.action.onClicked` itself, one line downstream of the thing that authorises it.
 * Widening `ActionSurface` to carry `onClicked` is the tidier shape and is deferred.
 */
export function resolveActionSurface(): ActionSurface | null {
  try {
    // `browser` is WXT's auto-imported global. `typeof` first, because on a runtime that
    // has no extension APIs at all — which is what a unit test is — a bare reference is a
    // `ReferenceError`, and a resolver that throws is worse than the dereference it exists
    // to prevent.
    if (typeof browser === 'undefined') return null
    const api = (browser as { action?: Partial<ActionSurface> }).action
    if (!api) return null
    if (typeof api.setBadgeText !== 'function') return null
    if (typeof api.setBadgeBackgroundColor !== 'function') return null
    if (typeof api.setTitle !== 'function') return null
    return api as ActionSurface
  } catch {
    // A hostile or half-initialised `browser` object whose `action` getter throws. Same
    // answer as absent: there is no toolbar to project onto.
    return null
  }
}

/**
 * Put the toolbar icon into the state the flag describes: an `OFF` badge and the
 * "it is off" tooltip when off, no badge and the "it is on" tooltip when on.
 *
 * The colour is set BEFORE the text, and only when a badge is actually going to be
 * shown. Before, because the two calls are separate round-trips to the browser and
 * text-then-colour would paint the badge in Chrome's default colour for an instant.
 * Only when off, because a colour for a badge that is not there describes nothing —
 * the next time a badge appears this function sets its colour again anyway.
 */
export async function applyActionState(action: ActionSurface, enabled: boolean): Promise<void> {
  if (!enabled) await action.setBadgeBackgroundColor({ color: ACTION_BADGE_OFF_COLOR })
  await action.setBadgeText({ text: enabled ? '' : ACTION_BADGE_OFF })
  await action.setTitle({ title: enabled ? ACTION_TITLE_ON : ACTION_TITLE_OFF })
}
