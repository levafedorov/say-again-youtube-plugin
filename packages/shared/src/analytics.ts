// Product analytics: the ONE definition site for both sides of the wire (DD-32).
//
// Everything here exists to make AC-102 — "nothing about the account or the content
// ever leaves" — a property of the code rather than of whoever adds the next event.
// The mechanism is an ALLOWLIST, `EVENT_PROP_SPEC`, which names every property every
// event may carry AND what a legal value for it looks like. It is applied twice from
// this one file: inside `track()` before the event leaves the calling context, and
// again on the backend before anything is forwarded to PostHog. Two enforcement
// points, one definition — so the two copies cannot disagree.
//
// Three rules the table obeys, each chosen against a specific way this leaks:
//
//   1. It FAILS CLOSED. `scrubProps` iterates the SPEC's keys, never the caller's, so
//      an event with no row in the table yields no properties at all. There is no
//      pass-through path, not even for a name that is in the union.
//   2. It validates VALUES, not only keys. `source`, `surface`, `rating`, `reason`,
//      `kind` and `code` are enums here, so a phrase pasted into one dies on the
//      membership check. The 64-char cap (`MAX_PROP_CHARS`) stops a long phrase; it
//      would not stop a two-word one, which is why the enums carry the real weight.
//   3. `environment` is NOT in this table and must never be. It is stamped by the
//      backend from its own configuration (AC-109); a stamp a caller can set is not
//      a separation, so the client has no way to express it and the backend drops it
//      from the body if it appears.
import * as z from 'zod/mini'
import { SUPPORTED_LANGUAGE_CODES } from './languages.js'

// ---------------------------------------------------------------------------
// Event names
// ---------------------------------------------------------------------------

export type AnalyticsEventName =
  | 'session_started'
  | 'phrase_selected' | 'phrase_saved' | 'phrase_replayed'
  | 'review_session_started' | 'review_card_rated'
  | 'review_session_completed' | 'review_session_abandoned'
  | 'subtitles_unavailable' | 'subtitle_conflict_detected'
  | 'shadowing_started' | 'shadowing_scored' | 'shadowing_failed'
  | 'extension_installed'
  | 'welcome_opened' | 'welcome_language_chosen' | 'welcome_cta_clicked'
  | 'error_occurred'

/** Only these may be a property value. No objects, no arrays of objects, no Error. */
export type AnalyticsValue = string | number | boolean | null

export interface AnalyticsEvent {
  name: AnalyticsEventName
  props: Record<string, AnalyticsValue>
  /** Client clock, so an event queued before an eviction still lands at the right time. */
  at: string // ISO
  /**
   * v4, minted at `track()` time and STORED on the queued event, then forwarded verbatim
   * as PostHog's `uuid` — the field the vendor de-duplicates on.
   *
   * This is the whole of the de-duplication, and it exists for one narrow case which is
   * also the one that matters most. The client drops a batch on a `204`, so a successful
   * send is never retried — but a `204` lost on the way back, or a browser killed between
   * that answer and the drop, leaves the batch on disk and it goes again. Because the
   * uuid was minted once and lives on the stored record, the resend carries the IDENTICAL
   * value and the vendor drops it.
   *
   * Deriving it on the backend by hashing the event was considered and rejected: it needs
   * no wire field, but it makes correctness depend on a canonicalisation of the property
   * bag staying byte-stable across every future refactor, with nothing to signal when it
   * stops — and two genuinely distinct events with identical props in the same
   * millisecond would silently collapse into one, which in practice means a programmatic
   * double-emission, exactly the bug the numbers should reveal. A value that was *stored*
   * can neither drift nor collide.
   *
   * The backend validates the shape and mints a replacement if a caller of the public
   * `/a/e` route supplies anything else.
   */
  uuid: string
}

// ---------------------------------------------------------------------------
// Error codes — the closed list `error_occurred` may carry
// ---------------------------------------------------------------------------

/**
 * A code says WHAT broke, never why. `Error.message` is forbidden precisely because
 * today's error text carries card ids (`retry-pending.ts`) and URLs (`fetch`
 * failures), which makes free text the single most likely route by which user content
 * would reach a vendor. The price is real and accepted: a failure mode nobody
 * anticipated needs a new code and a release before it can be counted (DD-32).
 */
