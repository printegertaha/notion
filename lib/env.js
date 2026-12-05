const REQUIRED_SERVER_VARS = [
  "DATABASE_URL",
  "DIRECT_URL",
  "BETTER_AUTH_SECRET",
  "BETTER_AUTH_URL",
  "NEXT_PUBLIC_APP_URL",
  "SUPABASE_URL",
  "SUPABASE_SERVICE_ROLE_KEY",
  "SUPABASE_STORAGE_BUCKET",
];

/**
 * Validates required server environment variables without exposing any secret values.
 */
export function validateServerEnv() {
  const missing = [];
  const warnings = [];

  for (const key of REQUIRED_SERVER_VARS) {
    const val = process.env[key];
    if (!val || !val.trim()) {
      missing.push(key);
    }
  }

  const secret = process.env.BETTER_AUTH_SECRET || "";
  if (secret && secret.length < 32) {
    warnings.push("BETTER_AUTH_SECRET should be at least 32 characters.");
  }

  const maxMb = Number(process.env.MAX_UPLOAD_FILE_SIZE_MB || 25);
  if (!Number.isFinite(maxMb) || maxMb <= 0 || maxMb > 50) {
    warnings.push("MAX_UPLOAD_FILE_SIZE_MB should be between 1 and 50.");
  }

  const bucket = process.env.SUPABASE_STORAGE_BUCKET || "";
  if (bucket && bucket !== "nosha-private") {
    warnings.push(`SUPABASE_STORAGE_BUCKET is set to "${bucket}" (expected "nosha-private").`);
  }

  return {
    ok: missing.length === 0,
    missing,
    warnings,
  };
}
