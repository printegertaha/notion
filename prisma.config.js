import fs from "node:fs";
import { defineConfig } from "prisma/config";

// Load .env for Prisma CLI runs without overriding already-exported environment variables
if (fs.existsSync(".env") && typeof process.loadEnvFile === "function") {
  try {
    process.loadEnvFile(".env");
  } catch {
    // Ignore if already loaded or unreadable
  }
}

export function resolveMigrationUrl(argv = process.argv) {
  const direct = process.env.DIRECT_URL?.trim();
  if (direct) {
    if (/:6543(\/|\?|$)/.test(direct) || /pgbouncer=true/i.test(direct)) {
      throw new Error(
        "DIRECT_URL must point to a direct/session connection (port 5432), not transaction pooler (port 6543).",
      );
    }
    return direct;
  }

  const runtimeUrl = process.env.DATABASE_URL?.trim();
  if (runtimeUrl) {
    if (/:6543(\/|\?|$)/.test(runtimeUrl) || /pgbouncer=true/i.test(runtimeUrl)) {
      throw new Error(
        "DIRECT_URL is required for Prisma migrations. Never run migrations on Supabase Transaction Pooler (port 6543).",
      );
    }
    return runtimeUrl;
  }

  // Only allow offline placeholder for schema-only commands that do not connect to a database
  const joined = argv.join(" ");
  const isOfflineSchemaCmd =
    /\bgenerate\b/.test(joined) || /\bmigrate\s+diff\b.*--from-empty/.test(joined);
  if (isOfflineSchemaCmd) {
    return "postgresql://postgres:postgres@localhost:5432/postgres";
  }

  throw new Error(
    "DIRECT_URL (or non-pooler DATABASE_URL) is missing from environment / .env.",
  );
}

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  datasource: {
    url: resolveMigrationUrl(),
  },
});
