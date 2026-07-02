import { describe, it, expect, vi } from 'vitest'
import { runAuthorized, type AuthedRequestDeps } from './authed-request'
import type { RefreshResult } from './refresh-api'
import type { AuthSession } from '@say-again/shared'
import type { CardApiResult } from './cards-api'

const SESSION: AuthSession = {
  accessToken: 'old-access',
  refreshToken: 'old-refresh',
  expiresAt: 1,
  user: { id: 'u1', email: 'u@example.com' },
}
const NEW_SESSION: AuthSession = {
  accessToken: 'new-access',
  refreshToken: 'new-refresh',
  expiresAt: 2,
  user: { id: 'u1', email: 'u@example.com' },
}

const OK: CardApiResult = { ok: true }
const FAIL_401: CardApiResult = { ok: false, code: 'unauthenticated' }

// makeDeps owns the single-flight holder in a closure (as the worker does), so
// the get/setInFlightRefresh accessors share one promise across calls.
function makeDeps(
  overrides: Partial<
    Pick<AuthedRequestDeps, 'getSession' | 'setSession' | 'refresh' | 'onSessionLost' | 'getSignOutEpoch'>
  > = {},
): AuthedRequestDeps {
  let inFlight: Promise<RefreshResult> | null = null
  return {
    getSession: vi.fn(async () => SESSION),
    setSession: vi.fn(async () => {}),
    refresh: vi.fn(async () => ({ ok: true, session: NEW_SESSION }) as RefreshResult),
    onSessionLost: vi.fn(async () => {}),
    getInFlightRefresh: () => inFlight,
    setInFlightRefresh: (p) => { inFlight = p },
    getSignOutEpoch: () => 0,
    ...overrides,
  }
}

const flush = () => new Promise((r) => setTimeout(r, 0))

describe('runAuthorized — happy path (no 401)', () => {
  it('runs the request once, no refresh, no sign-out', async () => {
    const deps = makeDeps()
    const requestFn = vi.fn(async () => OK)
    const result = await runAuthorized(deps, requestFn)
    expect(result).toEqual(OK)
    expect(requestFn).toHaveBeenCalledTimes(1)
    expect(deps.refresh).not.toHaveBeenCalled()
    expect(deps.onSessionLost).not.toHaveBeenCalled()
  })
})

describe('runAuthorized — inactive without session', () => {
  it('returns a failure and never calls the request', async () => {
    const deps = makeDeps({ getSession: vi.fn(async () => null) })
    const requestFn = vi.fn(async () => OK)
    const result = await runAuthorized(deps, requestFn)
    expect(result.ok).toBe(false)
    expect(requestFn).not.toHaveBeenCalled()
    expect(deps.refresh).not.toHaveBeenCalled()
  })
})

describe('runAuthorized — 401 → refresh → retry (AC5)', () => {
  it('refreshes once, persists the rotated session, retries with the new token and succeeds', async () => {
    const deps = makeDeps()
    const requestFn = vi.fn(async (token: string) => (token === SESSION.accessToken ? FAIL_401 : OK))
    const result = await runAuthorized(deps, requestFn)
    expect(result).toEqual(OK)
    expect(deps.refresh).toHaveBeenCalledTimes(1)
    expect(deps.refresh).toHaveBeenCalledWith(SESSION.refreshToken)
    expect(deps.setSession).toHaveBeenCalledWith(NEW_SESSION)
    expect(requestFn).toHaveBeenNthCalledWith(1, SESSION.accessToken)
    expect(requestFn).toHaveBeenNthCalledWith(2, NEW_SESSION.accessToken)
    expect(deps.onSessionLost).not.toHaveBeenCalled()
  })

  it('passes through a listCards-shaped payload on the retry', async () => {
    const CARDS = [{ id: 'c1' }] as unknown as never
    const deps = makeDeps()
    const requestFn = vi.fn(async (token: string) =>
      token === SESSION.accessToken ? FAIL_401 : ({ ok: true, cards: CARDS } as const),
    )
    const result = await runAuthorized(deps, requestFn)
    expect(result).toEqual({ ok: true, cards: CARDS })
  })
})

