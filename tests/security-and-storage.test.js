import test from "node:test";
import assert from "node:assert/strict";
import {
  ALLOWED_BUCKET_IMAGE_MIMES,
  buildUserAssetPath,
  detectImageMimeFromBytes,
  isPathOwnedByUser,
  isValidUuid,
} from "../lib/storage/validation.js";
import { ALLOWED_IMAGE_MIMES, sanitizeFilename } from "../lib/storage/config.js";
import pg from "pg";
import { applySyncOp } from "../lib/sync/serverSyncOps.js";
import { validateServerEnv } from "../lib/env.js";
import { buildPgPoolConfig, getPrisma, ResilientPgPool } from "../lib/db/prisma.js";
import { getAuth } from "../lib/auth/auth.js";

test("Storage validation rejects SVG and inspects real image magic bytes", () => {
  assert.equal(ALLOWED_BUCKET_IMAGE_MIMES.has("image/svg+xml"), false);
  assert.equal(ALLOWED_IMAGE_MIMES.has("image/svg+xml"), false);

  // PNG signature
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
  assert.equal(detectImageMimeFromBytes(png), "image/png");

  // JPEG signature
  const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
  assert.equal(detectImageMimeFromBytes(jpg), "image/jpeg");

  // GIF89a signature
  const gif = Buffer.from("GIF89a\x01\x00\x01\x00\x80\x00\x00");
  assert.equal(detectImageMimeFromBytes(gif), "image/gif");

  // WEBP signature
  const webp = Buffer.from("RIFF\x24\x00\x00\x00WEBP");
  assert.equal(detectImageMimeFromBytes(webp), "image/webp");

  // AVIF signature
  const avif = new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66]);
  assert.equal(detectImageMimeFromBytes(avif), "image/avif");

  // Spoofed SVG / XML / HTML / PDF must be rejected (null)
  assert.equal(detectImageMimeFromBytes(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')), null);
  assert.equal(detectImageMimeFromBytes(Buffer.from('<?xml version="1.0"?><svg></svg>')), null);
  assert.equal(detectImageMimeFromBytes(Buffer.from("%PDF-1.7\n1 0 obj")), null);
});

test("User asset path ownership & UUID validation block traversal and cross-user paths", () => {
  const assetId = "11111111-2222-4333-8444-555555555555";
  assert.equal(isValidUuid(assetId), true);
  assert.equal(isValidUuid("../etc/passwd"), false);

  const path = buildUserAssetPath("user-a", assetId, "../../evil name.png");
  assert.ok(path.startsWith(`users/user-a/${assetId}/`));
  assert.equal(path.includes(".."), false);
  assert.equal(sanitizeFilename("../a/b.png").includes(".."), false);

  assert.equal(isPathOwnedByUser(path, "user-a", assetId), true);
  assert.equal(isPathOwnedByUser(path, "user-b", assetId), false);
  assert.equal(isPathOwnedByUser(`users/user-a/../user-b/${assetId}/x.png`, "user-a"), false);
});