export type AnalyticsErrorCode =
  | 'ui_mount_failed' | 'navigation_watchdog_fired' | 'save_failed' | 'delete_failed'
  | 'outbox_enqueue_failed' | 'sync_pass_failed' | 'merge_failed'
  | 'review_player_unavailable' | 'backend_contract_mismatch' | 'enabled_flag_read_failed'
  // The review player's distinct ways of failing (added 2026-08-02).
  // SRS §4.19 (`error_occurred`) requires ONE CODE PER REASON. The first specification
  // of this asked instead for the player's failure to be counted "with its existing
  // reason string, which is already an enum", and that was impossible twice over: this
  // event admits exactly one property, and the string is not an enum —
  // `player-error-${code}` is built by concatenation. Splitting the reason into codes is
  // how the distinction survives with no free text anywhere near the wire, and the
  // distinction earns its keep: a video whose owner forbids embedding is a fact about
  // that video with nothing wrong on our side, whereas a timeout or an unreachable relay
  // is ours to fix.
  | 'review_player_embed_refused' | 'review_player_timeout'
  | 'review_player_relay_unreachable' | 'review_player_offline' | 'review_player_error'

export const ANALYTICS_ERROR_CODES: readonly AnalyticsErrorCode[] = Object.freeze([
  'ui_mount_failed',
  'navigation_watchdog_fired',
  'save_failed',
  'delete_failed',
  'outbox_enqueue_failed',
  'sync_pass_failed',
  'merge_failed',
  // Kept, and NOT made redundant by the five below: it is now the FLOOR of the closed
  // list — a reason the mapping has never seen. A new failure mode arriving in the
  // field then shows up as its own rate change instead of being quietly filed under one
  // of the named codes, which is what a closed list needs a floor for.
  'review_player_unavailable',
  'backend_contract_mismatch',
  'enabled_flag_read_failed',
  'review_player_embed_refused',
  'review_player_timeout',
  'review_player_relay_unreachable',
  'review_player_offline',
  'review_player_error',
])

// ---------------------------------------------------------------------------
// Identity + limits
// ---------------------------------------------------------------------------

/** One pattern, two roles below — a v4 UUID as `crypto.randomUUID()` produces it. */
const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

/** The install id: a v4 UUID and nothing else. */
export const INSTALL_ID_RE = UUID_V4_RE

/** An event's de-duplication id. Same shape, different job — named separately because the
 *  two are validated at different places for different reasons: the install id is an
 *  identity we refuse to guess at, the event uuid is a value we happily replace. */
export const EVENT_UUID_RE = UUID_V4_RE

/** A string value longer than this is dropped whatever its key — so a phrase pasted
 *  into an allowlisted field does not survive either. */
export const MAX_PROP_CHARS = 64

/** The durable client queue is BOUNDED (unlike the card outbox) and drops the OLDEST
 *  on overflow: telemetry must never grow into the user's storage quota to preserve
 *  itself, and a truncated tail shows up as a rate mismatch somebody notices, whereas
 *  a frozen window looks current while answering a question nobody asked (DD-32). */
export const ANALYTICS_QUEUE_MAX = 200

/** Events per drain request. The backend's global 16 KB body cap applies to `/a/e`,
 *  so a full queue would not fit in one request; a drain that leaves a remainder
 *  simply runs again. The backend rejects an array longer than this. */
export const ANALYTICS_MAX_BATCH = 50

/** Discarded at DRAIN time, not at enqueue: a queue that has waited a week belongs to
 *  a browsing session nobody will ask about, and the client clock that stamped it is
 *  the least trustworthy field on it. */
export const ANALYTICS_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000

// ---------------------------------------------------------------------------
// Environment — stamped by the SERVER, never by the client (AC-109)
// ---------------------------------------------------------------------------

export type AnalyticsEnvironment = 'dev' | 'prod'
export const ANALYTICS_ENVIRONMENTS: readonly AnalyticsEnvironment[] = Object.freeze(['dev', 'prod'])

/** The property name the backend stamps. Exported so the backend has one string to
 *  stamp with and one string to strip from an incoming body — never two literals. */
export const ENVIRONMENT_PROP = 'environment'

// ---------------------------------------------------------------------------
// The uninstall answer — a closed enum, which is the enforcement and not politeness
// ---------------------------------------------------------------------------

/**
 * An endpoint that cannot receive prose cannot receive a leak. There is no free-text
 * box anywhere on the goodbye route, and adding one is the single change that would
 * break AC-102 (DD-32).
 */
export type UninstallReason =
  | 'not_used_enough' | 'did_not_work' | 'found_better' | 'too_expensive' | 'other'

export const UNINSTALL_REASONS: readonly UninstallReason[] = Object.freeze([
  'not_used_enough',
  'did_not_work',
  'found_better',
  'too_expensive',
  'other',
])

