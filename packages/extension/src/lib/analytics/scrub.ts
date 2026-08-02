// The client half of the two enforcement points (DD-32).
//
// This module is deliberately a re-export and not a second implementation. The whole
// value of the allowlist is that the client and the backend cannot disagree about it,
// and they can only be guaranteed not to disagree if there is literally one function.
// It lives in `@say-again/shared` — the one package both sides consume — and is
// surfaced here under the path every call site in the extension imports.
//
// `scrubProps` iterates the ALLOWLIST's keys rather than the caller's, so a property
// nobody wrote down cannot be reached and an event with no row yields no properties at
// all. `FORBIDDEN_PROP_KEYS` is the second net over the same ground: it catches
// `phrase_text` and would not catch `phrase`, which is exactly why it is not the first.
export {
  scrubProps,
  FORBIDDEN_PROP_KEYS,
  EVENT_PROPS,
  EVENT_PROP_SPEC,
  MAX_PROP_CHARS,
  isAnalyticsEventName,
} from '@say-again/shared'

export type {
  AnalyticsEvent,
  AnalyticsEventName,
  AnalyticsValue,
  AnalyticsPropSpec,
} from '@say-again/shared'
