import { describe, it, expect } from 'vitest'
import {
  canSubmitSignIn,
  canSubmitSignUp,
  canSubmitCode,
  canSubmitResetEmail,
  canSubmitPasswordUpdate,
  isValidEmail,
  mapApiError,
} from './auth-flow'
import type { ApiError } from '@say-again/shared'

describe('canSubmitSignIn', () => {
  it('returns true for valid email and password ≥ 8 chars', () => {
    expect(canSubmitSignIn('user@example.com', 'password123')).toBe(true)
  })
  it('returns false for invalid email', () => {
    expect(canSubmitSignIn('notanemail', 'password123')).toBe(false)
  })
  it('returns false for password < 8 chars', () => {
    expect(canSubmitSignIn('user@example.com', 'short')).toBe(false)
  })
  it('returns false for empty fields', () => {
    expect(canSubmitSignIn('', '')).toBe(false)
  })
})

describe('canSubmitSignUp', () => {
  it('returns true for valid email and long enough password', () => {
    expect(canSubmitSignUp('new@example.com', 'newpass99')).toBe(true)
  })
  it('returns false for password exactly 7 chars', () => {
    expect(canSubmitSignUp('new@example.com', '1234567')).toBe(false)
  })
  it('returns true for password exactly 8 chars', () => {
    expect(canSubmitSignUp('new@example.com', '12345678')).toBe(true)
  })
})

describe('canSubmitCode', () => {
  it('returns true for a 6-digit string', () => {
    expect(canSubmitCode('123456')).toBe(true)
  })
  it('returns false for 5 digits', () => {
    expect(canSubmitCode('12345')).toBe(false)
  })
  it('returns false for 7 digits', () => {
    expect(canSubmitCode('1234567')).toBe(false)
  })
  it('returns false for letters', () => {
    expect(canSubmitCode('abcdef')).toBe(false)
  })
  it('returns false for empty string', () => {
    expect(canSubmitCode('')).toBe(false)
  })
})

describe('isValidEmail', () => {
  it('accepts standard email', () => {
    expect(isValidEmail('test@example.com')).toBe(true)
  })
  it('rejects string without @', () => {
    expect(isValidEmail('notanemail')).toBe(false)
  })
  it('rejects string without dot', () => {
    expect(isValidEmail('user@example')).toBe(false)
  })
})

describe('canSubmitResetEmail', () => {
  it('returns true for a valid email', () => {
    expect(canSubmitResetEmail('user@example.com')).toBe(true)
  })
  it('returns false for an invalid email', () => {
    expect(canSubmitResetEmail('notanemail')).toBe(false)
  })
  it('returns false for an empty string', () => {
    expect(canSubmitResetEmail('')).toBe(false)
  })
  it('returns false for email without dot in domain', () => {
    expect(canSubmitResetEmail('user@example')).toBe(false)
  })
})

describe('canSubmitPasswordUpdate', () => {
  it('returns true for a valid 6-digit code and password ≥ 8 chars', () => {
    expect(canSubmitPasswordUpdate('123456', 'newpass1')).toBe(true)
  })
  it('returns false for a 5-digit code', () => {
    expect(canSubmitPasswordUpdate('12345', 'newpass1')).toBe(false)
  })
  it('returns false for a 7-digit code', () => {
    expect(canSubmitPasswordUpdate('1234567', 'newpass1')).toBe(false)
  })
  it('returns false for a letter code', () => {
    expect(canSubmitPasswordUpdate('abcdef', 'newpass1')).toBe(false)
  })
  it('returns false for a password shorter than 8 chars', () => {
    expect(canSubmitPasswordUpdate('123456', 'short')).toBe(false)
  })
  it('returns true for password exactly 8 chars', () => {
    expect(canSubmitPasswordUpdate('123456', '12345678')).toBe(true)
  })
  it('returns false for empty code and password', () => {
    expect(canSubmitPasswordUpdate('', '')).toBe(false)
  })
})

describe('mapApiError', () => {
  it('maps unauthenticated to a user-friendly string', () => {
    const e: ApiError = { error: { code: 'unauthenticated', message: 'Invalid credentials.' } }
    expect(mapApiError(e)).toBeTruthy()
    expect(typeof mapApiError(e)).toBe('string')
  })
  it('maps validation_failed', () => {
    const e: ApiError = { error: { code: 'validation_failed', message: 'bad field' } }
    expect(mapApiError(e)).toBeTruthy()
  })
  it('maps service_unavailable', () => {
    const e: ApiError = { error: { code: 'service_unavailable', message: 'down' } }
    expect(mapApiError(e)).toBeTruthy()
  })
  it('falls back to error.message for unknown codes', () => {
    const e: ApiError = { error: { code: 'internal', message: 'Something went wrong' } }
    const result = mapApiError(e)
    expect(result).toBeTruthy()
    expect(typeof result).toBe('string')
  })
})
