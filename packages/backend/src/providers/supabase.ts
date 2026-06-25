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
    auth: { persistSession: false, autoRefreshToken: false, flowType: 'implicit' },
  })
}
