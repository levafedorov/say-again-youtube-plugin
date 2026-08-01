import { describe, it, expect, beforeEach, vi } from 'vitest'
import type { UiState } from './ui-state'

// In-memory fake for the WXT storage item, plus a capture of the options the
// repository defines the item WITH — `version` and the `migrations` map are part of
// the item's contract, and capturing them is the only way to drive the real
// migration steps from a unit test (chrome.storage is absent under environment:
// 'node', and WXT's own migration runner needs a real driver).
//
// `getValue`/`setValue` each yield a microtask before answering, so a
// read-modify-write genuinely spans an async boundary — this is what lets the
// concurrency case below tell a serialised queue apart from "both reads saw the
// same snapshot, last write wins" (the same trick cards-repository.test.ts uses).
//
// The capture lives in a vi.hoisted object because the repository defines its storage
// item at MODULE scope: the factory below runs while `./ui-state-repository` is being
// imported, which is before any plain `let` in this file has initialised.
const fake = vi.hoisted(() => ({
  store: null as unknown,
  key: undefined as string | undefined,
  opts: undefined as
    | {
        version?: number
        fallback?: unknown
        defaultValue?: unknown
        migrations?: Record<number, (old: unknown) => unknown>
      }
    | undefined,
}))

vi.mock('wxt/storage', () => ({
  storage: {
    defineItem: (key: string, opts: typeof fake.opts) => {
      fake.key = key
      fake.opts = opts
      return {
        getValue: async () => {
          await Promise.resolve()
          return fake.store ?? opts?.fallback ?? opts?.defaultValue ?? null
        },
        setValue: async (v: unknown) => {
          await Promise.resolve()
          fake.store = v
        },
        watch: () => () => {},
      }
    },
  },
}))

import { getState, patchState } from './ui-state-repository'
import { UI_STATE_SCHEMA_VERSION, UI_STATE_DEFAULT } from './ui-state'

// The record as it sits on disk for someone who installed before DD-30: two separate
// open flags. Unrelated fields carry a MIX of true and false, so "the field survived"
// cannot be satisfied by a default that happens to look the same.
function v5Record(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    sidebar_open: true,
    current_video_only: false,
    first_capture_hint_done: true,
    first_run_language_prompted: false,
    cards_panel_open: false,
    dashboard_open: false,
    ...over,
  }
}

// Run the REAL migration steps the repository registered, in the order WXT would run
// them, from a stored version up to the item's declared version. Each step is asserted
// to exist and to return an object, because WXT's runner does
// `migrations?.[v]?.(value) ?? value` — a step that is missing, or that returns
// undefined, is silently skipped and the record keeps its OLD shape with no error.
function runMigrationChain(fromVersion: number, record: unknown): Record<string, unknown> {
  const target = fake.opts?.version
  expect(target, 'the ui item must declare a version').toBe(UI_STATE_SCHEMA_VERSION)

  let value: unknown = record
  for (let v = fromVersion + 1; v <= (target as number); v++) {
    const step = fake.opts?.migrations?.[v]
    expect(step, `no migration registered for v${v} — the chain has a hole`).toBeTypeOf('function')
    value = (step as (old: unknown) => unknown)(value)
    expect(value, `the v${v} migration returned nothing — WXT would silently keep the old record`)
      .toBeTypeOf('object')
    expect(value).not.toBeNull()
  }
  return value as Record<string, unknown>
}

beforeEach(() => {
  fake.store = null
})

describe('ui-state item definition (DD-30)', () => {
  it('is the local:ui record at schema version 6', () => {
    expect(fake.key).toBe('local:ui')
    expect(UI_STATE_SCHEMA_VERSION).toBe(6)
    expect(fake.opts?.version).toBe(UI_STATE_SCHEMA_VERSION)
  })

  it('registers a migration step for every version the chain has to walk through', () => {
    // A hole anywhere between the oldest shape still on someone's disk and v6 is
    // invisible at runtime: WXT skips the missing step, writes v6 metadata, and the
    // record never reaches the new shape. v4 is the oldest version this repo still
    // seeds anywhere (first-capture-hint.spec.ts), so the walk starts below it.
    for (const v of [4, 5, 6]) {
      expect(fake.opts?.migrations?.[v], `migration to v${v} is missing`).toBeTypeOf('function')
    }
  })

  it('a fresh install starts with the deck closed and no legacy keys (AC-81)', () => {
    expect(UI_STATE_DEFAULT.deck_open).toBe(false)
    expect(UI_STATE_DEFAULT).not.toHaveProperty('cards_panel_open')
    expect(UI_STATE_DEFAULT).not.toHaveProperty('dashboard_open')
  })
})

