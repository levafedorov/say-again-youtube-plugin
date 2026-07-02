// Content-side profile message client (mirrors auth-client.ts), Story 3.7. Wraps
// browser.runtime.sendMessage so the Settings/Auth stores never touch the
// messaging API directly and stay unit-testable. The worker owns the tokens +
// the profile fetch (NFR13); these calls only pull the SANITIZED profile view or
// ask the worker to up-sync a settings change.
import type { ProfileMessage, ProfileView, ProfilePatchResponse } from './profile-message'

export async function getProfileView(): Promise<ProfileView> {
  const msg: ProfileMessage = { type: 'profile/get' }
  return (await browser.runtime.sendMessage(msg)) as ProfileView
}

export async function patchProfile(settings: {
  native_language?: string | null
  hover_to_pause?: boolean
}): Promise<ProfilePatchResponse> {
  const msg: ProfileMessage = { type: 'profile/patch', ...settings }
  return (await browser.runtime.sendMessage(msg)) as ProfilePatchResponse
}
