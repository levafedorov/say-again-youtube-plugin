// IdentityProvider boundary over Supabase Auth (DD §5.2, AC 1–4, 7).
// The HTTP layer depends only on the IdentityProvider interface — the Supabase
// implementation is swapped out for a mock in tests (DD-11, inject-collaborators).
import { isAuthRetryableFetchError, type SupabaseClient } from '@supabase/supabase-js'
import type { AuthSession } from '@say-again/shared'
import { unauthenticated, serviceUnavailable, validationFailed } from '../services/errors.js'

export interface IdentityProvider {
  signUp(email: string, password: string): Promise<void>
  confirmEmail(email: string, code: string): Promise<AuthSession>
  signIn(email: string, password: string): Promise<AuthSession>
  refreshSession(refreshToken: string): Promise<AuthSession>
  signOut(accessToken: string): Promise<void>
  getGoogleAuthorizeUrl(redirectTo: string): Promise<string>
  requestPasswordReset(email: string): Promise<void>
  updatePassword(email: string, code: string, newPassword: string): Promise<void>
}

// Supabase error messages that map to unauthenticated (AC3, AC4).
// We match substrings rather than exact strings so minor wording changes don't break it.
const UNCONFIRMED_PATTERNS = ['email not confirmed', 'email_not_confirmed']
const INVALID_CREDENTIAL_PATTERNS = ['invalid login credentials', 'invalid_credentials']
const INVALID_OTP_PATTERNS = ['token has expired or is invalid', 'otp_expired', 'token is invalid']

function isUnauthedError(msg: string): boolean {
  const lower = msg.toLowerCase()
  return (
    UNCONFIRMED_PATTERNS.some((p) => lower.includes(p)) ||
    INVALID_CREDENTIAL_PATTERNS.some((p) => lower.includes(p)) ||
    INVALID_OTP_PATTERNS.some((p) => lower.includes(p))
  )
}

// The entire AC8-vs-AC9 decision (Task 0). A refresh failure is a TRANSIENT outage
// (AC8 → 503, keep running on cache, NO sign-out) ONLY when it is a network/
// retryable error, a 5xx from the Auth server, or a 429 rate-limit. EVERYTHING
// ELSE — any other 4xx auth error: the refresh token is invalid, revoked, or
// expired — is a DEFINITIVE reject (AC9 → 401, sign out). We classify by error
// TYPE/STATUS, not by message text: supabase-js flags network+5xx as
// AuthRetryableFetchError and carries the HTTP status on AuthApiError. A 429
// (`over_request_rate_limit`) is NOT retryable per supabase-js but is transient —
// treating it as a reject would sign a valid user out during a refresh burst
// (exactly when a 429 is most likely). Defaulting any OTHER unclassified auth
// error to REJECT (not outage) is deliberate — a mis-classified outage would loop
// forever refreshing a dead session, while a real transient error is caught here.
function isTransientRefreshError(error: unknown): boolean {
  if (isAuthRetryableFetchError(error)) return true
  const status = (error as { status?: number }).status
  if (typeof status === 'number' && (status >= 500 || status === 429)) return true
  return (error as { code?: string }).code === 'over_request_rate_limit'
}

function toAuthSession(session: {
  access_token: string
  refresh_token: string
  expires_at?: number
  expires_in?: number
  user: { id: string; email?: string | null }
}): AuthSession {
  return {
    accessToken: session.access_token,
    refreshToken: session.refresh_token,
    // expires_at is unix seconds; fall back to expires_in offset from now
    expiresAt: session.expires_at ?? Math.floor(Date.now() / 1000) + (session.expires_in ?? 3600),
    user: {
      id: session.user.id,
      email: session.user.email ?? '',
    },
  }
}

