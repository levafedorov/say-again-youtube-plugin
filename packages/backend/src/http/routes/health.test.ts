import { describe, it, expect } from 'vitest'
import { createHealthRoute } from './health.js'

describe('GET /health', () => {
  it('returns 200 {status:"ok"} with no auth and no dependencies', async () => {
    const res = await createHealthRoute().request('/')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ status: 'ok' })
  })
})
