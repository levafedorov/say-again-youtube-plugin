// Auth request/response contract shared between backend and extension (DD §5.3, DD-12).
// Zod 4 Mini schemas for runtime validation; static types inferred from the same source.
import * as z from 'zod/mini'

export const SignUpRequestSchema = z.object({
  email: z.string().check(z.email()),
  password: z.string().check(z.minLength(8)),
})

export const SignInRequestSchema = z.object({
  email: z.string().check(z.email()),
  password: z.string().check(z.minLength(8)),
})

export const ConfirmEmailRequestSchema = z.object({
  email: z.string().check(z.email()),
  code: z.string().check(z.regex(/^\d{6}$/, { error: 'code must be a 6-digit number' })),
})

// Allowlist: only browser extension redirect origins (*.chromiumapp.org, *.extensions.allizom.org).
// Supabase's redirect allowlist is the primary enforcement; this is defence-in-depth.
export const OAuthRequestSchema = z.object({
  redirectTo: z.string().check(
    z.url(),
    z.regex(
      /^https:\/\/[a-z0-9-]+\.(chromiumapp\.org|extensions\.allizom\.org)\//i,
      { error: 'redirectTo must be a browser extension redirect URL' },
    ),
  ),
})

export const PasswordResetRequestSchema = z.object({
  email: z.string().check(z.email()),
})

export const PasswordUpdateRequestSchema = z.object({
  email: z.string().check(z.email()),
  code: z.string().check(z.regex(/^\d{6}$/, { error: 'code must be a 6-digit number' })),
  newPassword: z.string().check(z.minLength(8)),
})

// Body for POST /auth/refresh (Story 3.6, AC11). The worker sends the stored
// refresh token; the backend exchanges it for a fresh AuthSession through Node
// (the client never calls Supabase to refresh — DD §5.2).
export const RefreshRequestSchema = z.object({
  refreshToken: z.string().check(z.minLength(1)),
})

export type SignUpRequest = z.infer<typeof SignUpRequestSchema>
export type SignInRequest = z.infer<typeof SignInRequestSchema>
export type ConfirmEmailRequest = z.infer<typeof ConfirmEmailRequestSchema>
export type OAuthRequest = z.infer<typeof OAuthRequestSchema>
export type PasswordResetRequest = z.infer<typeof PasswordResetRequestSchema>
export type PasswordUpdateRequest = z.infer<typeof PasswordUpdateRequestSchema>
export type RefreshRequest = z.infer<typeof RefreshRequestSchema>

// Normalized session returned by confirm-email and signin, forwarded to the background worker.
// refreshToken included now; Story 3.6 consumes it for token refresh — not built here.
export interface AuthSession {
  accessToken: string
  refreshToken: string
  expiresAt: number
  user: {
    id: string
    email: string
  }
}
