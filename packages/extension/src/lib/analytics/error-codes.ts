// The closed list of codes `error_occurred` may carry (SRS §4.19, DD-32).
//
// Defined in `@say-again/shared` and re-exported here for the same reason `scrub.ts`
// is a re-export: the backend re-applies the allowlist, and `code`'s legal values ARE
// part of that allowlist, so a second copy of the list on the client would be a second
// definition site for a privacy guarantee.
//
// Free text and `Error.message` are forbidden here, not discouraged: today's error
// strings carry card ids and URLs, so a free-text field is the most likely way user
// content would reach a vendor. The price is that a code says WHAT broke and never
// why — a new failure mode needs a new code and a release before it can be counted.
export { ANALYTICS_ERROR_CODES } from '@say-again/shared'
export type { AnalyticsErrorCode } from '@say-again/shared'
