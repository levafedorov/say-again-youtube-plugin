import { describe, expect, it, vi, beforeEach } from 'vitest'

// `wxt/storage` reaches for the extension APIs the moment an item is defined, which no
// plain unit test has. The fake below is the house pattern (see
// `storage/install-id-repository.test.ts`) trimmed to the one item this module defines.
const store = new Map<string, unknown>()
vi.mock('wxt/storage', () => ({
  storage: {
    defineItem: (key: string, opts: { fallback: unknown }) => ({
      getValue: async () => (store.has(key) ? store.get(key) : opts.fallback),
      setValue: async (v: unknown) => {
        store.set(key, v)
      },
    }),
  },
}))

const { coerceLanguage, DEFAULT_LANGUAGE, SHADOWING_LANGUAGES, loadLanguage, saveLanguage } =
  await import('./lang')

beforeEach(() => store.clear())

describe('coerceLanguage', () => {
  it('keeps a code that is still offered', () => {
    expect(coerceLanguage('es-ES')).toBe('es-ES')
  })

  it('falls back to the default for a code we no longer offer', () => {
    expect(coerceLanguage('xx-XX')).toBe(DEFAULT_LANGUAGE)
  })

  it('falls back for anything that is not a string', () => {
    expect(coerceLanguage(undefined)).toBe(DEFAULT_LANGUAGE)
    expect(coerceLanguage(42)).toBe(DEFAULT_LANGUAGE)
    expect(coerceLanguage(null)).toBe(DEFAULT_LANGUAGE)
  })
})

describe('remembering the choice', () => {
  it('reads back what was saved', async () => {
    await saveLanguage('fr-FR')
    expect(await loadLanguage()).toBe('fr-FR')
  })

  it('gives the default when nothing was ever saved', async () => {
    expect(await loadLanguage()).toBe(DEFAULT_LANGUAGE)
  })

  it('never hands back a code that is no longer offered, even if one is on disk', async () => {
    await saveLanguage('xx-XX')
    expect(await loadLanguage()).toBe(DEFAULT_LANGUAGE)
  })
})

describe('SHADOWING_LANGUAGES', () => {
  it('offers the default', () => {
    expect(SHADOWING_LANGUAGES.some((l) => l.code === DEFAULT_LANGUAGE)).toBe(true)
  })

  it('offers the languages the experiment was asked for', () => {
    const codes = SHADOWING_LANGUAGES.map((l) => l.code)
    for (const wanted of ['es-ES', 'fr-FR', 'de-DE', 'it-IT', 'pt-BR']) {
      expect(codes).toContain(wanted)
    }
  })

  it('has no duplicate codes — a duplicate makes the picker pick the wrong row', () => {
    const codes = SHADOWING_LANGUAGES.map((l) => l.code)
    expect(new Set(codes).size).toBe(codes.length)
  })

  it('uses BCP-47 language-REGION tags, which is what the speech API expects', () => {
    for (const l of SHADOWING_LANGUAGES) expect(l.code).toMatch(/^[a-z]{2}-[A-Z]{2}$/)
  })
})
