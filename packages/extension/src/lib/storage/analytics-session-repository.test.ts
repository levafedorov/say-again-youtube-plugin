import { describe, it, expect, beforeEach, vi } from 'vitest'

// The one shared `lastActivityAt` that decides whether a `session_started` is owed
// (SRS §4.19, DD-32). It lives in storage rather than in each tab precisely so that a
// second open tab reads the first tab's fresh stamp and starts no session of its own.
//
// Written from SRS §4.19 and DD-32's description of the read-modify-write; the repository's code
// has not been read. `touch(now)` is read as "stamp activity at `now` and answer whether that
// activity opened a new session" — the only reading that makes `Promise<boolean>` useful to
// the single caller DD-32 names.

const fake = vi.hoisted(() => ({
  store: new Map<string, unknown>(),
  keys: [] as string[],
  opts: new Map<string, Record<string, unknown> | undefined>(),
}))

vi.mock('wxt/storage', () => {
  const turn = () => new Promise<void>((resolve) => setImmediate(resolve))

  const read = async (key: string) => {
    await turn()
    const stored = fake.store.get(key)
    if (stored !== undefined) return stored
    const opts = fake.opts.get(key)
    return opts?.fallback ?? opts?.defaultValue ?? null
  }

  const write = async (key: string, value: unknown) => {
    await turn()
    fake.store.set(key, value)
  }

  const note = (key: string, opts?: Record<string, unknown>) => {
    if (!fake.keys.includes(key)) fake.keys.push(key)
    if (opts) fake.opts.set(key, opts)
    else if (!fake.opts.has(key)) fake.opts.set(key, undefined)
  }

  return {
    storage: {
      defineItem: (key: string, opts?: Record<string, unknown>) => {
        note(key, opts)
        return {
          getValue: () => read(key),
          setValue: (v: unknown) => write(key, v),
          removeValue: () => write(key, null),
          watch: () => () => {},
        }
      },
      getItem: (key: string, opts?: Record<string, unknown>) => {
        note(key, opts)
        return read(key)
      },
      setItem: (key: string, value: unknown) => {
        note(key)
        return write(key, value)
      },
      removeItem: (key: string) => {
        note(key)
        return write(key, null)
      },
      watch: () => () => {},
    },
  }
})

import { touch, getLastActivityAt } from './analytics-session-repository'
import { ANALYTICS_SESSION_IDLE_MS } from '../tuning'

const MIN = 60_000
const T0 = 1_700_000_000_000

beforeEach(() => {
  fake.store.clear()
})

describe('a person who has not been here for half an hour opens a session (SRS §4.19, `session_started`)', () => {
  it('the very first activity on a fresh profile opens one', async () => {
    expect(await touch(T0)).toBe(true)
  })

  it('a fresh profile has no stored activity at all', async () => {
    expect(await getLastActivityAt()).toBeNull()
  })

  it('the second activity a minute later does NOT open one', async () => {
    await touch(T0)
    expect(await touch(T0 + MIN)).toBe(false)
  })

  it('activity after thirty-one minutes opens a second one', async () => {
    await touch(T0)
    expect(await touch(T0 + 31 * MIN)).toBe(true)
  })

  it('exactly thirty minutes later does not — the rule is "more than" (SRS §4.19, `session_started`)', async () => {
    await touch(T0)
    expect(await touch(T0 + ANALYTICS_SESSION_IDLE_MS)).toBe(false)
  })

  it('one millisecond past thirty minutes does', async () => {
    await touch(T0)
    expect(await touch(T0 + ANALYTICS_SESSION_IDLE_MS + 1)).toBe(true)
  })
})

describe('a ten-video evening is one session, not ten (SRS §4.19, `session_started`)', () => {
  it('ten remounts four minutes apart open one session', async () => {
    let now = T0
    let opened = 0
    for (let i = 0; i < 10; i++) {
      if (await touch(now)) opened += 1
      now += 4 * MIN
    }
    expect(opened).toBe(1)
  })

  it('an evening, a night and a morning open two sessions', async () => {
    let opened = 0
    for (const now of [T0, T0 + 5 * MIN, T0 + 10 * MIN, T0 + 12 * 60 * MIN, T0 + 12 * 60 * MIN + 3 * MIN])
      if (await touch(now)) opened += 1
    expect(opened).toBe(2)
  })

  it('a second tab reads the first tab’s stamp and opens nothing (DD-32)', async () => {
    // The two tabs are two callers against one stored value — which is exactly why the
    // timestamp is in shared storage and not in each tab's memory.
    expect(await touch(T0)).toBe(true)
    expect(await touch(T0 + 1000)).toBe(false)
    expect(await touch(T0 + 2000)).toBe(false)
  })

  it('a tab left open for hours with no remount still opens one on the next click', async () => {
    await touch(T0)
    expect(await touch(T0 + 5 * 60 * MIN)).toBe(true)
  })
})