describe('runAuthorized — single-flight (AC6)', () => {
  it('N concurrent 401s trigger exactly ONE refresh; all retry with the new token', async () => {
    let resolveRefresh!: (r: RefreshResult) => void
    const refresh = vi.fn(() => new Promise<RefreshResult>((res) => { resolveRefresh = res }))
    const requestFn = vi.fn(async (token: string) => (token === SESSION.accessToken ? FAIL_401 : OK))
    const deps = makeDeps({ refresh })

    const calls = [
      runAuthorized(deps, requestFn),
      runAuthorized(deps, requestFn),
      runAuthorized(deps, requestFn),
    ]
    // Let all three reach the shared refresh await.
    await flush()
    expect(refresh).toHaveBeenCalledTimes(1)

    resolveRefresh({ ok: true, session: NEW_SESSION })
    const results = await Promise.all(calls)
    expect(refresh).toHaveBeenCalledTimes(1)
    results.forEach((r) => expect(r).toEqual(OK))
  })
})

describe('runAuthorized — loop guard (AC7)', () => {
  it('retry-still-401 does NOT refresh a second time and signs out', async () => {
    const deps = makeDeps()
    const requestFn = vi.fn(async () => FAIL_401) // both attempts 401
    const result = await runAuthorized(deps, requestFn)
    expect(deps.refresh).toHaveBeenCalledTimes(1)
    expect(requestFn).toHaveBeenCalledTimes(2)
    expect(deps.onSessionLost).toHaveBeenCalledWith('expired')
    expect(result).toEqual(FAIL_401)
  })
})

describe('runAuthorized — refresh unreachable (AC8, NO sign-out)', () => {
  it('service_unavailable → no sign-out, original 401 returned', async () => {
    const deps = makeDeps({
      refresh: vi.fn(async () => ({ ok: false, code: 'service_unavailable' }) as RefreshResult),
    })
    const requestFn = vi.fn(async () => FAIL_401)
    const result = await runAuthorized(deps, requestFn)
    expect(deps.onSessionLost).not.toHaveBeenCalled()
    expect(deps.setSession).not.toHaveBeenCalled()
    expect(requestFn).toHaveBeenCalledTimes(1) // no retry
    expect(result).toEqual(FAIL_401)
  })

  it('network_error → no sign-out, original 401 returned', async () => {
    const deps = makeDeps({
      refresh: vi.fn(async () => ({ ok: false, code: 'network_error' }) as RefreshResult),
    })
    const requestFn = vi.fn(async () => FAIL_401)
    const result = await runAuthorized(deps, requestFn)
    expect(deps.onSessionLost).not.toHaveBeenCalled()
    expect(result).toEqual(FAIL_401)
  })
})

describe('runAuthorized — refresh definitively rejected (AC9)', () => {
  it('refresh 401 → sign out, no retry', async () => {
    const deps = makeDeps({
      refresh: vi.fn(async () => ({ ok: false, code: 'unauthenticated' }) as RefreshResult),
    })
    const requestFn = vi.fn(async () => FAIL_401)
    const result = await runAuthorized(deps, requestFn)
    expect(deps.onSessionLost).toHaveBeenCalledWith('expired')
    expect(requestFn).toHaveBeenCalledTimes(1) // no retry after a rejected refresh
    expect(result).toEqual(FAIL_401)
  })
})

describe('runAuthorized — sign-out races the refresh (E1, no resurrection)', () => {
  it('a sign-out landing mid-refresh skips setSession, the retry, and a second sign-out', async () => {
    let epoch = 0
    // Simulate an explicit Sign out landing while the refresh is in flight: it
    // bumps the sign-out epoch and (in the worker) clears the session.
    const refresh = vi.fn(async () => {
      epoch += 1
      return { ok: true, session: NEW_SESSION } as RefreshResult
    })
    const deps = makeDeps({ refresh, getSignOutEpoch: () => epoch })
    const requestFn = vi.fn(async () => FAIL_401)
    const result = await runAuthorized(deps, requestFn)
    expect(deps.setSession).not.toHaveBeenCalled() // must NOT resurrect the cleared session
    expect(requestFn).toHaveBeenCalledTimes(1) // no retry with the refreshed token
    expect(deps.onSessionLost).not.toHaveBeenCalled() // already signed out — don't sign out again
    expect(result).toEqual(FAIL_401)
  })
})

describe('runAuthorized — non-401 failure passes through', () => {
  it('a 503 request failure is returned untouched, no refresh', async () => {
    const deps = makeDeps()
    const requestFn = vi.fn(async () => ({ ok: false, code: 'service_unavailable' }) as CardApiResult)
    const result = await runAuthorized(deps, requestFn)
    expect(result).toEqual({ ok: false, code: 'service_unavailable' })
    expect(deps.refresh).not.toHaveBeenCalled()
    expect(deps.onSessionLost).not.toHaveBeenCalled()
  })
})
