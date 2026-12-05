import pg from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import prismaPkg from "@/lib/generated/prisma/index.js";

const { PrismaClient } = prismaPkg;

const globalForPrisma = globalThis;

export class DatabaseNotConfiguredError extends Error {
  constructor() {
    super("DATABASE_URL is not configured.");
    this.name = "DatabaseNotConfiguredError";
    this.status = 503;
  }
}

export function isDatabaseConfigured() {
  return Boolean(process.env.DATABASE_URL && process.env.DATABASE_URL.trim().length > 0);
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isConnectPhaseError(err) {
  if (!err || err.severity) return false;
  if (["ETIMEDOUT", "EAI_AGAIN", "ECONNREFUSED"].includes(err.code)) {
    return true;
  }
  return /Connection terminated due to connection timeout|timeout exceeded when trying to connect/i.test(
    err.message || "",
  );
}

function isClosedConnectionError(err) {
  if (!err || err.severity) return false;
  if (["ECONNRESET", "EPIPE"].includes(err.code)) {
    return true;
  }
  return /Connection terminated unexpectedly|Server has closed the connection|Client has encountered a connection error/i.test(
    err.message || "",
  );
}

function isReadOnlyQuery(text) {
  const sql = typeof text === "string" ? text : text?.text || "";
  if (!/^\s*SELECT\b/i.test(sql)) return false;
  return !/\b(INSERT|UPDATE|DELETE|CREATE|DROP|ALTER|TRUNCATE|FOR\s+UPDATE)\b/i.test(sql);
}

/**
 * Pool subclass that remains `instanceof pg.Pool` for @prisma/adapter-pg while
 * retrying once on transient connect-phase timeouts and idle closed-socket SELECTs.
 */
export class ResilientPgPool extends pg.Pool {
  query(...args) {
    const [text, values, cb] = args;
    if (
      typeof text === "function" ||
      typeof values === "function" ||
      typeof cb === "function"
    ) {
      return super.query(...args);
    }

    return super.query(...args).catch(async (err) => {
      const canRetry =
        isConnectPhaseError(err) ||
        (isClosedConnectionError(err) && isReadOnlyQuery(text));
      if (!canRetry) {
        throw err;
      }
      await delay(150);
      return super.query(...args);
    });
  }

  connect(...args) {
    if (typeof args[0] === "function") {
      return super.connect(...args);
    }

    return super.connect(...args).catch(async (err) => {
      if (!isConnectPhaseError(err) && !isClosedConnectionError(err)) {
        throw err;
      }
      await delay(150);
      return super.connect(...args);
    });
  }
}

export function buildPgPoolConfig(connectionString) {
  const config = {
    connectionString,
    max: 5,
    idleTimeoutMillis: 10000,
    connectionTimeoutMillis: 20000,
    keepAlive: true,
    keepAliveInitialDelayMillis: 10000,
    maxLifetimeSeconds: 300,
    allowExitOnIdle: true,
  };

  try {
    const parsed = new URL(connectionString);
    const sslMode = parsed.searchParams.get("sslmode");
    const isSupabase =
      parsed.hostname.endsWith(".supabase.com") ||
      parsed.hostname.endsWith(".supabase.co");
    if (sslMode === "disable") {
      config.ssl = false;
    } else if (isSupabase || (sslMode && sslMode !== "allow" && sslMode !== "prefer")) {
      config.ssl = { rejectUnauthorized: false };
    }
  } catch {
    // Keep default pg SSL behavior if URL parsing fails
  }

  return config;
}

/**
 * Returns a lazy singleton PrismaClient backed by pg.Pool + @prisma/adapter-pg.
 * Safe to import during build when DATABASE_URL is absent.
 */
export function getPrisma() {
  if (!isDatabaseConfigured()) {
    throw new DatabaseNotConfiguredError();
  }

  const currentUrl = process.env.DATABASE_URL.trim();

  if (globalForPrisma.__noshaPgPool && globalForPrisma.__noshaPgPoolUrl !== currentUrl) {
    const stalePool = globalForPrisma.__noshaPgPool;
    globalForPrisma.__noshaPgPool = undefined;
    globalForPrisma.__noshaPgPoolUrl = undefined;
    globalForPrisma.__noshaPrisma = undefined;
    stalePool.end().catch(() => {});
  }

  if (!globalForPrisma.__noshaPgPool) {
    const pool = new ResilientPgPool(buildPgPoolConfig(currentUrl));
    pool.on("error", () => {});
    globalForPrisma.__noshaPgPool = pool;
    globalForPrisma.__noshaPgPoolUrl = currentUrl;
  }

  if (
    !globalForPrisma.__noshaPrisma ||
    globalForPrisma.__noshaPrismaCtor !== PrismaClient ||
    typeof globalForPrisma.__noshaPrisma.issueReport === "undefined"
  ) {
    const adapter = new PrismaPg(globalForPrisma.__noshaPgPool);
    globalForPrisma.__noshaPrisma = new PrismaClient({
      adapter,
      log: process.env.NODE_ENV === "development" ? ["error", "warn"] : ["error"],
    });
    globalForPrisma.__noshaPrismaCtor = PrismaClient;
  }

  return globalForPrisma.__noshaPrisma;
}
