// The one fact behind the browser-toolbar switch (DD-31): is SayAgain switched on
// for YouTube pages on this device?
//
// The default lives in its own module, apart from the repository, for the same
// reason `ui-state.ts` sits apart from `ui-state-repository.ts` (DD §4.5): it is the
// answer a caller needs when it CANNOT read storage. The content script's gate falls
// back to it when the read fails — a storage blip must not look like an uninstall —
// and pulling it in must not drag `wxt/storage` along with it.
//
// `true` is the product decision, not an implementation detail: an install that has
// never been clicked behaves exactly as it did before the switch existed (AC-97).
// Nothing writes this value at install time; there is no stored record until the
// first toggle, and until then every reader gets this fallback.
export const EXTENSION_ENABLED_DEFAULT = true
