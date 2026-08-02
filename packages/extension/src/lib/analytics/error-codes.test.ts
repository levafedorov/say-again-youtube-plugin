import { describe, it, expect } from 'vitest'

// `error_occurred` carries a code from a closed list and never a message (AC A2.9, AC-102,
// SRS §4.19). The reason the list is the requirement rather than a preference is written down
// in the journal: today's error text carries card ids and video URLs, so a free-text field is
// the single most likely way user content leaks.
//
// Written from the acceptance criteria and the union fixed in the batch journal; the module
// itself has not been read.

import { ANALYTICS_ERROR_CODES } from './error-codes'
import type { AnalyticsErrorCode } from './error-codes'
import { scrubProps, MAX_PROP_CHARS } from './scrub'

/** The failures AC A2.9 says the list must cover "at minimum", in the criterion's own order. */
const REQUIRED: Array<[string, AnalyticsErrorCode]> = [
  ['the UI failing to mount at all', 'ui_mount_failed'],
  ['YouTube no longer announcing navigation', 'navigation_watchdog_fired'],
  ['a save failing', 'save_failed'],
  ['a delete failing', 'delete_failed'],
  ['an outbox enqueue failing', 'outbox_enqueue_failed'],
  ['a sync pass failing', 'sync_pass_failed'],
  ['the sign-in merge failing', 'merge_failed'],
  ['the review player dropping to text-only', 'review_player_unavailable'],
  ['a backend contract mismatch', 'backend_contract_mismatch'],
]

describe('the list covers every failure AC A2.9 named', () => {
  for (const [plain, code] of REQUIRED) {
    it(`counts ${plain}`, () => {
      expect(ANALYTICS_ERROR_CODES, `no code for: ${plain}`).toContain(code)
    })
  }
})

describe('it is a closed list, and a code is a label rather than a message', () => {
  it('is a non-empty array of strings', () => {
    expect(Array.isArray(ANALYTICS_ERROR_CODES)).toBe(true)
    expect(ANALYTICS_ERROR_CODES.length).toBeGreaterThanOrEqual(REQUIRED.length)
    for (const code of ANALYTICS_ERROR_CODES) expect(typeof code).toBe('string')
  })

  it('has no duplicates — two names for one failure would split its count in half', () => {
    expect(new Set(ANALYTICS_ERROR_CODES).size).toBe(ANALYTICS_ERROR_CODES.length)
  })

  it('every code is a short snake_case label, not prose', () => {
    // The shape is the enforcement: a code that can hold a sentence can hold a card id. A
    // regex that admits only lowercase words and underscores admits neither a URL nor a stack.
    for (const code of ANALYTICS_ERROR_CODES) {
      expect(code, `${code} is not a snake_case label`).toMatch(/^[a-z][a-z0-9_]*$/)
      expect(code.length, `${code} is longer than the shared property cap`).toBeLessThanOrEqual(MAX_PROP_CHARS)
    }
  })

  it('no code contains a colon, a slash, a space or a digit run that looks like an id', () => {
    for (const code of ANALYTICS_ERROR_CODES) {
      expect(code).not.toContain(':')
      expect(code).not.toContain('/')
      expect(code).not.toContain(' ')
      expect(code).not.toMatch(/\d{3,}/)
    }
  })
})

describe('the codes and the scrubber agree — the list is usable, not decorative', () => {
  it('every code on the list survives a scrub of error_occurred', () => {
    for (const code of ANALYTICS_ERROR_CODES)
      expect(scrubProps('error_occurred', { code }), `${code} was dropped by the scrubber`).toEqual({ code })
  })

  it('nothing that is not on the list survives', () => {
    for (const junk of ['', 'unknown', 'SAVE_FAILED', 'save_failed ', 'save-failed', 'Error: save failed'])
      expect(scrubProps('error_occurred', { code: junk }), `${junk} survived`).toEqual({})
  })

  it('error_occurred carries a code and nothing else — no message, no detail, no stack', () => {
    const out = scrubProps('error_occurred', {
      code: 'save_failed',
      message: 'QuotaExceededError while saving card 7f3a',
      detail: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      stack: 'at foo (bar.ts:1:1)',
      cause: 'disk full',
    })
    expect(out).toEqual({ code: 'save_failed' })
  })
})
