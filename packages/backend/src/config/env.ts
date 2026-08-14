// Startup environment validation (AC1, AC2; DD §5.5, Epic-1 retro item 4).
// `loadEnv` is a PURE function over an injectable `source` so AC2 can be
// unit-tested without spawning a process: it THROWS a typed error naming the
// missing variable(s); `index.ts` is the only place that turns that throw into
// `process.exit(1)`.
// Story 3.1: SUPABASE_JWKS_URL added for local JWT verification (AC5). This project
// uses asymmetric signing keys (JWKS), not the legacy HS256 shared secret — see
// Dev Agent Record Task 0 finding.
// Story 4.1: STRIPE_SECRET_KEY (instantiates the SDK) + STRIPE_WEBHOOK_SECRET
// (signature verification) landed for the webhook.
// Story 4.3: STRIPE_PORTAL_RETURN_URL landed here — the public https URL Stripe
// returns the user to after they close the Customer Portal (POST /billing/portal).
// 4.1 deliberately deferred it (adding it then would have failed every deploy for
// an unused var); it is now required because the portal endpoint consumes it.
// Its VALUE is a deploy decision (a public https:// URL — Stripe rejects non-http
// and a chrome-extension:// page can't be used); the repo carries only the name.
// CI/CD plan P3: GOOGLE_APPLICATION_CREDENTIALS is deliberately NOT required (and
// not carried in the config) — no backend code reads it. The Google client resolves
// credentials itself via ADC: from that env var when set (local dev, key file) or
// from the attached service account on Cloud Run, where the var is absent.

// DD-32: POSTHOG_API_KEY, POSTHOG_HOST and POSTHOG_ENVIRONMENT are deliberately NOT in
// REQUIRED_VARS, on the GOOGLE_APPLICATION_CREDENTIALS precedent: an unconfigured
// deploy must boot normally. Absent means analytics is unconfigured — `POST /a/e` still
// answers 204 and nothing is forwarded — which is the state the store build is in until
// Lev sets a key, and is also what protects a developer running the stack without one.

// DD-36: TRANSLATE_DAILY_CHAR_BUDGET follows the same "not required, but fatal if
// unreadable" shape — absent means the documented default, a value nobody can parse is a
// startup failure. It is the one variable here whose accepted range INCLUDES zero.

// DD-40: TRUSTED_CLIENT_IP_HEADER and EDGE_SHARED_SECRET are optional on the
// POSTHOG_API_KEY precedent — both absent means the rate limiter keys exactly as it did
// before, which is the state local dev, the unit suite and the e2e harness are in and must
// stay in. But "optional" is not "unvalidated", on two counts, and BOTH are corrections of
// what this comment used to claim (review finding, 2026-08-12):
//
//  - THEY ARE A PAIR, NOT TWO VARIABLES. The header name says WHERE the identity is; the
//    secret says WHETHER TO BELIEVE IT. One without the other is not a weaker mode, it is
//    a boot failure — a service that trusted the identity header without authenticating
//    the edge is the exact defect the secret exists to remove (DD-40 rule 1).
//  - AN UNPARSEABLE HEADER NAME IS FATAL HERE, NOT PER REQUEST. This file used to say
//    "there is nothing to validate beyond 'is it blank': any header name is a legal value".
//    That was FALSE and is deleted rather than softened, because believing it is what put
//    the check in the wrong place. `Headers.get` THROWS a TypeError on a name that is not
//    a legal HTTP token, so a pasted `TRUSTED_CLIENT_IP_HEADER=x-sa-client-ip` (the whole
//    line into the value field) or `x sa client ip` (spaces for hyphens) turns EVERY
//    request to /auth/*, /translate, /a and /webhooks/stripe into a 500 — while /health,
//    which carries no limiter, stays green and Cloud Run therefore keeps the broken
//    revision serving traffic. Absent means the documented default; present but
//    unparseable means refuse to start (the treatment PORT and the translate budget
//    already get).
//
// What still cannot be detected here is a name that is legal but WRONG — one our Worker
// does not set — EXCEPT for the closed set of such names that is decidable without knowing
// the deployment, which `resolveTrustedEdge` refuses by hand and explains there. The
// undetectable remainder (a typo like `x-sa-clientip`) presents on the first request as
// every caller sharing one bucket, and is cleared by unsetting both variables
// (docs/DELIVERY.md §2.1.1 has the three-step deploy order, the two-observation
// post-deploy check and the rollback).

