import { describe, it, expect, beforeEach, vi } from 'vitest'

// The anonymous install id (AC A1.1, AC-103) and the install date beside it (journal amendment 2).
// Written from the acceptance criteria, SRS §4.19 and DD-32's two stated properties of the mint
// — "read back after writing and return what is stored", and "its own bare unversioned items,
// not part of `local:settings`". The repository's code has not been read.
//
// The storage fake below is deliberately slower than the house style: every read and every
// write yields a real scheduler turn, so a read-modify-write genuinely spans a turn. That is
// what lets the concurrency cases tell a serialised mint apart from "both callers read `null`,
// both minted, last write wins" — a bug that passes every sequential test in this file and
// gives two devices' worth of events two different identities on one machine.

const fake = vi.hoisted(() => ({
  store: new Map<string, unknown>(),
  keys: [] as string[],
  opts: new Map<string, Record<string, unknown> | undefined>(),
  reads: 0,
  writes: 0,
}))

vi.mock('wxt/storage', () => {
  const turn = () => new Promise<void>((resolve) => setImmediate(resolve))

  const read = async (key: string) => {
    fake.reads += 1
    await turn()
    const stored = fake.store.get(key)
    if (stored !== undefined) return stored
    const opts = fake.opts.get(key)
    return opts?.fallback ?? opts?.defaultValue ?? null
  }

  const write = async (key: string, value: unknown) => {
    fake.writes += 1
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

import { getInstallId, getInstalledAt } from './install-id-repository'
import { INSTALL_ID_RE } from '@say-again/shared'

const V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

beforeEach(() => {
  fake.store.clear()
  fake.reads = 0
  fake.writes = 0
})

describe('the id is a random v4 UUID and nothing else (AC A1.1, AC-103)', () => {
  it('mints one on the very first read', async () => {
    const id = await getInstallId()
    expect(typeof id).toBe('string')
    expect(id).toMatch(V4)
  })

  it('matches the shared INSTALL_ID_RE the backend validates against', async () => {
    // The backend refuses an id that does not match this pattern (DD-32). If the client mints
    // in a shape the server rejects, every event from every install is dropped at ingest and
    // nothing anywhere says so — the dataset is simply empty.
    // A fresh regex each time: a `g`-flagged source would otherwise carry `lastIndex` between
    // assertions and fail every second one for a reason that has nothing to do with the id.
    const re = () => new RegExp(INSTALL_ID_RE.source, INSTALL_ID_RE.flags.replace('g', ''))
    for (let i = 0; i < 5; i++) {
      fake.store.clear()
      const id = await getInstallId()
      expect(re().test(id), `${id} does not match INSTALL_ID_RE`).toBe(true)
    }
  })

  it('two fresh profiles get different ids', async () => {
    const first = await getInstallId()
    fake.store.clear()
    const second = await getInstallId()
    expect(second).not.toBe(first)
  })

  it('is not derived from anything about the person — twenty mints, twenty distinct values', async () => {
    // Twenty rather than a thousand on purpose: every mint costs several real scheduler
    // turns here, and a test that outruns the default timeout does not merely fail — it is
    // abandoned mid-write, and the repository's serialised chain then writes into the next
    // test's freshly cleared store. One slow case takes the whole file down with it.
    const seen = new Set<string>()
    for (let i = 0; i < 20; i++) {
      fake.store.clear()
      seen.add(await getInstallId())
    }
    expect(seen.size).toBe(20)
  })
})

describe('it is the same on every later run (AC A1.1)', () => {
  it('a second call returns the first call’s id', async () => {
    const first = await getInstallId()
    expect(await getInstallId()).toBe(first)
  })

  it('ten calls in a row all return one id', async () => {
    const first = await getInstallId()
    for (let i = 0; i < 10; i++) expect(await getInstallId()).toBe(first)
  })

  it('an id already on disk is adopted, never replaced', async () => {
    // This is what "not cleared by signing out" reduces to at this layer: whatever is already
    // stored is what the getter answers. The sign-out clear list itself is asserted beside
    // sign-out, as DD-32 asks.
    const seeded = 'f3a1c9d2-4b6e-4f21-9c7d-1e2b3c4d5e6f'
    fake.store.set('local:installId', seeded)
    expect(await getInstallId()).toBe(seeded)
    expect(await getInstallId()).toBe(seeded)
    expect(fake.store.get('local:installId')).toBe(seeded)
  })

  it('minting happens once — a second call does not write again', async () => {
    await getInstallId()
    const writesAfterMint = fake.writes
    await getInstallId()
    await getInstallId()
    expect(fake.writes).toBe(writesAfterMint)
  })
})

describe('two contexts asking at the same instant get the SAME id (DD-32’s mint race)', () => {
  // The failure this closes: a brand-new install where the worker's start-up routine and a
  // freshly mounted watch page both ask for the id in the same tick. Under a naive
  // read-modify-write both see `null`, both mint, and the last write wins — so half this
  // person's events carry one identity and half carry another, for ever. Fired with
  // `Promise.all`; a sequential loop proves nothing about this.

  it('two concurrent first calls resolve to one id', async () => {
    const [a, b] = await Promise.all([getInstallId(), getInstallId()])
    expect(a).toBe(b)
  })

  it('five concurrent first calls resolve to one id, and it is what is on disk', async () => {
    const ids = await Promise.all([getInstallId(), getInstallId(), getInstallId(), getInstallId(), getInstallId()])
    expect(new Set(ids).size, `five callers got ${new Set(ids).size} different ids`).toBe(1)
    expect(fake.store.get('local:installId')).toBe(ids[0])
  })

  it('twenty concurrent first calls resolve to one id', async () => {
    const ids = await Promise.all(Array.from({ length: 20 }, () => getInstallId()))
    expect(new Set(ids).size).toBe(1)
  })

  it('a later call agrees with what the concurrent burst settled on', async () => {
    const ids = await Promise.all([getInstallId(), getInstallId(), getInstallId()])
    expect(await getInstallId()).toBe(ids[0])
  })

  it('a burst mixing the id and the date leaves one id and one date', async () => {
    const results = await Promise.all([getInstallId(), getInstalledAt(), getInstallId(), getInstalledAt()])
    expect(results[0]).toBe(results[2])
    expect(results[1]).toBe(results[3])
  })
})

describe('the install date is minted beside it and is stable (journal amendment 2)', () => {
  it('answers epoch milliseconds', async () => {
    const before = Date.now()
    const at = await getInstalledAt()
    const after = Date.now()
    expect(typeof at).toBe('number')
    expect(Number.isFinite(at)).toBe(true)
    expect(at).toBeGreaterThanOrEqual(before)
    expect(at).toBeLessThanOrEqual(after)
  })

  it('is the same on every later call', async () => {
    const first = await getInstalledAt()
    expect(await getInstalledAt()).toBe(first)
    expect(await getInstalledAt()).toBe(first)
  })

  it('does not drift — ten calls spread over real time all answer the mint moment', async () => {
    const first = await getInstalledAt()
    for (let i = 0; i < 10; i++) {
      await new Promise((r) => setTimeout(r, 1))
      expect(await getInstalledAt()).toBe(first)
    }
  })

  it('a date already on disk is adopted, never replaced', async () => {
    fake.store.set('local:installedAt', 1_600_000_000_000)
    expect(await getInstalledAt()).toBe(1_600_000_000_000)
  })

  it('asking for the id mints the date too, in the same operation (DD-32)', async () => {
    // `days_since_install` is computed on a page that may never call `getInstallId`, and the
    // worker's start-up routine calls only `getInstallId`. If the two were minted separately,
    // a profile could end up with an id and no date — and `days_since_install` on every event
    // would then be measured from whenever the dashboard was first opened.
    await getInstallId()
    expect(fake.store.get('local:installedAt')).toEqual(expect.any(Number))
  })

  it('asking for the date mints the id too', async () => {
    await getInstalledAt()
    expect(fake.store.get('local:installId')).toEqual(expect.any(String))
    expect(fake.store.get('local:installId')).toMatch(V4)
  })

  it('twenty concurrent first calls for the date settle on one value', async () => {
    const all = await Promise.all(Array.from({ length: 20 }, () => getInstalledAt()))
    expect(new Set(all).size).toBe(1)
  })

  it('days_since_install is 0 on a brand-new install, from either side of the mint race', async () => {
    const [id, at] = await Promise.all([getInstallId(), getInstalledAt()])
    expect(id).toMatch(V4)
    expect(Math.floor((Date.now() - at) / 86_400_000)).toBe(0)
  })
})

describe('they live in their own bare items, away from anything that syncs (AC A1.1, DD-32)', () => {
  it('the id is `local:installId`', async () => {
    await getInstallId()
    expect(fake.keys, `keys touched: ${fake.keys.join(', ')}`).toContain('local:installId')
  })

  it('the date is `local:installedAt`', async () => {
    await getInstalledAt()
    expect(fake.keys).toContain('local:installedAt')
  })

  it('never touches `local:settings` — that record syncs to the cloud profile', async () => {
    await getInstallId()
    await getInstalledAt()
    expect(fake.keys).not.toContain('local:settings')
    expect(fake.keys).not.toContain('sync:settings')
    for (const key of fake.keys) expect(key.startsWith('sync:'), `${key} is a synced item`).toBe(false)
  })

  it('stores bare scalars — no wrapper record, no `$` metadata', async () => {
    // A versioned WXT item writes a companion `$installId` record. The e2e harness and anyone
    // reading chrome://extensions expect the raw key to hold the id itself.
    await getInstallId()
    await getInstalledAt()
    expect(typeof fake.store.get('local:installId')).toBe('string')
    expect(typeof fake.store.get('local:installedAt')).toBe('number')
    for (const key of fake.keys) {
      expect(fake.opts.get(key)?.version, `${key} is versioned`).toBeUndefined()
      expect(fake.opts.get(key)?.migrations, `${key} has migrations`).toBeUndefined()
    }
  })

  it('the id is hex and dashes only — there is no room in it for anything about the person', async () => {
    // AC A1.1 says the id must not be derivable from the email, the Supabase user id or
    // anything else about the person. A unit test cannot prove a negative about derivation,
    // but it can pin the shape: 32 hex digits with the v4 marks fixed leaves 122 random bits
    // and nowhere to hide an encoded address.
    const id = await getInstallId()
    expect(id).toMatch(/^[0-9a-f-]+$/)
    expect(id).toHaveLength(36)
    expect(id[14]).toBe('4')
  })
})