/** The PostHog event name the uninstall answer becomes. Deliberately NOT a member of
 *  `AnalyticsEventName`: no client ever sends it — the backend mints it from a
 *  validated `POST /a/uninstall` body — so putting it in the client union would widen
 *  the closed list of things a caller may raise for no gain. */
export const UNINSTALL_EVENT_NAME = 'extension_uninstalled'

// ---------------------------------------------------------------------------
// The allowlist
// ---------------------------------------------------------------------------

export type AnalyticsPropSpec =
  | { readonly kind: 'number' }
  | { readonly kind: 'boolean' }
  | { readonly kind: 'string' }
  | { readonly kind: 'enum'; readonly values: readonly string[] }

const NUMBER: AnalyticsPropSpec = { kind: 'number' }
const STRING: AnalyticsPropSpec = { kind: 'string' }
const BOOLEAN: AnalyticsPropSpec = { kind: 'boolean' }
const enumOf = (values: readonly string[]): AnalyticsPropSpec => ({ kind: 'enum', values })

/**
 * The allowlist, with the legal shape of each value. Exhaustive: a key not listed for
 * THAT event is dropped, in the client and again on the backend.
 *
 * `surface` appears on two events with DIFFERENT legal sets, which is why the spec is
 * per event and per property rather than a global table keyed by property name.
 */
export const EVENT_PROP_SPEC: Readonly<
  Record<AnalyticsEventName, Readonly<Record<string, AnalyticsPropSpec>>>