import type { AnalyticsEnvironment } from '@say-again/shared'
// The secret's header NAME, imported rather than re-spelled: this file refuses to start
// when the identity variable is set to it, and a second copy of the string here would let
// the two drift apart silently. The dependency does not cycle — rate-limit.ts imports only
// hono + services/errors.ts, never the config.
import { EDGE_KEY_HEADER } from '../http/middleware/rate-limit.js'

export interface BackendConfig {
  supabaseUrl: string
  supabaseSecretKey: string
  supabaseJwksUrl: string
  gcpProjectId: string
  stripeSecretKey: string
  stripeWebhookSecret: string
  stripePortalReturnUrl: string
  port: number
  /** PostHog project API key. Absent ⇒ analytics unconfigured (DD-32). */
  posthogApiKey: string | undefined
  /** PostHog ingestion origin, e.g. https://eu.i.posthog.com. Absent ⇒ unconfigured.
   *  The region is not a default we may pick: the privacy policy has to name where the
   *  data goes, so an unset host means "nowhere" rather than "somewhere sensible". */
  posthogHost: string | undefined
  /**
   * Which environment every forwarded event is stamped with (AC-109).
   *
   * From `POSTHOG_ENVIRONMENT` — its own variable, deliberately not a general
   * `APP_ENV`: this codebase has no notion of an application environment, and
   * inventing one here would make every later reader ask what else it governs. This
   * governs exactly one field of one payload, and its name says so.
   *
   * **Absent, blank or unrecognised means `dev`, never `prod`**, and the asymmetry is
   * the decision rather than a default. Production mislabelled as `dev` fails LOUDLY —
   * the production dashboards read zero, somebody notices within a day, and the events
   * are still there to relabel. Development mislabelled as `prod` fails SILENTLY and
   * permanently: a free PostHog organisation has one project, so an evening of manual
   * testing would sit inside the retention and funnel numbers forever, and analytics
   * events cannot be selectively deleted. The default belongs on the side where a
   * mistake announces itself.
   *
   * The client cannot influence it: it is read here, from this process's own
   * configuration, and `environment` arriving in a request body is dropped like any
   * other unlisted property.
   */
  analyticsEnvironment: AnalyticsEnvironment
  /**
   * How many characters `POST /translate` may send to the paid vendor in one UTC day,
   * across every instance of this service (DD-36, NFR21). From
   * `TRANSLATE_DAILY_CHAR_BUDGET`; absent or blank means {@link DEFAULT_TRANSLATE_DAILY_CHAR_BUDGET}.
   *
   * It is NOT in `REQUIRED_VARS` — an unset value has a safe, deliberate meaning and a
   * deploy that never sets it must still boot. A value that is PRESENT but unreadable is
   * the opposite case and is fatal (the treatment `PORT` gets): a spending guard nobody
   * can parse must not start quietly with a number the operator did not choose.
   *
   * **`0` is valid and is the kill switch** — it means "call the vendor for nothing
   * today", enforced by the same reservation, and it needs a configuration change rather
   * than a code deploy on the day abuse actually starts.
   */
  translateDailyCharBudget: number
  /**
   * The name of the private header our own Cloudflare Worker sets from `CF-Connecting-IP`
   * — the whole switch for DD-40. From `TRUSTED_CLIENT_IP_HEADER`.
   *
   * **Absent or blank means today's keying, unchanged**: `x-forwarded-for` first hop →
   * socket peer → `'unknown'`. That is the unconfigured state, not a fallback anyone has
   * to reason about at runtime, and it is what keeps the unit suite, `pnpm dev:backend`
   * and the e2e harness byte-for-byte as they were.
   *
   * **Present means the limiter reads that header and nothing else**, and a request that
   * arrives without it — one that reached Cloud Run without passing our edge — is keyed
   * to one shared bucket (`DIRECT_CLIENT_KEY`).
   *
   * Lower-cased on read, because header names are case-insensitive and the operator
   * types this value by hand. Its value must equal the header the Worker sets
   * (`docs/DELIVERY.md` §2.1.1, where both are written down side by side).
   *
   * **Present but not a legal HTTP header name throws at load** (A8): `Headers.get`
   * throws on such a name, which would otherwise be a 500 on every throttled request
   * with `/health` still green.
   *
   * **Required together with {@link edgeSharedSecret}** — either one alone throws.
   */
  trustedClientIpHeader: string | undefined
  /**
   * The shared secret our own Cloudflare Worker sends in the fixed header
   * `x-sa-edge-key`, and the reason the identity above may be believed at all (DD-40,
   * amended). From `EDGE_SHARED_SECRET`.
   *
   * Without it the fix relocates the hole instead of closing it: the Cloud Run
   * `run.app` URL is publicly reachable and no Worker sits on that path to delete
   * anything, so a caller who points at it and mints a fresh identity header per request
   * gets a fresh counter per request — the brute force DW-7 exists to stop, one hostname
   * to the left. With it, such a caller carries no valid `x-sa-edge-key`, the identity
   * header is never read, and every bypassing request shares one bucket.
   *
   * Its VALUE is a secret (`openssl rand -hex 32`, deploy secret store, never the repo).
   * Its HEADER's name is not, and is therefore a constant in the code and in the Worker
   * rather than configuration: the name protects nothing.
   *
   * **Required together with {@link trustedClientIpHeader}** — either one alone throws.
   */
  edgeSharedSecret: string | undefined
}

