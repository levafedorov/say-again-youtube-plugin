import { surfaceFor, type Surface } from '../youtube/surface-router'

/**
 * What the content script should have mounted in this page RIGHT NOW: the surface the
 * address deserves, or nothing at all when SayAgain is switched off (DD-31).
 *
 * One predicate, asked in all three places the entrypoint used to ask `surfaceFor`
 * directly — the navigation handler, the first mount, and `mountUi`'s post-await
 * guard. That matters more than its size: the post-await guard exists to check that
 * what a mount was authorised to build is still what the page wants, and if it asked a
 * DIFFERENT question from the one that authorised the mount, a flip landing mid-mount
 * would let the UI through the very gate meant to stop it.
 *
 * It is computed from the url and the flag and from nothing else — no remembered
 * state. That is what makes AC-98's "the surface its CURRENT url deserves" fall out
 * instead of being engineered: while off,
 * every navigation still routes here and resolves to `null`, so when the flag flips
 * back on the caller simply asks again with the address the tab is on now. There is
 * nothing to be stale, because there is nothing kept.
 */
export function targetSurface(url: string, enabled: boolean): Surface | null {
  return enabled ? surfaceFor(url) : null
}