> = Object.freeze({
  // SRS §4.19 (`session_started`) — one session per period of use, not one per page.
  session_started: Object.freeze({
    surface: enumOf(['watch', 'dashboard']),
    days_since_install: NUMBER,
  }),
  // SRS §4.19 (`phrase_selected`)
  phrase_selected: Object.freeze({
    source: enumOf(['native', 'strip']),
    word_count: NUMBER,
    has_per_word_timing: BOOLEAN,
    native_language_set: BOOLEAN,
  }),
  // SRS §4.19 (`phrase_saved`) — `translation_lang` is an enum over the supported list, not a free
  // string: a language code has a closed set, so nothing else may be spelled there.
  phrase_saved: Object.freeze({
    word_count: NUMBER,
    had_translation: BOOLEAN,
    translation_lang: enumOf(SUPPORTED_LANGUAGE_CODES),
    precise_timing: BOOLEAN,
    deck_size_after: NUMBER,
  }),
  // SRS §4.19 (`phrase_replayed`) — `strip_line` replays a caption line rather than a saved phrase, so it
  // must stay distinguishable and must not inflate "people replay their saved phrases".
  phrase_replayed: Object.freeze({
    surface: enumOf([
      'capture_popup',
      'capture_loop',
      'deck_same_video',
      'deck_cross_video',
      'strip_line',
      'review_card',
    ]),
  }),
  // SRS §4.19 (`review_session_started`)
  review_session_started: Object.freeze({
    cards_overdue_count: NUMBER,
    days_overdue: NUMBER,
    session_size: NUMBER,
  }),
  // SRS §4.19 (`review_card_rated`) — the FOUR real ratings (shared/srs/types.ts), not three.
  review_card_rated: Object.freeze({
    rating: enumOf(['again', 'hard', 'good', 'easy']),
    reps: NUMBER,
    interval_days_after: NUMBER,
    position_in_session: NUMBER,
  }),
  // SRS §4.19 (`review_session_completed`) — the four-way tally is FLATTENED into four numbers because
  // `AnalyticsValue` admits no objects; `tally: {…}` has no legal representation.
  review_session_completed: Object.freeze({
    cards_rated: NUMBER,
    tally_again: NUMBER,
    tally_hard: NUMBER,
    tally_good: NUMBER,
    tally_easy: NUMBER,
  }),
  review_session_abandoned: Object.freeze({
    cards_rated: NUMBER,
  }),
  // SRS §4.19 — `subtitles_unavailable` and `subtitle_conflict_detected`
  subtitles_unavailable: Object.freeze({
    reason: enumOf(['no_tracks', 'attempts_exhausted']),
    waited_ms: NUMBER,
  }),
  subtitle_conflict_detected: Object.freeze({
    kind: enumOf(['asr_track_mismatch', 'foreign_mutation']),
  }),
  // EXP-01 (AI shadowing) — the three moments of one attempt: the microphone was
  // pressed, a score came back, or it did not. Split rather than one event with an
  // outcome property so "how many people press the microphone at all" is a count of one
  // event and does not depend on summing the ways an attempt can end.
  //
  // `lang` is a plain string here, unlike `phrase_saved.translation_lang` which is an
  // enum. That is deliberate and it is the difference between the two values: the
  // translation language is a choice the viewer makes from OUR closed list, while this
  // is whatever the caption track called itself. An enum would drop precisely the
  // unexpected codes that would explain a low score — the reading we are collecting this
  // for. It is a language tag by construction (`lib/shadowing/lang.ts` emits nothing
  // else) and carries no content about the viewer or the video.
  shadowing_started: Object.freeze({
    surface: enumOf(['strip_panel', 'capture_card']),
    lang: STRING,
  }),
  shadowing_scored: Object.freeze({
    surface: enumOf(['strip_panel', 'capture_card']),
    lang: STRING,
    /** 0–100, share of the line's words the speaker hit. */
    percent: NUMBER,
    /** How long the thing being repeated was — a two-word line and a twenty-word one
     *  are not the same attempt, and the percentage alone hides that. */
    word_count: NUMBER,
  }),
  shadowing_failed: Object.freeze({
    surface: enumOf(['strip_panel', 'capture_card']),
    lang: STRING,
    reason: enumOf(['unsupported', 'denied', 'no-microphone', 'silence', 'offline', 'failed']),
  }),
  // The counterpart to `extension_uninstalled` (which the BACKEND mints from the goodbye
  // page). Raised by the worker on `runtime.onInstalled` with reason `install`, and never
  // on an update — so it counts people, not releases.
  //
  // Why it is not enough to read the store's own install number: that number counts what
  // Google saw, and says nothing about whether the extension ever ran on the machine. This
  // fires from the worker's first breath, so `installed` minus `welcome_opened` is the
  // size of the group that installed and never even saw the page.
  //
  // No properties. Everything worth knowing about an install — when, which install id,
  // which environment — is already on every event by construction.
  extension_installed: Object.freeze({}),
  // EXP-02 (the welcome page on install) — the first three steps of the funnel that was
  // previously invisible. `welcome_opened` is the one that matters most: it is the first
  // evidence anywhere that an INSTALL turned into a person. Until it existed, someone who
  // installed and never captured a phrase produced no events at all, which is why "where
  // did the other installs go" had no answer.
  //
  // Deliberately NO session is opened by this page (it declares no surface): a session is
  // meant to mean a period of USE, and a tab the extension opened for itself is not that.
  welcome_opened: Object.freeze({
    /** True when a language was already set — i.e. this is a re-install or a re-open,
     *  not a first arrival. Without it every re-install would read as a new user. */
    language_already_set: BOOLEAN,
  }),
  welcome_language_chosen: Object.freeze({
    language: enumOf(SUPPORTED_LANGUAGE_CODES),
    /** True when this replaced an earlier choice on the same visit — so "people change
     *  their mind here" does not get counted as "people choose a language here". */
    changed: BOOLEAN,
  }),
  welcome_cta_clicked: Object.freeze({
    /** Whether they had answered the language question before pressing it. Someone who
     *  leaves for YouTube without a language will meet the in-player window instead. */
    language_set: BOOLEAN,
  }),
  // SRS §4.19 (`error_occurred`) — exactly one property, and its value must be a member of the closed
  // list. `Error.message` has no route to the wire.
  error_occurred: Object.freeze({
    code: enumOf(ANALYTICS_ERROR_CODES),
  }),
})

/**
 * The key allowlist, derived from the spec above so there is exactly one place a
 * property is declared. Exhaustive: a key not listed for THAT event is dropped, in
 * the client and again on the backend. This is the table that makes AC-102 checkable
 * by reading one file.
 */
export const EVENT_PROPS: Readonly<Record<AnalyticsEventName, readonly string[]>> =
  Object.freeze(
    Object.fromEntries(
      Object.entries(EVENT_PROP_SPEC).map(([name, spec]) => [name, Object.freeze(Object.keys(spec))]),
    ),
  ) as Readonly<Record<AnalyticsEventName, readonly string[]>>

const EVENT_NAMES = Object.keys(EVENT_PROP_SPEC) as AnalyticsEventName[]

/** Runtime membership test for a name arriving off the wire. An unknown name is
 *  DROPPED, never rejected: an older client must not start erroring because the
 *  server moved on, and a newer one must not be able to invent an event. */
export function isAnalyticsEventName(name: unknown): name is AnalyticsEventName {
  return typeof name === 'string' && (EVENT_NAMES as string[]).includes(name)
}

/**
 * The SECOND net, not the first. A blacklist catches `phrase_text` and does not catch
 * `phrase`, `text` or `snippet` — which is why the allowlist above is primary and this
 * list only doubles up over the same ground. `environment` and `install_id` are on it
 * so a caller cannot forge the two fields the SERVER owns.
 */
