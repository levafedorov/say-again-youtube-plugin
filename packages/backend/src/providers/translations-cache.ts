// TranslationsCache boundary (DD §5.2, §6) — the `translations` table read/write,
// keyed by (target_lang, sha256(text)). The service layer treats this as a
// best-effort optimization (considerations T-30): this impl simply throws on a
// Supabase error and lets the service decide to fall through / log.
import type { SupabaseClient } from '@supabase/supabase-js'

export interface TranslationsCache {
  /** Returns the cached translation, or null on a miss. */
  get(targetLang: string, textHash: string): Promise<string | null>
  /** Stores a fresh translation. Idempotent upsert on the composite PK. */
  put(
    targetLang: string,
    textHash: string,
    sourceText: string,
    translation: string,
  ): Promise<void>
}

const TABLE = 'translations'

export function createSupabaseTranslationsCache(
  client: SupabaseClient,
): TranslationsCache {
  return {
    async get(targetLang, textHash) {
      const { data, error } = await client
        .from(TABLE)
        .select('translation')
        .eq('target_lang', targetLang)
        .eq('text_hash', textHash)
        .maybeSingle()
      if (error) throw error
      return data?.translation ?? null
    },

    async put(targetLang, textHash, sourceText, translation) {
      // Upsert (not insert): translations are immutable per (text, lang), but an
      // upsert keeps a concurrent double-miss idempotent on the composite PK.
      const { error } = await client.from(TABLE).upsert(
        {
          target_lang: targetLang,
          text_hash: textHash,
          source_text: sourceText,
          translation,
        },
        { onConflict: 'target_lang,text_hash' },
      )
      if (error) throw error
    },
  }
}
