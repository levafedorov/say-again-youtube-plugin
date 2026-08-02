import { describe, it, expect, beforeEach, vi } from 'vitest'

// The one stored flag behind the toolbar switch (DD-31). Written from AC T1.1, T1.2, T1.4,
// T1.6 and the public interface fixed in the batch journal — never from the repository's
// code, which the author of this file has not read.
//
// In-memory fake for WXT's storage, plus a capture of the key and options the item is
// DEFINED with: the journal promises `local:extensionEnabled` holds "a bare boolean with no
// `$` metadata (the item is unversioned)", and that promise is what the e2e harness seeds
// against. It is a contract, so it is asserted here rather than assumed.
//
// Two fidelity choices matter, and both make the fake stricter than the house style:
//
// 1. `getValue`/`setValue` each yield a real scheduler turn (`setTimeout(0)`) before
//    answering, not just a microtask. A read-modify-write therefore genuinely spans a turn,
//    which is what lets the concurrency cases below tell a serialized queue apart from "both
//    reads saw the same snapshot, last write wins". A naive implementation passes every
//    sequential case in this file and fails those.
// 2. Watch callbacks fire on a LATER turn than the `setValue` that caused them, the way
//    `browser.storage.onChanged` really behaves — not synchronously at the end of the write
//    (which is the known fidelity gap in `cards-repository.test.ts`). Tests therefore await
//    `settle()` before asserting on notifications.
//
// The capture lives in a `vi.hoisted` object because a repository normally defines its
// storage item at MODULE scope: the factory below runs while the module under test is being
// imported, which is before any plain `let` in this file has initialised.
const fake = vi.hoisted(() => ({
  /** The raw value on "disk". `null` = a profile that has never stored anything. */
  store: null as boolean | null,
  key: undefined as string | undefined,
  opts: undefined as Record<string, unknown> | undefined,
  watchers: new Set<(newValue: unknown, oldValue: unknown) => void>(),
  defines: 0,
}))

vi.mock('wxt/storage', () => {
  const turn = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

  const currentFallback = () => fake.opts?.fallback ?? fake.opts?.defaultValue ?? null

  const notify = (newValue: unknown, oldValue: unknown) => {
    setTimeout(() => {
      for (const cb of [...fake.watchers]) cb(newValue, oldValue)
    }, 0)
  }

  const read = async () => {
    await turn()
    return fake.store ?? currentFallback()
  }

  const write = async (value: unknown) => {
    await turn()
    const oldValue = fake.store ?? currentFallback()
    fake.store = value as boolean | null
    notify(fake.store ?? currentFallback(), oldValue)
  }

  const subscribe = (cb: (newValue: unknown, oldValue: unknown) => void) => {
    fake.watchers.add(cb)
    return () => {
      fake.watchers.delete(cb)
    }
  }

  const item = {
    getValue: read,
    setValue: write,
    removeValue: () => write(null),
    watch: subscribe,
  }

  // Both shapes are supported — `defineItem` and the flat `getItem`/`setItem`/`watch` — so
  // this spec pins the repository's observable behaviour rather than the storage helper it
  // happened to reach for.
  return {
    storage: {
      defineItem: (key: string, opts?: Record<string, unknown>) => {
        fake.key = key
        fake.opts = opts
        fake.defines += 1
        return item
      },
      getItem: (key: string, opts?: Record<string, unknown>) => {
        fake.key ??= key
        if (opts) fake.opts = opts
        return read()
      },
      setItem: (key: string, value: unknown) => {
        fake.key ??= key
        return write(value)
      },
      removeItem: (key: string) => {
        fake.key ??= key
        return write(null)
      },
      watch: (key: string, cb: (newValue: unknown, oldValue: unknown) => void) => {
        fake.key ??= key
        return subscribe(cb)
      },
    },
  }
})

import { getEnabled, toggleEnabled, watch } from './extension-enabled-repository'
import { EXTENSION_ENABLED_DEFAULT } from './extension-enabled'

/** Let every pending storage write and every `onChanged` delivery land. */
async function settle() {
  await new Promise((resolve) => setTimeout(resolve, 0))
  await new Promise((resolve) => setTimeout(resolve, 0))
  await new Promise((resolve) => setTimeout(resolve, 0))
}

beforeEach(() => {
  fake.store = null
  fake.watchers.clear()
})

describe('a fresh profile has SayAgain switched on (AC T1.1)', () => {
  it('reads as on when nothing has ever been stored', async () => {
    // The whole of AC T1.1: install, enable, open YouTube, and the UI is there without a
    // single toolbar click. A test that only ever asserts after a write proves nothing
    // about the profile the user actually installs into, so this one never writes.
    expect(fake.store).toBeNull()
    expect(await getEnabled()).toBe(true)
  })

  it('names `true` as the default in one place', () => {
    expect(EXTENSION_ENABLED_DEFAULT).toBe(true)
  })

  it('answers the same on every read, without a first read priming anything', async () => {
    expect(await getEnabled()).toBe(true)
    expect(await getEnabled()).toBe(true)
    expect(await getEnabled()).toBe(true)
  })

  it('two reads issued at the same moment both answer on', async () => {
    expect(await Promise.all([getEnabled(), getEnabled()])).toEqual([true, true])
  })
})

