import { getPrisma, isDatabaseConfigured } from "@/lib/db/prisma.js";

/**
 * Serverless-safe PostgreSQL atomic rate limiter using RateLimitBucket.
 * Never uses Redis or an in-memory Map.
 *
 * @param {{ key: string, maxRequests: number, windowSeconds: number }} opts
 * @returns {Promise<{ allowed: boolean, remaining: number, resetAt: Date }>}
 */
export async function checkRateLimit({ key, maxRequests, windowSeconds }) {
  if (!isDatabaseConfigured()) {
    return {
      allowed: true,
      remaining: maxRequests,
      resetAt: new Date(Date.now() + windowSeconds * 1000),
    };
  }

  const prisma = getPrisma();
  const windowMs = windowSeconds * 1000;
  const now = new Date();
  const cutoff = new Date(now.getTime() - windowMs);

  const rows = await prisma.$queryRaw`
    INSERT INTO "rate_limit_bucket" ("key", "count", "windowStart", "updatedAt")
    VALUES (${key}, 1, ${now}, ${now})
    ON CONFLICT ("key") DO UPDATE
    SET
      "count" = CASE
        WHEN "rate_limit_bucket"."windowStart" < ${cutoff} THEN 1
        ELSE "rate_limit_bucket"."count" + 1
      END,
      "windowStart" = CASE
        WHEN "rate_limit_bucket"."windowStart" < ${cutoff} THEN ${now}
        ELSE "rate_limit_bucket"."windowStart"
      END,
      "updatedAt" = ${now}
    RETURNING "count", "windowStart";
  `;

  const row = rows?.[0];
  const count = Number(row?.count ?? 1);
  const windowStart = row?.windowStart ? new Date(row.windowStart) : now;
  const resetAt = new Date(windowStart.getTime() + windowMs);

  return {
    allowed: count <= maxRequests,
    remaining: Math.max(0, maxRequests - count),
    resetAt,
  };
}

export function getClientIp(request) {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    return forwarded.split(",")[0].trim();
  }
  return request.headers.get("x-real-ip") || "unknown";
}