describe('v5 → v6 migration: either open means open (AC-S1.4, DD-30)', () => {
  // The whole truth table. Three of the four rows are the ones a rejected merge rule
  // would get wrong: "both → open" fails rows 2 and 3, "take the watch page's value"
  // fails row 3.
  const CASES: Array<{ cards_panel_open: boolean; dashboard_open: boolean; deck_open: boolean }> = [
    { cards_panel_open: false, dashboard_open: false, deck_open: false },
    { cards_panel_open: true, dashboard_open: false, deck_open: true },
    { cards_panel_open: false, dashboard_open: true, deck_open: true },
    { cards_panel_open: true, dashboard_open: true, deck_open: true },
  ]

  for (const c of CASES) {
    it(`watch=${c.cards_panel_open}, dashboard=${c.dashboard_open} → the deck is ${c.deck_open ? 'open' : 'closed'}`, () => {
      const migrated = runMigrationChain(
        5,
        v5Record({ cards_panel_open: c.cards_panel_open, dashboard_open: c.dashboard_open }),
      )
      expect(migrated.deck_open).toBe(c.deck_open)
      // A real boolean, never an undefined riding into the record (AC-S1.4).
      expect(typeof migrated.deck_open).toBe('boolean')
    })
  }

  it('drops both old keys, so no later reader has two stale copies to choose between', () => {
    const migrated = runMigrationChain(5, v5Record({ cards_panel_open: true, dashboard_open: false }))
    expect(migrated).not.toHaveProperty('cards_panel_open')
    expect(migrated).not.toHaveProperty('dashboard_open')
    expect(Object.keys(migrated).sort()).toEqual([
      'current_video_only',
      'deck_open',
      'first_capture_hint_done',
      'first_run_language_prompted',
      'sidebar_open',
    ])
  })

  it('leaves the four unrelated fields with the values the user had set (AC-S1.5)', () => {
    const migrated = runMigrationChain(5, v5Record({ cards_panel_open: true }))
    expect(migrated).toMatchObject({
      sidebar_open: true,
      current_video_only: false,
      first_capture_hint_done: true,
      first_run_language_prompted: false,
    })
  })

  it('the whole chain from v4 carries a watch-page "open" all the way to deck_open', () => {
    // v4 is what first-capture-hint.spec.ts seeds, and what an install that never saw
    // Story 9.2 still carries: no `dashboard_open` key exists yet. v4 → v5 → v6 must
    // land on an open deck, not lose the flag on the way.
    const v4 = {
      sidebar_open: false,
      current_video_only: true,
      first_capture_hint_done: true,
      first_run_language_prompted: true,
      cards_panel_open: true,
    }
    const migrated = runMigrationChain(4, v4)
    expect(migrated.deck_open).toBe(true)
    expect(migrated.current_video_only).toBe(true)
    expect(migrated).not.toHaveProperty('cards_panel_open')
    expect(migrated).not.toHaveProperty('dashboard_open')
  })
})

describe('v5 → v6 migration: the ugly records (AC-S1.4)', () => {
  // These matter more than the happy path, because WXT SWALLOWS a throwing migration —
  // it catches, logs to a console nobody has open, and leaves the record at its old
  // shape with the version metadata unbumped. Nothing appears on screen to say the
  // upgrade failed; the deck simply never opens again. So every one of these must come
  // back a complete v6 record rather than an exception.

  it('a record missing BOTH open keys migrates to a closed deck instead of throwing', () => {
    const migrated = runMigrationChain(5, {
      sidebar_open: false,
      current_video_only: false,
      first_capture_hint_done: false,
      first_run_language_prompted: false,
    })
    expect(migrated.deck_open).toBe(false)
  })

  it('an empty record migrates to a closed deck instead of throwing', () => {
    const migrated = runMigrationChain(5, {})
    expect(migrated.deck_open).toBe(false)
  })

  const JUNK: Array<[string, unknown]> = [
    ['the string "true"', 'true'],
    ['the number 1', 1],
    ['null', null],
    ['undefined', undefined],
    ['an object', {}],
  ]

  for (const [label, junk] of JUNK) {
    it(`a non-boolean open flag (${label}) reads as closed, never as the value itself`, () => {
      const fromWatch = runMigrationChain(5, v5Record({ cards_panel_open: junk }))
      expect(fromWatch.deck_open).toBe(false)
      expect(typeof fromWatch.deck_open).toBe('boolean')

      const fromDashboard = runMigrationChain(5, v5Record({ dashboard_open: junk }))
      expect(fromDashboard.deck_open).toBe(false)
      expect(typeof fromDashboard.deck_open).toBe('boolean')
    })
  }

  it('junk on one side does not swallow a genuine "open" on the other', () => {
    const migrated = runMigrationChain(5, v5Record({ cards_panel_open: 'yes', dashboard_open: true }))
    expect(migrated.deck_open).toBe(true)
  })
})

