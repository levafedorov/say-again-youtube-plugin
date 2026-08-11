import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createNavigationTrigger } from './navigation-trigger'
import { NATIVE_NAV_GRACE_MS } from '../tuning'

// The trigger is pure timing over two injected feeds, so the suite runs under the
// package's `environment: 'node'` with fake timers — no DOM, no browser events.

const A = 'https://www.youtube.com/watch?v=AAA'
const B = 'https://www.youtube.com/watch?v=BBB'
const A_CHURN = 'https://www.youtube.com/watch?v=AAA&pp=xyz'

describe('createNavigationTrigger', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('routes a native event immediately, with no timer left behind', () => {
    const onNavigate = vi.fn()
    createNavigationTrigger({ onNavigate }).native(A)

    expect(onNavigate).toHaveBeenCalledTimes(1)
    expect(onNavigate).toHaveBeenCalledWith(A, 'native')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('swallows the poll echoing a URL the native event already routed', () => {
    const onNavigate = vi.fn()
    const trigger = createNavigationTrigger({ onNavigate })

    trigger.native(A)
    // WXT's watcher notices the same URL up to a second later — the healthy case.
    trigger.poll(A)
    vi.advanceTimersByTime(NATIVE_NAV_GRACE_MS * 2)

    expect(onNavigate).toHaveBeenCalledTimes(1)
    expect(onNavigate).toHaveBeenCalledWith(A, 'native')
  })

  it('routes through the watchdog when the native event never arrives', () => {
    const onNavigate = vi.fn()
    createNavigationTrigger({ onNavigate }).poll(A)

    // Nothing fires while the grace is still running — the native event may be in flight.
    vi.advanceTimersByTime(NATIVE_NAV_GRACE_MS - 1)
    expect(onNavigate).not.toHaveBeenCalled()

    vi.advanceTimersByTime(1)
    expect(onNavigate).toHaveBeenCalledTimes(1)
    expect(onNavigate).toHaveBeenCalledWith(A, 'fallback')
  })

  it('lets a native event inside the grace cancel the pending watchdog', () => {
    const onNavigate = vi.fn()
    const trigger = createNavigationTrigger({ onNavigate })

    // Live on YouTube the URL changes 0.3–1.1 s BEFORE yt-navigate-finish, so this
    // ordering — poll first, native second — is the ordinary healthy navigation.
    trigger.poll(A)
    vi.advanceTimersByTime(1000)
    trigger.native(A)
    vi.advanceTimersByTime(NATIVE_NAV_GRACE_MS * 2)

    expect(onNavigate).toHaveBeenCalledTimes(1)
    expect(onNavigate).toHaveBeenCalledWith(A, 'native')
  })

  it('cancels a pending watchdog for an older URL when a native event lands on a newer one', () => {
    const onNavigate = vi.fn()
    const trigger = createNavigationTrigger({ onNavigate })

    trigger.poll(A)
    trigger.native(B)
    vi.advanceTimersByTime(NATIVE_NAV_GRACE_MS * 2)

    // The stale watchdog must never fire: it would route the page we already left.
    expect(onNavigate).toHaveBeenCalledTimes(1)
    expect(onNavigate).toHaveBeenCalledWith(B, 'native')
  })

  it('keeps only the newest URL when the poll changes twice inside one grace', () => {
    const onNavigate = vi.fn()
    const trigger = createNavigationTrigger({ onNavigate })

    trigger.poll(A)
    vi.advanceTimersByTime(NATIVE_NAV_GRACE_MS - 1)
    trigger.poll(B)
    vi.advanceTimersByTime(NATIVE_NAV_GRACE_MS)

    expect(onNavigate).toHaveBeenCalledTimes(1)
    expect(onNavigate).toHaveBeenCalledWith(B, 'fallback')
  })

  it('still routes same-video URL churn through the watchdog, for the mount guards to absorb', () => {
    const onNavigate = vi.fn()
    const trigger = createNavigationTrigger({ onNavigate })

    // YouTube fires no native event for churn, so the watchdog is what sees it. The
    // trigger does not know about video ids — the `?v=` guard in the content script
    // is what makes this a no-op (Story 10.3).
    trigger.native(A)
    trigger.poll(A_CHURN)
    vi.advanceTimersByTime(NATIVE_NAV_GRACE_MS)

    expect(onNavigate).toHaveBeenNthCalledWith(2, A_CHURN, 'fallback')
  })

  it('re-emits a repeated native event for the same URL', () => {
    const onNavigate = vi.fn()
    const trigger = createNavigationTrigger({ onNavigate })

    trigger.native(A)
    trigger.native(A)

    // The native event is authoritative; deduping it here would risk swallowing a
    // real re-navigation. The caller's guards absorb the repeat.
    expect(onNavigate).toHaveBeenCalledTimes(2)
  })

  it('drops a pending watchdog on dispose', () => {
    const onNavigate = vi.fn()
    const trigger = createNavigationTrigger({ onNavigate })

    trigger.poll(A)
    trigger.dispose()
    vi.advanceTimersByTime(NATIVE_NAV_GRACE_MS * 2)

    expect(onNavigate).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })
})
