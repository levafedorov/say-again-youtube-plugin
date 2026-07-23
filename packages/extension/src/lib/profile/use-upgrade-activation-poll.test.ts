import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { effectScope } from 'vue'
import { useUpgradeActivationPoll } from './use-upgrade-activation-poll'

// The composable polls every 3s up to a 60s budget. Fake timers drive both setTimeout
// and Date.now (the budget), so we advance time deterministically.
describe('useUpgradeActivationPoll', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  function setup(opts: { refresh: () => Promise<void>; isActive: () => boolean }) {
    const scope = effectScope()
    const poll = scope.run(() => useUpgradeActivationPoll(opts))!
    return { poll, dispose: () => scope.stop() }
  }

  it('arm() polls until the account reads active, then stops', async () => {
    let active = false
    const refresh = vi.fn(async () => {})
    const { poll, dispose } = setup({ refresh, isActive: () => active })

    poll.arm()
    expect(poll.activating.value).toBe(true)
    expect(refresh).not.toHaveBeenCalled() // first pull only after one interval

    await vi.advanceTimersByTimeAsync(3000)
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(poll.activating.value).toBe(true) // still free

    active = true // webhook lands between ticks
    await vi.advanceTimersByTimeAsync(3000)
    expect(refresh).toHaveBeenCalledTimes(2)
    expect(poll.activating.value).toBe(false) // flipped Pro → poll stops

    await vi.advanceTimersByTimeAsync(30000)
    expect(refresh).toHaveBeenCalledTimes(2) // no further polling
    dispose()
  })

  it('arm() is a no-op when already Pro', async () => {
    const refresh = vi.fn(async () => {})
    const { poll, dispose } = setup({ refresh, isActive: () => true })
    poll.arm()
    expect(poll.activating.value).toBe(false)
    await vi.advanceTimersByTimeAsync(10000)
    expect(refresh).not.toHaveBeenCalled()
    dispose()
  })

  it('gives up after the timeout budget when activation never lands', async () => {
    const refresh = vi.fn(async () => {})
    const { poll, dispose } = setup({ refresh, isActive: () => false })
    poll.arm()
    await vi.advanceTimersByTimeAsync(63000) // past the 60s budget
    expect(poll.activating.value).toBe(false)
    const calls = refresh.mock.calls.length
    await vi.advanceTimersByTimeAsync(10000)
    expect(refresh).toHaveBeenCalledTimes(calls) // stopped
    dispose()
  })

  it('poke() runs an immediate re-pull while activating', async () => {
    let active = false
    const refresh = vi.fn(async () => {})
    const { poll, dispose } = setup({ refresh, isActive: () => active })
    poll.arm()

    // Foreground return before the first interval — poke pulls right away.
    await poll.poke()
    await vi.advanceTimersByTimeAsync(0)
    expect(refresh).toHaveBeenCalledTimes(1)

    active = true
    await poll.poke()
    await vi.advanceTimersByTimeAsync(0)
    expect(poll.activating.value).toBe(false)
    dispose()
  })

  it('poke() is a no-op when not activating', async () => {
    const refresh = vi.fn(async () => {})
    const { poll, dispose } = setup({ refresh, isActive: () => false })
    poll.poke()
    await vi.advanceTimersByTimeAsync(0)
    expect(refresh).not.toHaveBeenCalled()
    dispose()
  })

  it('keeps polling through a transient refresh failure', async () => {
    let active = false
    let calls = 0
    const refresh = vi.fn(async () => {
      calls++
      if (calls === 1) throw new Error('worker unreachable')
    })
    const { poll, dispose } = setup({ refresh, isActive: () => active })
    poll.arm()

    await vi.advanceTimersByTimeAsync(3000) // first tick throws — poll survives
    expect(poll.activating.value).toBe(true)

    active = true
    await vi.advanceTimersByTimeAsync(3000) // second tick succeeds → Pro
    expect(poll.activating.value).toBe(false)
    expect(refresh).toHaveBeenCalledTimes(2)
    dispose()
  })
})
