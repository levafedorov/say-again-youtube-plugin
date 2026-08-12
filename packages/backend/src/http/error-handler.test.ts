import { describe, it, expect, vi, afterEach } from 'vitest'
import { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { errorHandler } from './error-handler.js'
import { validationFailed, notFound } from '../services/errors.js'

// The handler logs the real cause server-side by design (AC7); silence it so a
// deliberate throw does not print a stack into a green test run.
afterEach(() => {
  vi.restoreAllMocks()
})

function appThrowing(err: unknown): Hono {
  const app = new Hono()
  app.onError(errorHandler)
  app.get('/boom', () => {
    throw err
  })
  return app
}

describe('errorHandler', () => {
  it('a DomainError still wins: the standard { error: { code, message } } body and its status', async () => {
    const res = await appThrowing(notFound('Card not found.')).request('/boom')
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({
      error: { code: 'not_found', message: 'Card not found.' },
    })
  })

  it('honours an HTTPException instead of flattening it into an opaque 500', async () => {
    const res = await appThrowing(
      new HTTPException(429, { message: 'Slow down.' }),
    ).request('/boom')
    // Before the HTTPException branch existed this was a 500 carrying
    // "An unexpected error occurred." — the status and the reason were both lost.
    expect(res.status).toBe(429)
    expect(await res.text()).toBe('Slow down.')
  })

  it('an HTTPException carrying its own Response is returned as that Response', async () => {
    const res = await appThrowing(
      new HTTPException(401, {
        res: new Response(JSON.stringify({ error: { code: 'custom', message: 'nope' } }), {
          headers: { 'content-type': 'application/json' },
        }),
      }),
    ).request('/boom')
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: { code: 'custom', message: 'nope' } })
  })

  it('anything else is still the generic 500 that leaks no internals (AC7)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await appThrowing(new Error('secret db dsn in here')).request('/boom')
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({
      error: { code: 'internal', message: 'An unexpected error occurred.' },
    })
  })

  it('the bodyLimit pattern is untouched: a thrown validationFailed is still a 400', async () => {
    const res = await appThrowing(validationFailed('Request body is too large.')).request(
      '/boom',
    )
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({
      error: { code: 'validation_failed', message: 'Request body is too large.' },
    })
  })
})