test("serverSyncOps rejects cross-user IDOR attempts on move_blocks, page, property, view, and relations", async () => {
  const mockPrisma = {
    $transaction: async (fn) => {
      const tx = {
        syncOpLog: { findUnique: async () => null, create: async () => ({}) },
        page: {
          findUnique: async ({ where }) =>
            where.id === "page-owned-by-A" ? { id: "page-owned-by-A", ownerId: "user-A" } : null,
          findFirst: async ({ where }) =>
            where.id === "page-owned-by-A" && where.ownerId === "user-A"
              ? { id: "page-owned-by-A" }
              : null,
          findMany: async () => [],
        },
        database: {
          findFirst: async () => ({ id: "db-owned-by-B" }),
        },
        databaseProperty: {
          findUnique: async ({ where }) =>
            where.id === "prop-owned-by-A" ? { id: "prop-owned-by-A", ownerId: "user-A" } : null,
          findFirst: async () => null,
        },
        databaseView: {
          findUnique: async ({ where }) =>
            where.id === "view-owned-by-A" ? { id: "view-owned-by-A", ownerId: "user-A" } : null,
        },
      };
      return fn(tx);
    },
  };

  const r1 = await applySyncOp(mockPrisma, "user-B", {
    opId: "op-idor-1",
    entityType: "page",
    entityId: "page-owned-by-A",
    opType: "upsert_page",
    payload: { title: "Hacked" },
  });
  assert.equal(r1.status, "rejected");
  assert.equal(r1.error, "FORBIDDEN");

  const r2 = await applySyncOp(mockPrisma, "user-B", {
    opId: "op-idor-2",
    entityType: "move_blocks",
    entityId: "page-owned-by-A",
    opType: "move_blocks",
    payload: {
      sourcePageId: "page-owned-by-A",
      targetPageId: "page-owned-by-A",
      sourceDocJson: { type: "doc", content: [] },
    },
  });
  assert.equal(r2.status, "rejected");
  assert.equal(r2.error, "FORBIDDEN");

  const r3 = await applySyncOp(mockPrisma, "user-B", {
    opId: "op-idor-3",
    entityType: "database_property",
    entityId: "prop-owned-by-A",
    opType: "upsert_property",
    payload: { databaseId: "db-owned-by-B", name: "Steal", type: "text" },
  });
  assert.equal(r3.status, "rejected");

  const r4 = await applySyncOp(mockPrisma, "user-B", {
    opId: "op-idor-4",
    entityType: "database_view",
    entityId: "view-owned-by-A",
    opType: "upsert_view",
    payload: { databaseId: "db-owned-by-B", name: "Steal", type: "table" },
  });
  assert.equal(r4.status, "rejected");

  const r5 = await applySyncOp(mockPrisma, "user-B", {
    opId: "op-idor-5",
    entityType: "database_relation",
    entityId: "rel-1",
    opType: "set_relations",
    payload: {
      relationPropertyId: "prop-owned-by-A",
      sourcePageId: "page-owned-by-A",
      targetPageIds: [],
    },
  });
  assert.equal(r5.status, "rejected");
});

test("validateServerEnv reports missing vars without throwing or exposing secrets", () => {
  const res = validateServerEnv();
  assert.equal(typeof res.ok, "boolean");
  assert.ok(Array.isArray(res.missing));
  assert.ok(Array.isArray(res.warnings));
});

