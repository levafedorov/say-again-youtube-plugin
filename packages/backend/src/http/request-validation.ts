// The two helpers every JSON route needs, defined ONCE (DD §5.3, DD-12).
//
// `parseJson` and `formatIssues` were previously copy-pasted verbatim into `auth.ts`,
// `cards.ts`, `profile.ts` and `translate.ts`, each with its own private `ZodIssue`
// interface beside them. Four identical copies is four places for the wire-visible
// message to drift, and the messages are asserted on by the route tests — so this module
// is a MOVE, not a rewrite. The strings it produces are byte-identical to what the four
// copies produced.
//
// Deliberately NOT `@hono/zod-validator`: that is an extra dependency, and DD-12 keeps
// schema ownership in `packages/shared`. The routes go on calling `Schema.safeParse`
// themselves; only the shared plumbing around it lives here.
import { validationFailed } from '../services/errors.js'

/**
 * The shape of a Zod issue this module actually reads — its location and its text.
 *
 * Structural rather than imported from Zod on purpose: it keeps the HTTP layer's
 * formatting free of a direct dependency on the validation library's own error types,
 * and Zod 4's issue type satisfies it as-is. That last part is what makes the
 * `parsed.error.issues as ZodIssue[]` cast the four routes each carried unnecessary —
 * it was asserting a compatibility that already held — so the casts are gone and the
 * `issues` array is passed straight in.
 *
 * Both members are `readonly` so a caller's mutable array assigns without complaint.
 */
export interface FormattableIssue {
  readonly path: readonly PropertyKey[]
  readonly message: string
}

/**
 * Build a safe, field-level message from Zod issues — never a stack or an SDK error.
 *
 * `"field.path: message"` per issue, joined with `"; "`. An issue with an empty path is
 * about the body as a whole and is labelled `body`.
 */
export function formatIssues(issues: readonly FormattableIssue[]): string {
  return issues
    .map((issue) => {
      const field = issue.path.length > 0 ? issue.path.join('.') : 'body'
      return `${field}: ${issue.message}`
    })
    .join('; ')
}

/**
 * Read the request body as JSON, or throw the standard 400.
 *
 * Structurally typed on `c` rather than taking a Hono `Context`, exactly as the four
 * copies were: it is the whole reason this function is unit-testable without building an
 * app, and a real `Context` still satisfies it.
 */
export async function parseJson(c: { req: { json(): Promise<unknown> } }): Promise<unknown> {
  try {
    return await c.req.json()
  } catch {
    throw validationFailed('Request body must be valid JSON.')
  }
}
