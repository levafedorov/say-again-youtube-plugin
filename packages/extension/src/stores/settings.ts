import { defineStore } from 'pinia'
import { ref } from 'vue'
import * as repo from '../lib/storage/settings-repository'
import { getProfileView, patchProfile } from '../lib/messaging/profile-client'

// User preferences (Story 1.6 + 2.2 + 3.7): hover-to-pause + native_language.
//
// Two sources, branched on sign-in state (AC12):
//   - ANONYMOUS: local-only via the repository (local:settings), always editable
//     offline — exactly as Epic 1/2 (no regression).
//   - REGISTERED: the cloud is the source of truth. hydrate() reads GET /profile
//     (via profile/get); an edit is applied locally then up-synced with
//     PATCH /profile (via profile/patch). While offline the worker reports
//     editable=false and the controls go read-only (AC2/AC3/AC4).
//
// A registered user's edits are NEVER written to local:settings (DD §4.4/§4.5 —
// cloud is the source of truth; local:settings keeps the anonymous/last-local
// values for the next first-sign-in merge and the signed-out fallback).
//
// The effective in-memory nativeLanguage/hoverToPause are ALWAYS populated
// (AC12) so translation requests (§4.6) and hover-to-pause (§4.1) keep working
// whether or not a session exists.
export const useSettingsStore = defineStore('settings', () => {
  const hoverToPause = ref(false)
  const nativeLanguage = ref<string | null>(null)
  // Sign-in state + offline read-only flag, sourced from the profile view so the
  // Sidebar can disable the controls + show the offline notice (AC4). Anonymous
  // users are always editable.
  const signedIn = ref(false)
  const editable = ref(true)

  async function hydrate() {
    // Don't let a down-sync land on top of an in-flight optimistic edit: a fresh
    // GET would return the pre-edit cloud value and clobber the change before its
    // PATCH has persisted (UI would show old, cloud would end up new). pushToCloud
    // finishes and leaves the store consistent, so skipping this hydrate is safe.
    if (patching) return
    const view = await getProfileView()
    if (view.signedIn) {
      // Registered: cloud is the source of truth (AC1/AC2). Nulls are already
      // defaulted server-side / by toProfileView (hover_to_pause:false).
      signedIn.value = true
      editable.value = view.editable
      hoverToPause.value = view.hover_to_pause
      nativeLanguage.value = view.native_language
    } else {
      // Anonymous: local-only, always editable (no regression, AC12).
      signedIn.value = false
      editable.value = true
      const settings = await repo.getSettings()
      hoverToPause.value = settings.hover_to_pause
      nativeLanguage.value = settings.native_language
    }
  }

  // Persist the full record to local storage (anonymous only). Fire-and-forget —
  // non-secret local UI state (NFR6, T-26), so we never block the UI on it.
  function persistLocal() {
    repo
      .setSettings({
        hover_to_pause: hoverToPause.value,
        native_language: nativeLanguage.value,
      })
      .catch((err) => console.error('[SayAgain] failed to persist settings', err))
  }

  // Single-flight guard for the cloud up-sync: while a PATCH is in flight, further
  // edits are ignored. Without it, a network failure isn't instant, so rapid edits
  // before the first PATCH fails would each queue their own PATCH + their own
  // revert — the control visibly bounces back once per edit before going
  // read-only. With the guard there is at most one optimistic change + one revert.
  let patching = false

  // Up-sync the current effective settings to the cloud (registered, AC3). On ANY
  // failure the optimistic change is reverted so the store never shows a value the
  // cloud never accepted; a network/503 failure additionally goes read-only (AC4).
  async function pushToCloud(prevHover: boolean, prevLang: string | null) {
    patching = true
    try {
      const result = await patchProfile({
        native_language: nativeLanguage.value,
        hover_to_pause: hoverToPause.value,
      })
      if (!result.ok) {
        // The cloud never accepted the change — revert (any failure code, not just
        // offline) so we never leave a divergent unsaved value in memory.
        hoverToPause.value = prevHover
        nativeLanguage.value = prevLang
        // Offline (network/503) → controls go read-only until recovery (AC4). Other
        // codes revert but stay editable so the user can retry.
        if (result.code === 'network_error' || result.code === 'service_unavailable') {
          editable.value = false
        }
      }
    } catch (err) {
      // The worker was unreachable (MV3 service worker asleep/restarting →
      // sendMessage rejects). Treat it as a failed up-sync: revert + go read-only,
      // and swallow the rejection so it never escapes to the Sidebar's unhandled
      // @update:model-value handler.
      console.error('[SayAgain] profile up-sync failed', err)
      hoverToPause.value = prevHover
      nativeLanguage.value = prevLang
      editable.value = false
    } finally {
      patching = false
    }
  }

  async function setHoverToPause(value: boolean) {
    // Ignore edits while a cloud PATCH is still resolving (registered only) — the
    // control is about to go read-only if that PATCH fails; queuing more would
    // bounce the switch.
    if (signedIn.value && patching) return
    const prevHover = hoverToPause.value
    const prevLang = nativeLanguage.value
    hoverToPause.value = value // apply locally instantly
    if (signedIn.value) {
      await pushToCloud(prevHover, prevLang)
    } else {
      persistLocal()
    }
  }

  async function setNativeLanguage(code: string | null) {
    if (signedIn.value && patching) return
    const prevHover = hoverToPause.value
    const prevLang = nativeLanguage.value
    nativeLanguage.value = code // apply locally instantly
    if (signedIn.value) {
      await pushToCloud(prevHover, prevLang)
    } else {
      persistLocal()
    }
  }

  return {
    hoverToPause,
    nativeLanguage,
    signedIn,
    editable,
    hydrate,
    setHoverToPause,
    setNativeLanguage,
  }
})