// Takes a FACTORY, not a client instance. Every auth operation runs on a FRESH,
// short-lived client that is discarded when the call returns. This is a security
// requirement, not a convenience:
//   1. supabase-js stores the session returned by verifyOtp/signInWithPassword in
//      the client's in-memory auth state (persistSession:false only skips disk),
//      after which it sends the USER's JWT (role: authenticated) as Authorization.
//      A shared/long-lived client would then leak that identity into every later
//      request — either onto the service-role data client (RLS 403s, or worse a
//      privilege downgrade on a write) or across concurrent requests.
//   2. A per-operation client has no shared mutable session, so simultaneous
//      sign-ins/recoveries from different users can never interleave. The recovery
//      flow's verifyOtp→updateUser pair share ONE such client, so updateUser acts
//      strictly on the session that this request's verifyOtp established.
// The data client (cards/profiles/translations) is a SEPARATE instance that never
// touches auth, so it stays pure service-role — the single enforcement boundary.
export function createSupabaseIdentityProvider(
  createClient: () => SupabaseClient,
): IdentityProvider {
  return {
    async signUp(email, password) {
      const client = createClient()
      const { error } = await client.auth.signUp({ email, password })
      if (error) {
        if (isUnauthedError(error.message)) throw unauthenticated(error.message, error)
        throw serviceUnavailable('Sign-up is temporarily unavailable.', error)
      }
    },

    async confirmEmail(email, code) {
      const client = createClient()
      // type: 'email' is correct for OTP signup confirmation per Supabase JS SDK docs.
      const { data, error } = await client.auth.verifyOtp({
        email,
        token: code,
        type: 'email',
      })
      if (error) {
        if (isUnauthedError(error.message)) throw unauthenticated('Invalid or expired code.', error)
        throw serviceUnavailable('Email confirmation is temporarily unavailable.', error)
      }
      if (!data.session) throw unauthenticated('No session returned after email confirmation.')
      return toAuthSession(data.session)
    },

    async signIn(email, password) {
      const client = createClient()
      const { data, error } = await client.auth.signInWithPassword({ email, password })
      if (error) {
        if (isUnauthedError(error.message)) throw unauthenticated('Invalid credentials or unconfirmed email.', error)
        throw serviceUnavailable('Sign-in is temporarily unavailable.', error)
      }
      if (!data.session) throw unauthenticated('No session returned after sign-in.')
      return toAuthSession(data.session)
    },

    async refreshSession(refreshToken) {
      // Fresh per-operation client (Story 3.5 factory) — a refresh must not
      // pollute the service-role data client. Supabase rotates the refresh token
      // by default, so the response carries a NEW refresh token; toAuthSession
      // maps the whole new session and the worker persists it (AC5/AC11).
      const client = createClient()
      const { data, error } = await client.auth.refreshSession({ refresh_token: refreshToken })
      if (error) {
        if (isTransientRefreshError(error)) {
          throw serviceUnavailable('Session refresh is temporarily unavailable.', error)
        }
        throw unauthenticated('Session expired. Please sign in again.', error)
      }
      if (!data.session) throw unauthenticated('No session returned after refresh.')
      return toAuthSession(data.session)
    },

    async signOut(accessToken) {
      const client = createClient()
      const { error } = await client.auth.admin.signOut(accessToken)
      if (error) {
        // Best-effort: log but don't surface outage — the caller clears locally anyway.
        throw serviceUnavailable('Sign-out is temporarily unavailable.', error)
      }
    },

    async getGoogleAuthorizeUrl(redirectTo) {
      const client = createClient()
      const { data, error } = await client.auth.signInWithOAuth({
        provider: 'google',
        // prompt=select_account forces Google to show the account chooser every
        // time instead of silently reusing an already-authorized account.
        options: {
          skipBrowserRedirect: true,
          redirectTo,
          queryParams: { prompt: 'select_account' },
        },
      })
      if (error || !data.url) {
        throw serviceUnavailable('Google sign-in is temporarily unavailable.', error ?? undefined)
      }
      return data.url
    },

    async requestPasswordReset(email) {
      const client = createClient()
      const { error } = await client.auth.resetPasswordForEmail(email)
      if (error) {
        throw serviceUnavailable('Password reset is temporarily unavailable.', error)
      }
    },

    async updatePassword(email, code, newPassword) {
      // ONE fresh client for the whole recovery operation. verifyOtp stores the
      // recovery session in-memory on THIS client; the immediately following
      // updateUser call on the SAME instance reads that session. Because the
      // client is created per request and never shared, a concurrent sign-in from
      // another user cannot overwrite the session between these two calls.
      const client = createClient()
      const { data, error: verifyError } = await client.auth.verifyOtp({
        email,
        token: code,
        type: 'recovery',
      })
      if (verifyError || !data.session) {
        if (verifyError && isUnauthedError(verifyError.message)) {
          throw unauthenticated('Invalid or expired code.', verifyError)
        }
        if (verifyError) {
          throw serviceUnavailable('Password update is temporarily unavailable.', verifyError)
        }
        throw serviceUnavailable('Password update is temporarily unavailable.')
      }
      const { error: updateError } = await client.auth.updateUser({ password: newPassword })
      if (updateError) {
        if (updateError.code === 'same_password') {
          throw validationFailed('New password must differ from the current password.', updateError)
        }
        throw serviceUnavailable('Password update is temporarily unavailable.', updateError)
      }
    },
  }
}