describe('the item on disk is what the e2e harness seeds (DD-31)', () => {
  it('is the local:extensionEnabled item', () => {
    expect(fake.key).toBe('local:extensionEnabled')
  })

  it('carries no version and no migration chain, so no `$` metadata is written', () => {
    // Why this is a contract and not a detail: a versioned WXT item writes a companion
    // `$extensionEnabled` record alongside the value. The e2e harness — and anyone
    // debugging from chrome://extensions — seeds the raw key as a bare boolean. If a
    // version appeared here, that seeding would read back as "unset" and the harness would
    // silently test the default instead of the state it asked for.
    expect(fake.opts?.version).toBeUndefined()
    expect(fake.opts?.migrations).toBeUndefined()
  })

  it('stores a bare boolean, not a wrapper record', async () => {
    await toggleEnabled()
    expect(typeof fake.store).toBe('boolean')
    expect(fake.store).toBe(false)

    await toggleEnabled()
    expect(typeof fake.store).toBe('boolean')
    expect(fake.store).toBe(true)
  })
})

describe('one click flips it, and says what it flipped to (AC T1.2, AC T1.4)', () => {
  it('the first click switches SayAgain off', async () => {
    expect(await toggleEnabled()).toBe(false)
    expect(await getEnabled()).toBe(false)
  })

  it('the next click switches it back on', async () => {
    await toggleEnabled()
    expect(await toggleEnabled()).toBe(true)
    expect(await getEnabled()).toBe(true)
  })

  it('resolves to the NEW value, never to the one it replaced', async () => {
    // The caller — the worker's click handler — has nothing else to go on. Resolving to
    // the old value would light the badge for the state the user just left.
    const off = await toggleEnabled()
    expect(off).toBe(false)
    expect(off).not.toBe(EXTENSION_ENABLED_DEFAULT)

    const on = await toggleEnabled()
    expect(on).toBe(true)
  })

  it('survives as whatever the user last chose, read after read (AC T1.6)', async () => {
    await toggleEnabled()
    // Nothing else touches the store — this is the "quit Chrome and reopen" case as far as
    // a unit test can reach it: a later, unrelated read still sees the stored choice.
    expect(await getEnabled()).toBe(false)
    expect(await getEnabled()).toBe(false)
    expect(fake.store).toBe(false)
  })

  it('ten clicks in a row land on the state ten flips would give', async () => {
    const seen: boolean[] = []
    for (let i = 0; i < 10; i++) seen.push(await toggleEnabled())
    expect(seen).toEqual([false, true, false, true, false, true, false, true, false, true])
    expect(await getEnabled()).toBe(true)
  })
})

describe('clicks that arrive together are still counted one by one (DD-31 races)', () => {
  // The user-facing failure this closes: the user double-clicks the toolbar icon, or clicks
  // it in two windows at the same instant. Under a naive read-modify-write both handlers
  // read `true`, both write `false`, and the second click simply vanishes — the icon shows
  // OFF after two clicks that should have left it ON. Every case below fires the calls
  // CONCURRENTLY; a naive implementation passes the sequential cases above and fails these.

  it('two clicks at the same instant leave it back on, not off', async () => {
    const results = await Promise.all([toggleEnabled(), toggleEnabled()])
    expect(results).toEqual([false, true])
    expect(await getEnabled()).toBe(true)
    expect(fake.store).toBe(true)
  })

  it('three at once resolve to three successive values, not three copies of one', async () => {
    // The final value alone cannot catch this — with an odd number of clicks a clobbering
    // implementation lands on the same answer by accident. What it cannot fake is each call
    // reporting the state it itself produced.
    const results = await Promise.all([toggleEnabled(), toggleEnabled(), toggleEnabled()])
    expect(results).toEqual([false, true, false])
    expect(await getEnabled()).toBe(false)
  })

  it('five at once alternate, and every neighbouring pair differs', async () => {
    const results = await Promise.all([
      toggleEnabled(),
      toggleEnabled(),
      toggleEnabled(),
      toggleEnabled(),
      toggleEnabled(),
    ])
    expect(results).toEqual([false, true, false, true, false])
    for (let i = 1; i < results.length; i++) {
      expect(results[i], `call ${i} reported the same state as call ${i - 1}`).not.toBe(results[i - 1])
    }
    expect(await getEnabled()).toBe(false)
  })

  it('an even burst leaves the user exactly where they started', async () => {
    const results = await Promise.all([toggleEnabled(), toggleEnabled(), toggleEnabled(), toggleEnabled()])
    expect(results).toEqual([false, true, false, true])
    expect(await getEnabled()).toBe(true)
  })

  it('a burst that starts from the off state alternates from off', async () => {
    await toggleEnabled()
    expect(await getEnabled()).toBe(false)

    const results = await Promise.all([toggleEnabled(), toggleEnabled(), toggleEnabled()])
    expect(results).toEqual([true, false, true])
    expect(await getEnabled()).toBe(true)
  })

  it('a second burst fired after the first has settled starts from the first burst’s result', async () => {
    await Promise.all([toggleEnabled(), toggleEnabled(), toggleEnabled()])
    expect(await getEnabled()).toBe(false)

    const results = await Promise.all([toggleEnabled(), toggleEnabled()])
    expect(results).toEqual([true, false])
    expect(await getEnabled()).toBe(false)
  })
})