const REQUIRED_VARS = [
  'SUPABASE_URL',
  'SUPABASE_SECRET_KEY',
  'SUPABASE_JWKS_URL',
  'GCP_PROJECT_ID',
  'STRIPE_SECRET_KEY',
  'STRIPE_WEBHOOK_SECRET',
  'STRIPE_PORTAL_RETURN_URL',
] as const

const DEFAULT_PORT = 3000

/**
 * The default daily character budget for `POST /translate` (DD-36).
 *
 * THE SINGLE DEFINITION SITE of this number — it exists here and nowhere else. Not in
 * SQL (the function takes it as `p_budget`, so the database enforces the count and never
 * owns the number), not in the service, not in the route.
 *
 * 20 000 is sized against measured live usage of ~74 characters a day and Google's
 * 500 000-characters-a-month free allowance: burned in full every single day of a month
 * it is 600 000 characters, i.e. roughly two dollars of overage — which is what a cap is
 * for. It is ~270× real usage, so it does not bind an honest user, and it is ~1/150 of
 * what Google's own minimum quota would permit per minute.
 */
export const DEFAULT_TRANSLATE_DAILY_CHAR_BUDGET = 20_000

/** An absurd value is far more likely to be a typo than an intention; refuse it loudly. */
const MAX_TRANSLATE_DAILY_CHAR_BUDGET = 1_000_000_000

// Thrown when one or more required env vars are absent/blank. Carries the list
// so callers (and tests) can assert on exactly which variables were missing.
export class EnvValidationError extends Error {
  readonly missing: readonly string[]
  constructor(missing: readonly string[]) {
    super(`Missing required environment variable(s): ${missing.join(', ')}`)
    this.name = 'EnvValidationError'
    this.missing = missing
  }
}

// STRIPE_PORTAL_RETURN_URL must be a real public https:// URL — Stripe's
// billingPortal.sessions.create rejects a non-http return_url, and a
// chrome-extension:// page can't be used. Validating only presence (blank check)
// lets a scheme-less or http:// typo boot green, then fail at the user's first
// "Manage subscription" click (surfacing as a 503). Fail fast at startup instead.
function isHttpsUrl(raw: string): boolean {
  try {
    return new URL(raw).protocol === 'https:'
  } catch {
    return false
  }
}

// A blank optional variable means "not set". Cloud Run and .env files both make it
// easy to leave a key present and empty, and an empty PostHog key that read as
// "configured" would send every event to a 401 forever.
function blankToUndefined(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined
  const trimmed = raw.trim()
  return trimmed === '' ? undefined : trimmed
}

