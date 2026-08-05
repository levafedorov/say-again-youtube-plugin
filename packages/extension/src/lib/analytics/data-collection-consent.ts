// May this runtime transmit product analytics at all? (DD-33, decision 7; item B4.)
//
// WHY THIS EXISTS, AND WHY IT IS NOT OPTIONAL POLITENESS. Firefox add-ons must declare, in
// `browser_specific_settings.gecko.data_collection_permissions`, every category of data they
// collect and send; the browser shows that declaration to the user at install. Mozilla
// **forbids** listing `technicalAndInteraction` — the category product analytics falls under
// — as `required`. It may only be `optional`. So on Firefox analytics is opt-in BY
// CONSTRUCTION, and sending an event the user has not opted into is not a rough edge, it is
// a policy breach against the store the add-on is listed in.
//
// WHERE IT IS USED: at the drain, and nowhere else. The drain is the single place the
// extension SENDS (DD-32), and the background worker is the single writer, so one check
// there covers every event from every surface. Checking at `track()` instead would put an
// asynchronous permission read on eleven synchronous call sites, on the calling path, in
// contexts that are not allowed to send anything anyway.
//
// ─────────────────────────────────────────────────────────────────────────────────────────
// THE PART TO READ TWICE: **CHROME MUST BE COMPLETELY UNAFFECTED.**
//
// A gate that accidentally silences Chrome analytics is invisible — there is no error, no
// console line and no failing test; the events simply stop arriving, and the first person to
// notice is whoever opens a dashboard weeks later. So the question this module asks is
// deliberately NOT "has the user granted data collection", which Chrome cannot answer and
// which would therefore fail closed on Chrome. It is:
//
//     Does THIS BUILD declare data-collection permissions? If it does, they must be granted
//     before anything is sent. If it does not, nothing has changed and we send as before.
//
// That is a capability read of the running artifact, not a browser check, and it separates
// the two cases structurally rather than by name: the Firefox manifest carries
// `data_collection_permissions` (item A puts it there — AMO requires it for new listings);
// the Chrome manifest carries no `browser_specific_settings` at all, because decision 3
// removes it. A build that declares nothing is a build with nothing to consent to.
//
// The gate only fails closed AFTER the declaration has been positively found — which is
// exactly decision 7's "a runtime that cannot answer counts as not granted", applied to the
// runtimes the question is actually being asked of.
// ─────────────────────────────────────────────────────────────────────────────────────────
//
// KNOWN AND CORRECT: Firefox 128–139 sends nothing, ever. `data_collection_permissions` is
// understood from Firefox 140, and below that the browser neither shows the install prompt
// nor reports a grant — so there is no way for a user on 128–139 to consent, and no way for
// us to claim they did. Silence is the correct reading of an inert consent key, not a gap to
// route around (DD-33, consequences).
//
// The honest summary, and it was taken to Lev as a question with this option chosen: **on
// Firefox, analytics is opt-in and will mostly be off.**

/**
 * The Mozilla data-collection category product analytics falls under.
 *
 * Also the one category Mozilla forbids in `required`, which is the whole reason this module
 * exists. It is a literal rather than a lookup into the manifest because it is a fact about
 * what OUR analytics is, not about what any particular build declares.
 */
export const ANALYTICS_DATA_COLLECTION = 'technicalAndInteraction'

/** The two shapes this module reads out of the runtime, stated rather than inferred. */
interface DataCollectingManifest {
  browser_specific_settings?: {
    gecko?: {
      data_collection_permissions?: { required?: string[]; optional?: string[] }
    }
  }
}

interface PermissionsWithDataCollection {
  permissions?: string[]
  origins?: string[]
  /** Firefox 140+. Absent on every runtime that does not understand data collection. */
  data_collection?: string[]
}

/**
 * Whether the extension may send analytics from this runtime, right now.
 *
 * Never throws and never rejects: it is called from the drain, which is written never to
 * throw, on a path where any failure must cost at most a lost analytics window.
 */
export async function isAnalyticsCollectionAllowed(): Promise<boolean> {
  // Not a data-collection-declaring build (Chrome). Nothing to consent to, so nothing is
  // gated, and this is the branch that keeps Chrome collecting exactly as it did before
  // this module existed. It is FIRST, and it returns `true` rather than falling through to
  // a permission query, precisely so that no failure below can reach a Chrome build.
  if (!declaresDataCollection()) return true

  return await hasGrantedAnalyticsCollection()
}

/**
 * Does the manifest this runtime loaded declare any data-collection permissions?
 *
 * Read from `runtime.getManifest()` rather than from a build-time constant, for the same
 * reason `resolveActionSurface()` is a runtime read (DD-33, decision 6): a build-time answer
 * cannot be exercised by a test through the real path, and it makes "which browser is this"
 * a compiled-in fact rather than a question about the running artifact.
 *
 * A failure to read the manifest answers `false` — "this build declares nothing" — which is
 * the pre-existing behaviour and cannot silence a Chrome that has nothing to declare. On a
 * Firefox build, `getManifest()` failing would mean the extension APIs are broken outright,
 * at which point the drain's `fetch` is not going to run either.
 */
function declaresDataCollection(): boolean {
  try {
    if (typeof browser === 'undefined') return false
    const manifest = browser.runtime.getManifest() as unknown as DataCollectingManifest
    const declared = manifest?.browser_specific_settings?.gecko?.data_collection_permissions
    return declared !== undefined && declared !== null
  } catch {
    return false
  }
}

/**
 * Has the user granted the analytics category?
 *
 * `permissions.getAll()`, not `permissions.contains({ data_collection: [...] })` — and the
 * difference is the whole point, so it is written down rather than left as a preference.
 * `contains` answers a boolean, and a runtime that does not understand the `data_collection`
 * key answers that boolean by some route we do not control: it may throw, or it may ignore
 * the unknown property and answer `true` for the empty permission set it did understand.
 * The second reading would send analytics on Firefox 128–139 with no consent mechanism in
 * the browser at all — which is the breach this module exists to prevent, arriving through
 * the check meant to prevent it.
 *
 * `getAll()` cannot do that. It REPORTS what is granted, so a runtime that does not
 * understand data collection returns a result with no `data_collection` array, and "the
 * runtime did not tell us this is granted" is indistinguishable from "not granted" — which
 * is the answer decision 7 asks for. The capability and the grant are read by the same call.
 */
async function hasGrantedAnalyticsCollection(): Promise<boolean> {
  try {
    if (typeof browser === 'undefined') return false
    const permissions = browser.permissions as
      | { getAll?: () => Promise<PermissionsWithDataCollection> }
      | undefined
    if (typeof permissions?.getAll !== 'function') return false

    const granted = await permissions.getAll()
    return Array.isArray(granted?.data_collection)
      ? granted.data_collection.includes(ANALYTICS_DATA_COLLECTION)
      : false
  } catch {
    // The runtime rejected the question. Under decision 7 that counts as not granted —
    // here, and only here, because we already know this build declares data collection.
    return false
  }
}
