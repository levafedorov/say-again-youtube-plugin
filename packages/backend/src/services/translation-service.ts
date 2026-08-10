// Translation orchestration (DD §5.1 service layer). Vendor-agnostic: depends
// ONLY on the TranslationProvider + TranslationsCache + TranslationBudget
// interfaces, so it is unit-tested with mocks and never imports a vendor SDK
// (DD-11).
//
// Flow: hash text → cache get (hit returns immediately, no vendor call and NO
//   budget spent — AC4) → miss → budget.reserve(text.length) → refused ⇒ throw
//   translation_unavailable → granted ⇒ provider.translate → cache put on
//   success → return (AC3).
// On provider failure the provider throws `translation_unavailable`; we do NOT
// cache and do NOT retry the vendor (AC6) — the throw propagates to the route.
import { createHash } from 'node:crypto'
import type { SupportedLanguageCode } from '@say-again/shared'
import type { TranslationProvider } from '../providers/translation-provider.js'
import type { TranslationsCache } from '../providers/translations-cache.js'
import type { TranslationBudget } from '../providers/translation-budget.js'
import { translationUnavailable } from './errors.js'

export interface TranslationService {
  translate(text: string, targetLang: SupportedLanguageCode): Promise<string>
}

export interface TranslationServiceDeps {
  provider: TranslationProvider
  cache: TranslationsCache
  /**
   * The daily character budget (DD-36, NFR21). REQUIRED, deliberately not optional: a
   * money guard that a forgotten wiring line silently removes is the shape DD-28 rejects
   * as worse than no guard at all — it looks enforced and is not.
   */
  budget: TranslationBudget
  // Injectable so tests can assert best-effort cache-failure logging without
  // console noise; defaults to the real console.
  logger?: Pick<Console, 'error' | 'warn'>
}

function hashText(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

export function createTranslationService(
  deps: TranslationServiceDeps,
): TranslationService {
  const logger = deps.logger ?? console

  // The once-a-day latch for the exhaustion line, held in this closure on purpose
  // (DD-36). Deliberately NOT durable: the line has no correctness role, N instances
  // producing N lines a day is harmless, and making it exact would put a second write on
  // the refusal path. What it has to distinguish is "we are growing" from "we are being
  // abused", and one line a day carrying the day's total does that.
  let lastLoggedDay: string | null = null

  return {
    async translate(text, targetLang) {
      const textHash = hashText(text)

      // Cache READ is best-effort (considerations T-30): a backing-store hiccup
      // falls through to the vendor rather than failing a paid, public endpoint.
      try {
        const cached = await deps.cache.get(targetLang, textHash)
        // A non-empty cached value is a hit (AC4: vendor never called). An empty
        // string is treated as a miss so a legacy/poisoned row self-heals on the
        // next call (the provider no longer writes empty results).
        //
        // A hit returns HERE, having spent nothing: the budget counts vendor calls and
        // only vendor calls, which is the only count that corresponds to an invoice.
        if (cached !== null && cached.length > 0) return cached
      } catch (err) {
        logger.error(
          '[translate] cache read failed; falling through to vendor',
          err,
        )
      }

      // The reservation sits BETWEEN the miss and the vendor call, and it is taken
      // before the call rather than recorded after it (DD-36). Recording afterwards
      // never leaks a character and binds nothing: N requests arriving together would
      // all see room and all call the vendor, and a burst is precisely the abuse this
      // exists to stop. Reserving first makes the overshoot zero.
      let decision
      try {
        decision = await deps.budget.reserve(text.length)
      } catch (err) {
        // FAIL CLOSED — the exact opposite of the cache rule three lines above, and the
        // contradiction is the point (DD-36): the cache is an optimization, so ignoring
        // it preserves correctness; the budget IS the policy, so ignoring it discards
        // the only thing this guard delivers.
        logger.error('[translate] budget check failed; refusing', err)
        throw translationUnavailable(err)
      }

      if (!decision.granted) {
        if (lastLoggedDay !== decision.day) {
          lastLoggedDay = decision.day
          // Four numbers and a date. No phrase, no translation, no card, no user id —
          // there is nothing here that could turn a log into a record of what somebody
          // was watching.
          logger.warn('[translate] daily character budget exhausted', {
            day: decision.day,
            budget: decision.budget,
            used: decision.used,
            requested: text.length,
          })
        }
        // The EXISTING error, deliberately: same code, same 503, same message the client
        // has handled since Story 2.2, so the user meets the path that already shipped —
        // the card saves as `pending` and a later retry fills it in (FR15, AC-59).
        throw translationUnavailable()
      }

      // AC3 / AC6: provider throws translation_unavailable on any vendor failure
      // — the throw propagates and the lines below never run (no cache write).
      // No refund on that path either: a refund is a second write on the error path
      // which can itself fail, and a call we timed out on may have been billed anyway
      // (DD-36).
      const translation = await deps.provider.translate(text, targetLang)

      // Cache WRITE is best-effort (T-30): the translation is already computed
      // and will be returned even if persisting it fails.
      try {
        await deps.cache.put(targetLang, textHash, text, translation)
      } catch (err) {
        logger.error(
          '[translate] cache write failed; returning fresh translation',
          err,
        )
      }

      return translation
    },
  }
}