test("getPrisma and getAuth invalidate singletons when DATABASE_URL changes", async () => {
  const prevDbUrl = process.env.DATABASE_URL;
  const prevAuthUrl = process.env.BETTER_AUTH_URL;
  const prevSecret = process.env.BETTER_AUTH_SECRET;
  const prevPool = globalThis.__noshaPgPool;
  const prevPoolUrl = globalThis.__noshaPgPoolUrl;
  const prevPrisma = globalThis.__noshaPrisma;
  const prevAuth = globalThis.__noshaAuth;
  const prevAuthPrisma = globalThis.__noshaAuthPrisma;
  const prevAuthBaseUrl = globalThis.__noshaAuthBaseUrl;

  const createdPools = [];
  try {
    globalThis.__noshaPgPool = undefined;
    globalThis.__noshaPgPoolUrl = undefined;
    globalThis.__noshaPrisma = undefined;
    globalThis.__noshaAuth = undefined;
    globalThis.__noshaAuthPrisma = undefined;
    globalThis.__noshaAuthBaseUrl = undefined;

    process.env.BETTER_AUTH_URL = "http://localhost:3000";
    process.env.BETTER_AUTH_SECRET = "test-only-secret-value-at-least-32-chars-long";
    process.env.DATABASE_URL = "postgresql://user:pass@127.0.0.1:5432/nosha_test_a";

    const prisma1 = getPrisma();
    const pool1 = globalThis.__noshaPgPool;
    createdPools.push(pool1);
    const auth1 = getAuth();

    assert.equal(getPrisma(), prisma1);
    assert.equal(globalThis.__noshaPgPool, pool1);
    assert.equal(getAuth(), auth1);

    process.env.DATABASE_URL = "postgresql://user:pass@127.0.0.1:5432/nosha_test_b";
    const prisma2 = getPrisma();
    const pool2 = globalThis.__noshaPgPool;
    createdPools.push(pool2);
    const auth2 = getAuth();

    assert.notEqual(prisma2, prisma1);
    assert.notEqual(pool2, pool1);
    assert.notEqual(auth2, auth1);
    assert.equal(globalThis.__noshaAuthPrisma, prisma2);
  } finally {
    for (const p of createdPools) {
      if (p && p !== prevPool) {
        await p.end().catch(() => {});
      }
    }
    if (prevDbUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = prevDbUrl;

    if (prevAuthUrl === undefined) delete process.env.BETTER_AUTH_URL;
    else process.env.BETTER_AUTH_URL = prevAuthUrl;

    if (prevSecret === undefined) delete process.env.BETTER_AUTH_SECRET;
    else process.env.BETTER_AUTH_SECRET = prevSecret;

    globalThis.__noshaPgPool = prevPool;
    globalThis.__noshaPgPoolUrl = prevPoolUrl;
    globalThis.__noshaPrisma = prevPrisma;
    globalThis.__noshaAuth = prevAuth;
    globalThis.__noshaAuthPrisma = prevAuthPrisma;
    globalThis.__noshaAuthBaseUrl = prevAuthBaseUrl;
  }
});

test("buildPgPoolConfig sets keepalive, short idle timeout, longer connect timeout, and Supabase SSL", () => {
  const cfg = buildPgPoolConfig("postgresql://user:pass@aws-0-eu-central-1.pooler.supabase.com:6543/postgres?pgbouncer=true");
  assert.equal(cfg.keepAlive, true);
  assert.equal(typeof cfg.keepAliveInitialDelayMillis, "number");
  assert.ok(cfg.idleTimeoutMillis <= 15000);
  assert.ok(cfg.connectionTimeoutMillis >= 15000);
  assert.equal(cfg.allowExitOnIdle, true);
  assert.deepEqual(cfg.ssl, { rejectUnauthorized: false });
});

test("ResilientPgPool retries once on transient connect timeouts and read-only closed sockets only", async () => {
  const origQuery = pg.Pool.prototype.query;
  const pool = new ResilientPgPool({
    connectionString: "postgresql://user:pass@127.0.0.1:5432/nosha_resilience_test",
  });

  try {
    assert.equal(pool instanceof pg.Pool, true);

    // 1. SELECT fails once with closed-socket error, succeeds on retry
    let selectCalls = 0;
    pg.Pool.prototype.query = async () => {
      selectCalls += 1;
      if (selectCalls === 1) {
        const err = new Error("Server has closed the connection");
        err.code = "ECONNRESET";
        throw err;
      }
      return { rows: [{ ok: 1 }] };
    };
    const res1 = await pool.query({ text: 'SELECT "id" FROM "session" LIMIT 1', values: [] });
    assert.equal(selectCalls, 2);
    assert.deepEqual(res1.rows, [{ ok: 1 }]);

    // 2. Write query fails in connect phase (never sent to Postgres), retries once
    let connectTimeoutCalls = 0;
    pg.Pool.prototype.query = async () => {
      connectTimeoutCalls += 1;
      if (connectTimeoutCalls === 1) {
        throw new Error("Connection terminated due to connection timeout");
      }
      return { rowCount: 1 };
    };
    const res2 = await pool.query('INSERT INTO "rate_limit_bucket" ("key") VALUES ($1)', ["k1"]);
    assert.equal(connectTimeoutCalls, 2);
    assert.equal(res2.rowCount, 1);

    // 3. Write query fails mid-flight with ECONNRESET: must NOT retry
    let writeResetCalls = 0;
    pg.Pool.prototype.query = async () => {
      writeResetCalls += 1;
      const err = new Error("Connection terminated unexpectedly");
      err.code = "ECONNRESET";
      throw err;
    };
    await assert.rejects(
      () => pool.query('UPDATE "user" SET "name" = $1 WHERE "id" = $2', ["x", "1"]),
      /Connection terminated unexpectedly/,
    );
    assert.equal(writeResetCalls, 1);

    // 4. Genuine PostgreSQL SQL error: must NOT retry
    let pgErrCalls = 0;
    pg.Pool.prototype.query = async () => {
      pgErrCalls += 1;
      const err = new Error("duplicate key value violates unique constraint");
      err.code = "23505";
      err.severity = "ERROR";
      throw err;
    };
    await assert.rejects(
      () => pool.query("SELECT 1"),
      /duplicate key/,
    );
    assert.equal(pgErrCalls, 1);
  } finally {
    pg.Pool.prototype.query = origQuery;
    await pool.end().catch(() => {});
  }
});
