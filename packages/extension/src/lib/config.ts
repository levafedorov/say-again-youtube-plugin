// Single accessor for build-time public configuration (DD §5.5). Never import
// import.meta.env.* scattered across files — go through here.
export const BACKEND_URL: string =
  import.meta.env.WXT_BACKEND_URL ?? 'http://localhost:3000'

// Stripe hosted Payment Link URL (Story 4.2, DD §5.5). A PUBLIC build-time value —
// the webhook + client_reference_id do the real trust work, so this is safe
// client-side. Unlike BACKEND_URL there is NO sensible default: an empty string
// means "unset", and the worker MUST refuse to open a broken tab (surfacing a
// non-blocking error instead) rather than construct a malformed URL (AC12). Deploy
// injects WXT_STRIPE_PAYMENT_LINK (no .env in the repo — same as WXT_BACKEND_URL, T-32).
export const STRIPE_PAYMENT_LINK: string =
  import.meta.env.WXT_STRIPE_PAYMENT_LINK ?? ''

// True in dev builds only. Gates chatty diagnostics that would be noise in a user's
// console — never behavior. There is no production counterpart on purpose: the
// extension ships no runtime escape hatches (see the dev-only transcript overlay).
export const IS_DEV: boolean = import.meta.env.DEV

// The review player relay page (Epic 12, DD-27). Defaults to the backend that serves
// it; overridable because the relay is a static asset and may later sit behind a CDN
// on its own host — and because the e2e harness must serve it over https (a page on
// https://www.youtube.com cannot frame an http origin: mixed content is blocked before
// the request is even made).
export const REVIEW_RELAY_URL: string =
  import.meta.env.WXT_REVIEW_RELAY_URL ?? `${BACKEND_URL}/review-player.html`
