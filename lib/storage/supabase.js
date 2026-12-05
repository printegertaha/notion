import { createClient } from "@supabase/supabase-js";

export function isSupabaseStorageConfigured() {
  return Boolean(
    process.env.SUPABASE_URL &&
      process.env.SUPABASE_SERVICE_ROLE_KEY &&
      process.env.SUPABASE_STORAGE_BUCKET,
  );
}

/**
 * Server-only Supabase admin client using SERVICE_ROLE_KEY.
 * NEVER import in Client Components or expose under NEXT_PUBLIC_.
 */
export function getSupabaseAdmin() {
  if (!isSupabaseStorageConfigured()) {
    return null;
  }
  return createClient(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY,
    {
      auth: { persistSession: false, autoRefreshToken: false },
    },
  );
}

export function getStorageBucket() {
  return process.env.SUPABASE_STORAGE_BUCKET || "nosha-private";
}
