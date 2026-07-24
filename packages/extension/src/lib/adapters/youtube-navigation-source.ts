import type { NavigationSource } from '../navigation/navigation-source'

// The event YouTube's own router fires once it has settled a new page. Verified
// live (2026-07-24, both a search→watch and a watch→watch navigation, plus the
// back button): dispatched on `ytd-app` with bubbles+composed, so it reaches
// `window`, and — unlike a URL diff — it does NOT fire for YouTube's cosmetic URL
// churn on the same video (dropping `?t=`, adding `&pp=`), which is what used to
// rebuild the app and flicker the deck replica (DD-20, Story 10.3).
const YT_NAVIGATE_FINISH = 'yt-navigate-finish'

// All knowledge of how YouTube announces navigation lives here (DD-22). If YouTube
// renames the event, this file is the only thing to fix — and until it is fixed the
// watchdog in createNavigationTrigger keeps navigation working off the URL poll.
export class YouTubeNativeNavigationSource implements NavigationSource {
  subscribe(onNavigate: (url: string) => void): () => void {
    // Capture phase on window: first in the propagation path, so a page script that
    // stops the event on its way up cannot hide navigation from us.
    //
    // We deliberately read only `window.location.href` and never `event.detail`.
    // The detail is a page-created object: in Firefox's isolated world Xray vision
    // hides its properties, and in Chrome it is an unowned YouTube internal. The
    // event's OCCURRENCE is the signal; the URL comes from the DOM we already share.
    const handler = () => onNavigate(window.location.href)
    window.addEventListener(YT_NAVIGATE_FINISH, handler, true)
    return () => window.removeEventListener(YT_NAVIGATE_FINISH, handler, true)
  }
}