describe('getState / patchState (AC-S1.3, AC-S1.5)', () => {
  it('an empty store reads back the defaults, deck closed', async () => {
    expect(await getState()).toEqual(UI_STATE_DEFAULT)
  })

  it('round-trips the shared deck state', async () => {
    await patchState({ deck_open: true })
    expect((await getState()).deck_open).toBe(true)

    await patchState({ deck_open: false })
    expect((await getState()).deck_open).toBe(false)
  })

  it('each of the four unrelated fields still round-trips on its own (AC-S1.5)', async () => {
    await patchState({ sidebar_open: true })
    await patchState({ current_video_only: true })
    await patchState({ first_capture_hint_done: true })
    await patchState({ first_run_language_prompted: true })

    expect(await getState()).toMatchObject({
      sidebar_open: true,
      current_video_only: true,
      first_capture_hint_done: true,
      first_run_language_prompted: true,
      deck_open: false,
    })
  })
})

describe('a write touches only the field it was given (DD-30, the two-tab case)', () => {
  it('patching one field leaves every other field exactly as it was', async () => {
    fake.store = { ...UI_STATE_DEFAULT, sidebar_open: true, current_video_only: true }

    await patchState({ deck_open: true })

    expect(await getState()).toEqual({
      ...UI_STATE_DEFAULT,
      sidebar_open: true,
      current_video_only: true,
      deck_open: true,
    })
  })

  it('a field that changed underneath survives a patch to a different field', async () => {
    // The failure this closes, in the user's terms: two YouTube tabs are open. In the
    // first the user opens the deck. In the second — which mounted earlier and still
    // believes the deck is closed — they only flip the "current video only" filter.
    // A whole-record write from that second tab would carry its stale `deck_open`
    // along and shut the deck the user just opened.
    fake.store = { ...UI_STATE_DEFAULT }

    // Tab A opens the deck: the record on disk now says open.
    fake.store = { ...(fake.store as UiState), deck_open: true }

    // Tab B, stale on deck_open, writes only its own field.
    await patchState({ current_video_only: true })

    const after = await getState()
    expect(after.deck_open).toBe(true)
    expect(after.current_video_only).toBe(true)
  })

  it('two patches to different fields racing at the same moment both land', async () => {
    // Without a serialising queue both read the same snapshot and the later write wins,
    // dropping the other field's change entirely.
    fake.store = { ...UI_STATE_DEFAULT }

    await Promise.all([
      patchState({ deck_open: true }),
      patchState({ current_video_only: true }),
      patchState({ sidebar_open: true }),
    ])

    expect(await getState()).toMatchObject({
      deck_open: true,
      current_video_only: true,
      sidebar_open: true,
    })
  })

  it('a rapid open-then-close on the same field ends where the user left it', async () => {
    // Someone clicking the Cards button twice in quick succession. The second write
    // must be applied on top of the first, not on a snapshot taken before it landed —
    // otherwise the two interleave and the deck ends up in the state they clicked away
    // from. The queue's ordering, not just its mutual exclusion, is what decides this.
    fake.store = { ...UI_STATE_DEFAULT }

    const opening = patchState({ deck_open: true })
    const closing = patchState({ deck_open: false })
    await Promise.all([opening, closing])

    expect((await getState()).deck_open).toBe(false)
  })

  // NOTE (deliberately not asserted): a read is NOT made to wait on an in-flight write
  // — `getState()` issued before a `patchState()` resolves can still see the old value.
  // No acceptance criterion asks for it and DD-30 states `hydrate()` is unchanged, so a
  // test demanding it would be inventing a requirement. The user-visible race in that
  // area (a click landing inside the hydration window) is recorded in DD-30 as
  // pre-existing and out of scope for this change.
})