// An unrecognised value resolves to `dev` rather than throwing, for the same reason the
// absent case does: a typo that stops the whole service from booting is a worse outcome
// than a mislabelled event that reads zero on a dashboard and gets noticed. Only the
// exact string `prod` produces `prod` — there is no fuzzy matching, so "production",
// "PROD " or "true" all land on the loud side.
function resolveAnalyticsEnvironment(raw: string | undefined): AnalyticsEnvironment {
  return raw?.trim() === 'prod' ? 'prod' : 'dev'
}

function resolvePort(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === '') return DEFAULT_PORT
  // Strict base-10 digits only — Number() would silently coerce hex/octal/float
  // (e.g. Number('0x1F') === 31), binding an unintended port.
  const trimmed = raw.trim()
  const port = Number(trimmed)
  if (!/^\d+$/.test(trimmed) || port <= 0 || port > 65535) {
    throw new EnvValidationError([`PORT (invalid value "${raw}")`])
  }
  return port
}

// Same strictness as resolvePort, and for a stronger reason: this number is a spending
// cap. `Number()` alone would read '0x1F' as 31, '1e9' as a billion and ' 12 ' as 12, so
// a base-10-digits-only test decides first and the numeric value is only trusted after it.
// A leading '-' therefore fails the regex rather than producing a negative budget.
//
// ZERO IS DELIBERATELY INSIDE THE ACCEPTED RANGE (DD-36): it is the kill switch. `>= 0`
// rather than `> 0` is the one place this differs from resolvePort, where 0 is not a port.
function resolveTranslateDailyCharBudget(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === '') return DEFAULT_TRANSLATE_DAILY_CHAR_BUDGET
  const trimmed = raw.trim()
  const budget = Number(trimmed)
  if (
    !/^\d+$/.test(trimmed) ||
    !Number.isSafeInteger(budget) ||
    budget < 0 ||
    budget > MAX_TRANSLATE_DAILY_CHAR_BUDGET
  ) {
    throw new EnvValidationError([`TRANSLATE_DAILY_CHAR_BUDGET (invalid value "${raw}")`])
  }
  return budget
}

// A legal HTTP field name is a `token` (RFC 9110 §5.1): one or more of these characters
// and nothing else. Anything outside it — a space, an '=', a quote, a colon, a newline —
// makes `Headers.get` throw a TypeError rather than return undefined, which is why this
// test exists at all (A8).
const HTTP_TOKEN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/

/**
 * Resolve the DD-40 pair, or refuse to start (A8).
 *
 * Three legal outcomes and no fourth: neither set (today's keying, the state local dev,
 * the unit suite and the e2e harness are in), both set and the name parseable, or a throw.
 *
 * **Both directions of the half-configured state are fatal, and the mirror is a decision
 * rather than an oversight.** The journal and DD-40 rule 1 spell out only one direction —
 * a header without a secret, which would trust an unauthenticated header and is the whole
 * defect the secret removes. The mirror (a secret without a header) cannot be *unsafe*: no
 * header name means no identity is read. It is refused anyway because it can only be a
 * mistake, and every reading of it is a bad one: an operator who meant to configure the
 * pair and mistyped the header variable's NAME would otherwise boot green, protecting
 * nothing, looking configured — the "broken state indistinguishable from the working
 * state" this project refuses elsewhere. The cost is named rather than discovered: the
 * documented rollback is "clear BOTH variables" (`DELIVERY.md` §2.1.1), so an operator who
 * clears only the header under pressure gets a revision that will not start instead of one
 * back on today's behaviour. That is survivable in a way the silent case is not — Cloud
 * Run does not route traffic to a revision that fails to boot, so the previous one keeps
 * serving — and the message below names the second variable so the fix is one edit away.
 */
