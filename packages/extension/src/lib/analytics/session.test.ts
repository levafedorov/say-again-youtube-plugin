import { describe, it, expect } from 'vitest'

// The 30-minute idle window that turns "the extension remounted" into "a person came back".
// Written from SRS §4.19 ("a ten-video evening is ONE session and not ten") and DD-32's
// `isNewSession(lastActivityAt, now)` contract, plus the published signature.
// The implementation has not been read.

import { isNewSession } from './session'
import { ANALYTICS_SESSION_IDLE_MS } from '../tuning'

const MIN = 60_000

describe('the window is thirty minutes, named in one place', () => {
  it('ANALYTICS_SESSION_IDLE_MS is thirty minutes', () => {
    expect(ANALYTICS_SESSION_IDLE_MS).toBe(30 * MIN)
  })
})

describe('a person who has never used SayAgain starts a session (SRS §4.19, `session_started`)', () => {
  it('no stored activity at all → a new session', () => {
    expect(isNewSession(null, Date.now())).toBe(true)
  })

  it('answers the same for a fresh install whatever the clock says', () => {
    for (const now of [0, 1, Date.now(), 8.64e15]) expect(isNewSession(null, now)).toBe(true)
  })
})

describe('the boundary itself — thirty minutes exactly, and a millisecond either side', () => {
  const now = 1_800_000_000_000

  it('one millisecond under thirty minutes is the SAME session', () => {
    expect(isNewSession(now - ANALYTICS_SESSION_IDLE_MS + 1, now)).toBe(false)
  })

  it('exactly thirty minutes ago is still the same session — the rule is "MORE than 30 minutes"', () => {
    // SRS §4.19 words it as "more than 30 minutes ago". At exactly the window
    // the gap is not yet more than it, so no session starts. Pinning the boundary matters
    // because an off-by-one here is invisible in use and doubles or halves nothing measurable
    // — it just silently reclassifies the busiest moment of every evening.
    expect(isNewSession(now - ANALYTICS_SESSION_IDLE_MS, now)).toBe(false)
  })

  it('one millisecond over thirty minutes is a NEW session', () => {
    expect(isNewSession(now - ANALYTICS_SESSION_IDLE_MS - 1, now)).toBe(true)
  })
})

describe('a ten-video evening is one session, not ten (SRS §4.19, `session_started`)', () => {
  it('ten remounts a few minutes apart never start a second session', () => {
    let last = 1_700_000_000_000
    let starts = 0
    for (let i = 0; i < 10; i++) {
      const now = last + 4 * MIN
      if (isNewSession(last, now)) starts += 1
      last = now
    }
    expect(starts).toBe(0)
  })

  it('a break for lunch and a return in the evening is a second session', () => {
    const morning = 1_700_000_000_000
    const afternoon = morning + 90 * MIN
    expect(isNewSession(morning, afternoon)).toBe(true)
  })

  it('activity every twenty-nine minutes keeps one session alive all day', () => {
    let last = 1_700_000_000_000
    let starts = 0
    for (let i = 0; i < 20; i++) {
      const now = last + 29 * MIN
      if (isNewSession(last, now)) starts += 1
      last = now
    }
    expect(starts).toBe(0)
  })
})

describe('a clock that disagrees with itself does not invent sessions (clock skew)', () => {
  const now = 1_700_000_000_000

  it('a stored timestamp in the future is NOT a new session', () => {
    // Chrome syncs storage across machines and the system clock can jump backwards after an
    // NTP correction. Reading "last activity was ten minutes from now" must not be treated as
    // "it was a long time ago" — which is what a raw `now - last > IDLE` gets right and a
    // `Math.abs` or a subtraction against the wrong operand gets spectacularly wrong.
    expect(isNewSession(now + 10 * MIN, now)).toBe(false)
  })

  it('a timestamp a year in the future is still not a new session', () => {
    expect(isNewSession(now + 365 * 24 * 60 * MIN, now)).toBe(false)
  })

  it('the same instant is not a new session', () => {
    expect(isNewSession(now, now)).toBe(false)
  })

  it('a zero timestamp — the epoch — is a new session, not "never stored"', () => {
    // `0` is falsy, so an implementation testing `if (!lastActivityAt)` treats it the same as
    // `null`. Here they happen to agree, which is why the case is worth having: it agrees for
    // the right reason (1970 is more than thirty minutes ago), and it stays agreeing if the
    // falsiness check is ever replaced.
    expect(isNewSession(0, now)).toBe(true)
  })
})

describe('it is a pure decision and nothing else', () => {
  it('answers a boolean, never a truthy value', () => {
    const answers = [isNewSession(null, 1), isNewSession(0, 1), isNewSession(1, 1)]
    for (const a of answers) expect(typeof a).toBe('boolean')
  })

  it('the same pair always gives the same answer', () => {
    const now = 1_700_000_000_000
    const last = now - 45 * MIN
    for (let i = 0; i < 5; i++) expect(isNewSession(last, now)).toBe(true)
  })

  it('does not throw on nonsense input', () => {
    for (const last of [NaN, Infinity, -Infinity, -1])
      expect(() => isNewSession(last, 1_700_000_000_000), `threw on ${last}`).not.toThrow()
  })
})
