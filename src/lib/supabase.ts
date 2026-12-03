import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { supabaseConfig } from '../config/env';

let clientInstance: SupabaseClient | null = null;

/**
 * Returns a lazy-initialized Supabase client when public environment variables
 * are configured, or `null` during local preview without a connected project.
 *
 * Phase 1 intentionally does not connect to or query a live Supabase project.
 * Authentication, RLS-protected queries, and storage uploads will use this
 * helper in Phase 2+.
 */
export function getSupabaseClient(): SupabaseClient | null {
  if (!supabaseConfig.isConfigured) {
    return null;
  }

  if (!clientInstance) {
    clientInstance = createClient(supabaseConfig.url, supabaseConfig.publishableKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
      },
    });
  }

  return clientInstance;
}