export const FORBIDDEN_PROP_KEYS: readonly string[] = Object.freeze([
  'phrase_text', 'phrase', 'text', 'snippet', 'caption', 'subtitle', 'transcript',
  'translation', 'translated_text',
  'video_title', 'video_url', 'video_id', 'videoId', 'title',
  'url', 'page_url', 'href', 'referrer', 'search',
  'email', 'user_id', 'userId', 'account', 'name',
  'access_token', 'refresh_token', 'token', 'authorization',
  'message', 'error', 'stack', 'cause', 'detail',
  'card_id', 'cardId',
  'install_id', 'distinct_id', ENVIRONMENT_PROP,
])

function coerce(spec: AnalyticsPropSpec, value: unknown): AnalyticsValue | undefined {
  // `null` is admitted for every property: it carries no content by construction and
  // it is the honest encoding of "this event has no value here" (an unrated card, a
  // saved phrase with no translation language).
  if (value === null) return null
  switch (spec.kind) {
    case 'number':
      return typeof value === 'number' && Number.isFinite(value) ? value : undefined
    case 'boolean':
      return typeof value === 'boolean' ? value : undefined
    case 'string':
      return typeof value === 'string' && value.length > 0 && value.length <= MAX_PROP_CHARS
        ? value
        : undefined
    case 'enum':
      return typeof value === 'string' &&
        value.length <= MAX_PROP_CHARS &&
        spec.values.includes(value)
        ? value
        : undefined
  }
}

/**
 * Returns only the safe pairs for THIS event. Never throws.
 *
 * It iterates the SPEC, never the caller's object, which is what makes the allowlist
 * a wall rather than a filter: a key nobody wrote down cannot be reached at all, and
 * an event name with no row yields `{}`.
 */
export function scrubProps(
  name: AnalyticsEventName,
  props: Record<string, unknown>,
): Record<string, AnalyticsValue> {
  const out: Record<string, AnalyticsValue> = {}
  try {
    const spec = EVENT_PROP_SPEC[name] as Record<string, AnalyticsPropSpec> | undefined
    if (!spec) return out
    if (props === null || typeof props !== 'object') return out
    for (const key of Object.keys(spec)) {
      if (FORBIDDEN_PROP_KEYS.includes(key)) continue
      if (!Object.prototype.hasOwnProperty.call(props, key)) continue
      const coerced = coerce(spec[key]!, (props as Record<string, unknown>)[key])
      if (coerced !== undefined) out[key] = coerced
    }
  } catch {
    // A scrubber that throws would take the caller's own code down with it (AC-107).
    return {}
  }
  return out
}

// ---------------------------------------------------------------------------
// The wire schemas — deliberately PERMISSIVE in shape, strict in the allowlist
// ---------------------------------------------------------------------------

/**
 * Validates the ENVELOPE only. The event `name` is a plain string here and `props` a
 * plain record on purpose: a batch must never be rejected because one event inside it
 * used a name this server does not know (an older or newer client), so unknown names
 * and unknown properties are dropped by `scrubProps` afterwards rather than 4xx'd here.
 */
export const AnalyticsIngestEventSchema = z.object({
  name: z.string().check(z.maxLength(64)),
  props: z.record(z.string(), z.unknown()),
  at: z.string().check(z.maxLength(40)),
  // Deliberately OPTIONAL and only length-bounded here, not shape-checked. The route is
  // public and unauthenticated, so a caller can put anything in this field — and the
  // answer to that must not be rejecting the whole batch, which would also punish a
  // client version we have not shipped yet. The service checks it against `EVENT_UUID_RE`
  // and mints a replacement when it does not match, so junk costs the sender its own
  // de-duplication and costs everyone else nothing.
  uuid: z.optional(z.string().check(z.maxLength(64))),
})

export const AnalyticsIngestRequestSchema = z.object({
  install_id: z.string().check(z.regex(INSTALL_ID_RE)),
  events: z.array(AnalyticsIngestEventSchema).check(z.maxLength(ANALYTICS_MAX_BATCH)),
})

export type AnalyticsIngestRequest = z.infer<typeof AnalyticsIngestRequestSchema>

/** `reason` is a closed enum and `install_id` a UUID — and that is the entire body.
 *  There is nothing else it can carry. */
export const UninstallRequestSchema = z.object({
  install_id: z.string().check(z.regex(INSTALL_ID_RE)),
  reason: z.enum(UNINSTALL_REASONS as [UninstallReason, ...UninstallReason[]]),
})

export type UninstallRequest = z.infer<typeof UninstallRequestSchema>
