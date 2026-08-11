import { describe, it, expect } from 'vitest'
import { TranslateRequestSchema } from '@say-again/shared'
import { formatIssues, parseJson } from './request-validation.js'
import { DomainError } from '../services/errors.js'

// These assertions exist to pin the WIRE STRINGS, not the implementation. The four
// routes' private copies of these helpers were merged into one module; the route tests
// assert on the messages that come out, so any drift here is a contract break.
describe('formatIssues', () => {
  it('renders one issue as "field: message"', () => {
    expect(formatIssues([{ path: ['text'], message: 'Required' }])).toBe('text: Required')
  })

  it('joins a nested path with dots', () => {
    expect(formatIssues([{ path: ['cards', 0, 'phrase'], message: 'Too long' }])).toBe(
      'cards.0.phrase: Too long',
    )
  })

  it('labels an empty path "body" — the issue is about the body as a whole', () => {
    expect(formatIssues([{ path: [], message: 'Expected object' }])).toBe(
      'body: Expected object',
    )
  })

  it('joins several issues with "; "', () => {
    expect(
      formatIssues([
        { path: ['text'], message: 'Required' },
        { path: ['targetLang'], message: 'Invalid' },
      ]),
    ).toBe('text: Required; targetLang: Invalid')
  })

  it("accepts a Zod 4 error's own issues array with no cast", () => {
    // This is the whole reason the four `parsed.error.issues as ZodIssue[]` casts could
    // be deleted rather than moved: Zod's issue type already satisfies the parameter.
    const parsed = TranslateRequestSchema.safeParse({})
    expect(parsed.success).toBe(false)
    if (parsed.success) return
    expect(formatIssues(parsed.error.issues)).toContain('text: ')
  })
})

describe('parseJson', () => {
  it('returns the parsed body', async () => {
    const c = { req: { json: async () => ({ text: 'hi' }) } }
    await expect(parseJson(c)).resolves.toEqual({ text: 'hi' })
  })

  it('throws the standard validation_failed 400 when the body is not JSON', async () => {
    const c = {
      req: {
        json: async () => {
          throw new SyntaxError('Unexpected token')
        },
      },
    }
    await expect(parseJson(c)).rejects.toBeInstanceOf(DomainError)
    await expect(parseJson(c)).rejects.toMatchObject({
      code: 'validation_failed',
      message: 'Request body must be valid JSON.',
    })
  })
})
