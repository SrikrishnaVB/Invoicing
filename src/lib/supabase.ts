import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { supabaseConfig } from '../config/env';

let clientInstance: SupabaseClient | null = null;

/**
 * Returns a lazy-initialized Supabase client when public environment variables
 * are configured, or `null` during local preview without a connected project.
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