function resolveTrustedEdge(source: NodeJS.ProcessEnv): {
  trustedClientIpHeader: string | undefined
  edgeSharedSecret: string | undefined
} {
  // Blank ⇒ undefined ⇒ the unconfigured branch (DD-40), and lower-cased because header
  // names are case-insensitive but a Map key is not.
  const header = blankToUndefined(source.TRUSTED_CLIENT_IP_HEADER)?.toLowerCase()
  const secret = blankToUndefined(source.EDGE_SHARED_SECRET)

  if (header !== undefined && secret === undefined) {
    throw new EnvValidationError([
      'EDGE_SHARED_SECRET (required whenever TRUSTED_CLIENT_IP_HEADER is set: without it ' +
        'the client identity header would be believed from any caller, including one ' +
        'reaching the run.app URL directly — see DD-40). Set both, or clear both.',
    ])
  }
  // Past the check above, a header implies a secret. Case does not affect legality, so the
  // check runs on the lower-cased name but REPORTS the raw one: the operator has to be able
  // to match the message against what they typed into the console field.
  if (header !== undefined && !HTTP_TOKEN.test(header)) {
    const raw = source.TRUSTED_CLIENT_IP_HEADER?.trim()
    throw new EnvValidationError([
      `TRUSTED_CLIENT_IP_HEADER (not a legal HTTP header name: "${raw}". A whole ` +
        'NAME=value line pasted into the value field, or spaces instead of hyphens, ' +
        'does this. Reading such a name throws on EVERY request)',
    ])
  }
  // The wrong-but-legal names that are decidable here (added on review, 2026-08-14;
  // WIDENED on the integration review the same day, which is also why the sentence this
  // comment used to open with — "there is exactly one value we know for certain it must
  // not be" — is gone. It was false, and it named the mildest member of the set).
  //
  // DD-40 is right in general: the loader cannot know which header our Worker actually
  // stamps, so a "legal but wrong" name cannot be caught at load in general. But a CLOSED
  // set of names is decidable, because they share one property the loader can know without
  // knowing the deployment — OUR WORKER DOES NOT SET THEM, and the caller (or an
  // intermediary between the caller and us) does. Point the limiter's key at any of them
  // and the key becomes a string the attacker writes; rotate it per request and the
  // six-digit-code brute force runs exactly as freely as before this batch — which is
  // DW-7, the hole this variable exists to close, reopened by a configuration that boots
  // green. Note that `rate-limit.ts` takes the WHOLE value of the configured header as the
  // key (it does not split on commas — the first-hop logic lives only in the unconfigured
  // branch), so an attacker does not even have to fight an appended edge value: whatever
  // they send is the key.
  //
  // The two failure modes are opposite in loudness, which is why they get separate
  // messages below. The secret's own header is the LOUD one: everybody lands in a single
  // counter, sign-in dies service-wide, somebody notices within minutes. The
  // caller-written names are the QUIET one: /health is fine, sign-in works, translation
  // works, payment works, the console field looks correctly filled — and the limiter binds
  // nobody. `x-forwarded-for` is the name an operator reaches for first, because the
  // variable is *called* "trusted client IP header" and Cloudflare only APPENDS to what the
  // caller sent. `cf-connecting-ip` is the same argument one notch weaker and is refused on
  // DD-40's own evidence: Cloudflare's documentation nowhere states that a client-supplied
  // value of it is overwritten at the edge, which is precisely why the design does not lean
  // on it — an operator who types it there is leaning on it.
  //
  // Refusing the boot is this function's own principle — an unusable configuration stops
  // the service starting rather than failing once per request, or in these cases rather
  // than not failing at all — applied to the cases that are decidable. The cost is one
  // string comparison against a six-element set.
  // The name to put in the message as the RIGHT answer, spelled once for both messages.
  // It is a literal and not an import on purpose: the backend deliberately does not know
  // which header carries the identity — that is the entire point of this variable — so
  // this is a pointer at the documented deployment (`DELIVERY.md` §2.1.1, where the
  // Worker's own `CLIENT_IP_HEADER` has this value), not a value any code path depends on.
  // It was `x-say-again-client-ip` here until the integration review: a name the Worker
  // has never set, which would have sent an operator reading the message straight into the
  // "legal but wrong" state the message exists to steer them out of.
  const CLIENT_IP_HEADER = 'x-sa-client-ip'
  const CALLER_WRITABLE_HEADERS = new Set([
    EDGE_KEY_HEADER, // our own secret's header — the loud case, see the message below
    'x-forwarded-for', // written by the caller; Cloudflare only appends — this IS DW-7
    'forwarded', // RFC 7239, same nature
    'x-real-ip', // a proxy convention, and nothing stops a caller sending it
    'cf-connecting-ip', // DD-40 — nowhere promised that a client value is overwritten
    'true-client-ip', // Cloudflare/Akamai enterprise convention, same nature
  ])
  if (header === EDGE_KEY_HEADER) {
    throw new EnvValidationError([
      `TRUSTED_CLIENT_IP_HEADER (must not be "${EDGE_KEY_HEADER}": that name belongs to ` +
        'the header our edge proves ITSELF with, not to the client identity. Keying on it ' +
        'would put every user who comes through the edge into one shared counter — a ' +
        'service-wide rate-limit outage — and store the shared secret as a counter key. ' +
        `Set it to the header the Worker stamps the client IP into, ${CLIENT_IP_HEADER} ` +
        '— see DD-40 and DELIVERY.md §2.1.1)',
    ])
  }
  if (header !== undefined && CALLER_WRITABLE_HEADERS.has(header)) {
    throw new EnvValidationError([
      `TRUSTED_CLIENT_IP_HEADER (must not be "${header}": that name is one the CALLER — ` +
        'or a proxy between the caller and us — writes, not one our Worker stamps. The ' +
        'rate limiter would take its whole value as the counter key, so a caller could ' +
        'change the key on every request and the limiter would bind nobody: that is ' +
        'exactly the unlimited-attempts hole (DW-7) this variable exists to close, and ' +
        'the service would boot green and look correctly configured while it was open. ' +
        `Set it to the header the Worker stamps the client IP into, ${CLIENT_IP_HEADER} ` +
        '— see DD-40 and DELIVERY.md §2.1.1)',
    ])
  }
  if (secret !== undefined && header === undefined) {
    throw new EnvValidationError([
      'TRUSTED_CLIENT_IP_HEADER (required whenever EDGE_SHARED_SECRET is set: a secret ' +
        'with no header name to authenticate authenticates nothing, and boots looking ' +
        'configured while protecting nothing). Set both, or clear both.',
    ])
  }

  return { trustedClientIpHeader: header, edgeSharedSecret: secret }
}