describe('every context hears about the flip (DD-31, the watch is the only delivery)', () => {
  it('a subscriber is told the new value when the flag flips', async () => {
    const seen: boolean[] = []
    watch((enabled) => seen.push(enabled))

    await toggleEnabled()
    await settle()

    expect(seen).toEqual([false])
  })

  it('is told about every flip, in order', async () => {
    const seen: boolean[] = []
    watch((enabled) => seen.push(enabled))

    await toggleEnabled()
    await toggleEnabled()
    await toggleEnabled()
    await settle()

    expect(seen).toEqual([false, true, false])
  })

  it('delivers a real boolean that matches what a read would say', async () => {
    // The gate in the content script mounts straight off this value. A `null` or an
    // `undefined` riding through here — the shape a raw storage change carries when the key
    // is cleared — would be falsy, and SayAgain would disappear from a page nobody switched
    // it off on.
    const seen: unknown[] = []
    watch((enabled) => seen.push(enabled))

    await toggleEnabled()
    await settle()

    expect(seen).toHaveLength(1)
    expect(typeof seen[0]).toBe('boolean')
    expect(seen[0]).toBe(await getEnabled())
  })

  it('does not fire merely because someone subscribed', async () => {
    // The interface says it "fires on every change", and subscribing is not a change. This
    // is asserted rather than left open because the content-script gate reacts to each
    // delivery by mounting or tearing down: a delivery on subscribe would mount the surface
    // a second time on a page that already has it, or tear one down mid-mount.
    const seen: boolean[] = []
    watch((enabled) => seen.push(enabled))

    await settle()

    expect(seen).toEqual([])
  })

  it('two subscribers both hear it', async () => {
    const worker: boolean[] = []
    const tab: boolean[] = []
    watch((enabled) => worker.push(enabled))
    watch((enabled) => tab.push(enabled))

    await toggleEnabled()
    await settle()

    // The badge in the worker and the UI in each open tab are separate subscribers to the
    // same fact (AC T1.2 with two tabs open, plus AC T1.5). A single-slot subscription would
    // leave one of them showing the old state for ever.
    expect(worker).toEqual([false])
    expect(tab).toEqual([false])
  })

  it('unsubscribing really stops it', async () => {
    const seen: boolean[] = []
    const stop = watch((enabled) => seen.push(enabled))

    await toggleEnabled()
    await settle()
    expect(seen).toEqual([false])

    stop()

    await toggleEnabled()
    await settle()
    expect(seen).toEqual([false])
    // and the flag itself kept moving — the unsubscribe silenced the listener, not the write
    expect(await getEnabled()).toBe(true)
  })

  it('unsubscribing one leaves the other listening', async () => {
    const gone: boolean[] = []
    const staying: boolean[] = []
    const stop = watch((enabled) => gone.push(enabled))
    watch((enabled) => staying.push(enabled))

    stop()

    await toggleEnabled()
    await settle()

    expect(gone).toEqual([])
    expect(staying).toEqual([false])
  })

  it('unsubscribing twice is harmless', async () => {
    // A content script can be invalidated and run its cleanup more than once; a throw here
    // would take the rest of that cleanup with it.
    const seen: boolean[] = []
    const stop = watch((enabled) => seen.push(enabled))

    expect(() => {
      stop()
      stop()
    }).not.toThrow()

    await toggleEnabled()
    await settle()
    expect(seen).toEqual([])
  })

  // NOTE, deliberately not asserted: whether a write of the value the flag ALREADY holds
  // notifies. It cannot be reached through the public interface — there is no `setEnabled`,
  // and `toggleEnabled` always changes the value — so any test of it would be driving the
  // fake in this file rather than the repository, and would be asserting a property of
  // `browser.storage.onChanged` instead of one of ours. What is ours, and is asserted above,
  // is that one flip produces exactly one delivery carrying the new value.
})
