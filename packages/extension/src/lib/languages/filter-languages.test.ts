import { describe, it, expect } from 'vitest'
import { SUPPORTED_LANGUAGES } from '@say-again/shared'
import { filterLanguages } from './filter-languages'

describe('filterLanguages', () => {
  it('empty string → full list', () => {
    expect(filterLanguages('')).toBe(SUPPORTED_LANGUAGES)
  })

  it('whitespace-only → full list', () => {
    expect(filterLanguages('   ')).toBe(SUPPORTED_LANGUAGES)
  })

  it('partial label match (case-insensitive)', () => {
    const results = filterLanguages('russian')
    expect(results).toHaveLength(1)
    expect(results[0].code).toBe('ru')
  })

  it('"ru" matches Russian by code and any label containing "ru"', () => {
    const results = filterLanguages('ru')
    const codes = results.map((l) => l.code)
    expect(codes).toContain('ru')
  })

  it('case-insensitive label match', () => {
    const lower = filterLanguages('english')
    const upper = filterLanguages('ENGLISH')
    const mixed = filterLanguages('EnGlIsH')
    expect(lower).toEqual(upper)
    expect(lower).toEqual(mixed)
    expect(lower[0].code).toBe('en')
  })

  it('no match → empty list', () => {
    expect(filterLanguages('zzzznotexist')).toHaveLength(0)
  })

  it('result items are real SUPPORTED_LANGUAGES entries', () => {
    const results = filterLanguages('German')
    expect(results).toHaveLength(1)
    expect(SUPPORTED_LANGUAGES).toContain(results[0])
  })

  it('returned items have valid SupportedLanguageCode codes', () => {
    const validCodes = SUPPORTED_LANGUAGES.map((l) => l.code)
    const results = filterLanguages('a')
    for (const item of results) {
      expect(validCodes).toContain(item.code)
    }
  })
})