export function loadEnv(source: NodeJS.ProcessEnv = process.env): BackendConfig {
  const missing = REQUIRED_VARS.filter((key) => {
    const value = source[key]
    return value === undefined || value.trim() === ''
  })
  if (missing.length > 0) {
    throw new EnvValidationError(missing)
  }

  // Present but malformed is still a fatal misconfiguration (same fail-fast contract
  // as a missing var): a non-https STRIPE_PORTAL_RETURN_URL would only blow up later
  // at portal-session creation, per-user, as an opaque 503.
  const portalReturnUrl = source.STRIPE_PORTAL_RETURN_URL!
  if (!isHttpsUrl(portalReturnUrl)) {
    throw new EnvValidationError([
      `STRIPE_PORTAL_RETURN_URL (must be a valid https:// URL, got "${portalReturnUrl}")`,
    ])
  }

  return {
    supabaseUrl: source.SUPABASE_URL!,
    supabaseSecretKey: source.SUPABASE_SECRET_KEY!,
    supabaseJwksUrl: source.SUPABASE_JWKS_URL!,
    gcpProjectId: source.GCP_PROJECT_ID!,
    stripeSecretKey: source.STRIPE_SECRET_KEY!,
    stripeWebhookSecret: source.STRIPE_WEBHOOK_SECRET!,
    stripePortalReturnUrl: portalReturnUrl,
    port: resolvePort(source.PORT),
    posthogApiKey: blankToUndefined(source.POSTHOG_API_KEY),
    posthogHost: blankToUndefined(source.POSTHOG_HOST),
    analyticsEnvironment: resolveAnalyticsEnvironment(source.POSTHOG_ENVIRONMENT),
    translateDailyCharBudget: resolveTranslateDailyCharBudget(
      source.TRANSLATE_DAILY_CHAR_BUDGET,
    ),
    // DD-40's pair. Validated together, at load, or not accepted at all (A7, A8).
    ...resolveTrustedEdge(source),
  }
}
