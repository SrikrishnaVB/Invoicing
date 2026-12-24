/**
 * Public frontend environment configuration.
 *
 * Only non-secret values (such as the Supabase project URL and publishable key)
 * may be exposed via `VITE_*` environment variables. Never place `service_role`
 * keys or server secrets in frontend environment variables.
 */

export interface SupabaseEnvConfig {
  url: string;
  publishableKey: string;
  isConfigured: boolean;
}

const PLACEHOLDER_URL_FRAGMENTS = ['your-project-ref', 'example.supabase.co'];
const PLACEHOLDER_KEY_FRAGMENTS = ['your_placeholder_key', 'your-publishable-key'];

function isNonPlaceholder(value: string | undefined, placeholders: string[]): value is string {
  if (!value) return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  return !placeholders.some((fragment) => trimmed.includes(fragment));
}

function isValidHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

const rawUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const rawPublishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;

const hasValidUrl =
  isNonPlaceholder(rawUrl, PLACEHOLDER_URL_FRAGMENTS) && isValidHttpUrl(rawUrl.trim());
const hasValidKey = isNonPlaceholder(rawPublishableKey, PLACEHOLDER_KEY_FRAGMENTS);

export const supabaseConfig: SupabaseEnvConfig = {
  url: hasValidUrl ? rawUrl.trim() : '',
  publishableKey: hasValidKey ? rawPublishableKey.trim() : '',
  isConfigured: hasValidUrl && hasValidKey,
};
