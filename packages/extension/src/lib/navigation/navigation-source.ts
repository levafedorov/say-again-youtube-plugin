// DD-22 — the platform seam for "a single-page navigation completed".
//
// Deliberately NOT a method on VideoPlayerAdapter: that interface is a
// query/command surface (§4.2 — queries return null, commands return boolean,
// never throw), while this is subscription-shaped and owns a listener lifetime.
// It is a sibling adapter, so a future non-YouTube platform supplies its own
// implementation without widening the player contract.
export interface NavigationSource {
  /**
   * Start listening for completed navigations. The handler receives the URL the
   * platform settled on. Returns an unsubscribe function; calling it twice is safe.
   *
   * Implementations must never throw out of the handler path and must not depend
   * on any payload the platform attaches to its event (see the YouTube one for why).
   */
  subscribe(onNavigate: (url: string) => void): () => void
}