describe('every activity moves the stamp forward', () => {
  it('stores the moment it was told about', async () => {
    await touch(T0)
    expect(await getLastActivityAt()).toBe(T0)
  })

  it('a later activity replaces the earlier stamp', async () => {
    await touch(T0)
    await touch(T0 + 5 * MIN)
    expect(await getLastActivityAt()).toBe(T0 + 5 * MIN)
  })

  it('the stamp moves even when no session was opened — otherwise the window never slides', async () => {
    // The failure this closes: if only session-opening touches wrote, then a person active
    // every minute for two hours would be handed a brand-new session at minute 31, because
    // `lastActivityAt` would still be sitting at minute 0.
    await touch(T0)
    for (let i = 1; i <= 60; i++) expect(await touch(T0 + i * MIN)).toBe(false)
    expect(await getLastActivityAt()).toBe(T0 + 60 * MIN)
  })

  it('answers a real boolean, not a truthy value', async () => {
    expect(typeof (await touch(T0))).toBe('boolean')
    expect(typeof (await touch(T0 + 1000))).toBe('boolean')
  })
})

describe('two contexts touching at the same instant open ONE session', () => {
  // Two tabs waking together after a long idle. DD-32 admits a residual across genuinely
  // separate contexts that no available API closes; within one context the serialised
  // read-modify-write must still answer once. A naive implementation lets both read `null`,
  // both answer true, and one evening reports two sessions where there was one person.

  it('two concurrent first touches yield exactly one true', async () => {
    const answers = await Promise.all([touch(T0), touch(T0)])
    expect(answers.filter(Boolean)).toHaveLength(1)
  })

  it('five concurrent first touches yield exactly one true', async () => {
    const answers = await Promise.all([touch(T0), touch(T0 + 1), touch(T0 + 2), touch(T0 + 3), touch(T0 + 4)])
    expect(answers.filter(Boolean), `${answers.filter(Boolean).length} sessions opened at once`).toHaveLength(1)
  })

  it('a concurrent burst after a long idle still yields exactly one true', async () => {
    await touch(T0)
    const answers = await Promise.all([touch(T0 + 60 * MIN), touch(T0 + 60 * MIN + 1), touch(T0 + 60 * MIN + 2)])
    expect(answers.filter(Boolean)).toHaveLength(1)
  })

  it('the stamp after a burst is one of the moments in it, never null', async () => {
    await Promise.all([touch(T0), touch(T0 + 1), touch(T0 + 2)])
    const stamp = await getLastActivityAt()
    expect(stamp).not.toBeNull()
    expect([T0, T0 + 1, T0 + 2]).toContain(stamp)
  })
})

describe('it lives in its own local item and carries nothing about the person (DD-32)', () => {
  it('is `local:analyticsSession`', async () => {
    await touch(T0)
    expect(fake.keys, `keys touched: ${fake.keys.join(', ')}`).toContain('local:analyticsSession')
  })

  it('is unversioned and never syncs to the cloud', async () => {
    await touch(T0)
    expect(fake.opts.get('local:analyticsSession')?.version).toBeUndefined()
    for (const key of fake.keys) expect(key.startsWith('sync:'), `${key} is synced`).toBe(false)
  })

  it('stores a timestamp and nothing else', async () => {
    await touch(T0)
    const stored = fake.store.get('local:analyticsSession')
    const blob = JSON.stringify(stored)
    expect(blob).toContain(String(T0))
    for (const forbidden of ['@', 'http', 'user_id', 'email', 'token'])
      expect(blob, `the session item carries ${forbidden}`).not.toContain(forbidden)
  })

  it('a clock that jumped backwards does not open a session (skew)', async () => {
    await touch(T0)
    expect(await touch(T0 - 10 * MIN)).toBe(false)
  })

  it('junk left by an older build does not throw', async () => {
    fake.store.set('local:analyticsSession', 'nonsense')
    await expect(getLastActivityAt()).resolves.toBeDefined()
    await expect(touch(T0)).resolves.toEqual(expect.any(Boolean))
  })
})
