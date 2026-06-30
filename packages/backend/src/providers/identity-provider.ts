// IdentityProvider boundary over Supabase Auth (DD §5.2, AC 1–4, 7).
// The HTTP layer depends only on the IdentityProvider interface — the Supabase
// implementation is swapped out for a mock in tests (DD-11, inject-collaborators).
import type { SupabaseClient } from '@supabase/supabase-js'
import type { AuthSession } from '@say-again/shared'
import { unauthenticated, serviceUnavailable, validationFailed } from '../services/errors.js'

export interface IdentityProvider {
  signUp(email: string, password: string): Promise<void>
  confirmEmail(email: string, code: string): Promise<AuthSession>
  signIn(email: string, password: string): Promise<AuthSession>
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

export function createSupabaseIdentityProvider(client: SupabaseClient): IdentityProvider {
  return {
    async signUp(email, password) {
      const { error } = await client.auth.signUp({ email, password })
      if (error) {
        if (isUnauthedError(error.message)) throw unauthenticated(error.message, error)
        throw serviceUnavailable('Sign-up is temporarily unavailable.', error)
      }
    },

    async confirmEmail(email, code) {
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
      const { data, error } = await client.auth.signInWithPassword({ email, password })
      if (error) {
        if (isUnauthedError(error.message)) throw unauthenticated('Invalid credentials or unconfirmed email.', error)
        throw serviceUnavailable('Sign-in is temporarily unavailable.', error)
      }
      if (!data.session) throw unauthenticated('No session returned after sign-in.')
      return toAuthSession(data.session)
    },

    async signOut(accessToken) {
      const { error } = await client.auth.admin.signOut(accessToken)
      if (error) {
        // Best-effort: log but don't surface outage — the caller clears locally anyway.
        throw serviceUnavailable('Sign-out is temporarily unavailable.', error)
      }
    },

    async getGoogleAuthorizeUrl(redirectTo) {
      const { data, error } = await client.auth.signInWithOAuth({
        provider: 'google',
        options: { skipBrowserRedirect: true, redirectTo },
      })
      if (error || !data.url) {
        throw serviceUnavailable('Google sign-in is temporarily unavailable.', error ?? undefined)
      }
      return data.url
    },

    async requestPasswordReset(email) {
      const { error } = await client.auth.resetPasswordForEmail(email)
      if (error) {
        throw serviceUnavailable('Password reset is temporarily unavailable.', error)
      }
    },

    async updatePassword(email, code, newPassword) {
      // verifyOtp stores the recovery session in-memory on this client instance (persistSession:false
      // means it won't be written to storage, but the in-memory state is updated). The immediately
      // following updateUser call on the same instance reads that in-memory session.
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
