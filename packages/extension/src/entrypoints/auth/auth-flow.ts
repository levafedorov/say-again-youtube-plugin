// Pure auth-page state/validation logic (DD-11 ~70% target for pure logic).
// No DOM, no Vue reactivity, no browser APIs — unit-testable in isolation.
import type { ApiError } from '@say-again/shared'

// The auth screens are typed by `AuthState` (AuthPage.vue); the old `AuthView` union
// was orphaned by the Story 6.5 restyle and removed.

export function canSubmitSignIn(email: string, password: string): boolean {
  return isValidEmail(email) && password.length >= 8
}

export function canSubmitSignUp(email: string, password: string): boolean {
  return isValidEmail(email) && password.length >= 8
}

export function canSubmitCode(code: string): boolean {
  return /^\d{6}$/.test(code)
}

export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
}

export function canSubmitResetEmail(email: string): boolean {
  return isValidEmail(email)
}

export function canSubmitPasswordUpdate(code: string, newPassword: string): boolean {
  return /^\d{6}$/.test(code) && newPassword.length >= 8
}

// Map a backend { error: { code, message } } response to a user-visible string.
export function mapApiError(body: ApiError): string {
  switch (body.error.code) {
    case 'unauthenticated':
      return 'Invalid code, email, or password.'
    case 'validation_failed':
      return 'Please check the details you entered.'
    case 'service_unavailable':
      return 'The service is temporarily unavailable. Please try again later.'
    default:
      return body.error.message || 'Something went wrong. Please try again.'
  }
}
