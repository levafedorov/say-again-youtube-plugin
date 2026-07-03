import { describe, it, expect, vi } from 'vitest'
import { performSignOut, type SignOutDeps } from './sign-out'
import type { AuthSession } from '@say-again/shared'

const SESSION: AuthSession = {
  accessToken: 'access',
  refreshToken: 'refresh',
  expiresAt: 1,
  user: { id: 'u1', email: 'u@example.com' },
}

function makeDeps(overrides: Partial<SignOutDeps> = {}): SignOutDeps {
  return {
    getSession: vi.fn(async () => SESSION),
    clearSession: vi.fn(async () => {}),
    clearCardCache: vi.fn(async () => {}),
    clearProfileCache: vi.fn(async () => {}),
    clearOutbox: vi.fn(async () => {}),
    signOutRemote: vi.fn(async () => {}),
    broadcastSessionChanged: vi.fn(async () => {}),
    ...overrides,
  }
}

describe('performSignOut — explicit (AC4)', () => {
  it('revokes server-side, clears session + card cache + profile cache, broadcasts with NO reason', async () => {
    const deps = makeDeps()
    await performSignOut(deps, { involuntary: false })
    expect(deps.signOutRemote).toHaveBeenCalledWith(SESSION.accessToken)
    expect(deps.clearSession).toHaveBeenCalledOnce()
    expect(deps.clearCardCache).toHaveBeenCalledOnce()
    expect(deps.clearProfileCache).toHaveBeenCalledOnce()
    expect(deps.clearOutbox).toHaveBeenCalledOnce()
    expect(deps.broadcastSessionChanged).toHaveBeenCalledWith(undefined)
  })

  it('a failed profile-cache clear still broadcasts (guarded like the card cache, AC8)', async () => {
    const deps = makeDeps({
      clearProfileCache: vi.fn(async () => { throw new Error('storage down') }),
    })
    await performSignOut(deps, { involuntary: false })
    expect(deps.clearSession).toHaveBeenCalledOnce()
    expect(deps.clearOutbox).toHaveBeenCalledOnce()
    expect(deps.broadcastSessionChanged).toHaveBeenCalledWith(undefined)
  })

  it('a failed outbox clear still broadcasts (guarded — must not strand open sidebars)', async () => {
    const deps = makeDeps({
      clearOutbox: vi.fn(async () => { throw new Error('storage down') }),
    })
    await performSignOut(deps, { involuntary: false })
    expect(deps.clearSession).toHaveBeenCalledOnce()
    expect(deps.broadcastSessionChanged).toHaveBeenCalledWith(undefined)
  })

  it('a failed server-side revoke still clears locally (best-effort)', async () => {
    const deps = makeDeps({ signOutRemote: vi.fn(async () => { throw new Error('offline') }) })
    await performSignOut(deps, { involuntary: false })
    expect(deps.clearSession).toHaveBeenCalledOnce()
    expect(deps.clearCardCache).toHaveBeenCalledOnce()
  })
})

describe('performSignOut — involuntary (AC7/AC9)', () => {
  it('does NOT call the server (token already invalid), clears + broadcasts reason=expired', async () => {
    const deps = makeDeps()
    await performSignOut(deps, { involuntary: true })
    expect(deps.signOutRemote).not.toHaveBeenCalled()
    expect(deps.clearSession).toHaveBeenCalledOnce()
    expect(deps.clearCardCache).toHaveBeenCalledOnce()
    expect(deps.clearOutbox).toHaveBeenCalledOnce()
    expect(deps.broadcastSessionChanged).toHaveBeenCalledWith('expired')
  })
})

describe('performSignOut — no session', () => {
  it('skips the server revoke but still clears + broadcasts', async () => {
    const deps = makeDeps({ getSession: vi.fn(async () => null) })
    await performSignOut(deps, { involuntary: false })
    expect(deps.signOutRemote).not.toHaveBeenCalled()
    expect(deps.clearSession).toHaveBeenCalledOnce()
    expect(deps.clearCardCache).toHaveBeenCalledOnce()
  })
})
