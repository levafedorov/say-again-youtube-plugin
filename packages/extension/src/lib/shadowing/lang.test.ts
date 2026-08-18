import { describe, expect, it } from 'vitest'
import { toRecognitionLang, DEFAULT_LANGUAGE } from './lang'

describe('toRecognitionLang', () => {
  it('gives a bare language its region — without one Chrome falls back to its own locale', () => {
    expect(toRecognitionLang('es')).toBe('es-ES')
    expect(toRecognitionLang('fr')).toBe('fr-FR')
    expect(toRecognitionLang('de')).toBe('de-DE')
    expect(toRecognitionLang('it')).toBe('it-IT')
    expect(toRecognitionLang('pt')).toBe('pt-BR')
  })

  it('keeps a region the track already stated', () => {
    expect(toRecognitionLang('pt-PT')).toBe('pt-PT')
    expect(toRecognitionLang('en-GB')).toBe('en-GB')
    expect(toRecognitionLang('es-419')).toBe('es-419')
  })

  it('normalises case and underscores, which caption tracks use interchangeably', () => {
    expect(toRecognitionLang('EN-gb')).toBe('en-GB')
    expect(toRecognitionLang('pt_BR')).toBe('pt-BR')
  })

  it("strips YouTube's auto-generated track prefix", () => {
    expect(toRecognitionLang('a.en')).toBe('en-US')
    expect(toRecognitionLang('asr.de')).toBe('de-DE')
  })

  it('does not mistake a script subtag for a region — the API rejects that pair', () => {
    expect(toRecognitionLang('zh-Hans')).toBe('zh-CN')
    expect(toRecognitionLang('sr-Latn')).toBe(DEFAULT_LANGUAGE)
  })

  it('falls back to English when the track named nothing usable', () => {
    expect(toRecognitionLang('')).toBe(DEFAULT_LANGUAGE)
    expect(toRecognitionLang('   ')).toBe(DEFAULT_LANGUAGE)
    expect(toRecognitionLang(null)).toBe(DEFAULT_LANGUAGE)
    expect(toRecognitionLang(undefined)).toBe(DEFAULT_LANGUAGE)
    expect(toRecognitionLang('qqq')).toBe(DEFAULT_LANGUAGE)
  })
})
