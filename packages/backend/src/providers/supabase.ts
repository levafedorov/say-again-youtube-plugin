// Service-role Supabase client factory (DD §5.2). A single instance is built in
// index.ts from the validated env and injected into the cache provider. The
// service-role key bypasses RLS — it lives only on the backend (DD-05, §8).
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

export function createSupabaseClient(
  url: string,
  serviceRoleKey: string,
): SupabaseClient {
  return createClient(url, serviceRoleKey, {
    // A stateless backend has no user session to persist or refresh.
    // ⚠️ SECURITY/RESOURCE INVARIANT — do NOT flip these to true:
    //   `identity-provider.ts` creates a FRESH client per auth operation and
    //   discards it on return (isolates each sign-in/recovery — no session leak,
    //   no cross-request race). That discard is only safe because these flags are
    //   false: `autoRefreshToken:true` would start a setInterval refresh timer
    //   that keeps every ephemeral client alive forever (timer + memory leak),
    //   and `persistSession:true` would let concurrent auth ops clobber a shared
    //   stored session. Realtime is likewise never subscribed, so no socket is
    //   opened. If you ever need token refresh, do it explicitly per request —
    //   never via a background timer on these clients.
    //
    // `detectSessionInUrl: false` is the third flag Supabase's server-side guidance
    // names, and it is here to be READ rather than to change behaviour: supabase-js
    // already guards the URL scan behind a browser check, so in Node it never runs
    // either way. Stated explicitly, a reader does not have to go and re-derive that
    // a server with no `window.location` cannot pick a session out of a fragment.
    //
    // `flowType: 'implicit'` is NOT part of that guidance — it is our own documented
    // decision (DD-05 / T-41) and must stay.
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      flowType: 'implicit',
    },
  })
}
