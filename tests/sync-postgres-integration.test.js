import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import { execFileSync, spawnSync } from "node:child_process";
import pg from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../lib/generated/prisma/index.js";
import {
  applySyncOp,
  processSyncBatch,
} from "../lib/sync/serverSyncOps.js";

function hasLocalPostgresBinaries() {
  const initdb = spawnSync("which", ["initdb"], { encoding: "utf8" });
  const pgctl = spawnSync("which", ["pg_ctl"], { encoding: "utf8" });
  return initdb.status === 0 && pgctl.status === 0;
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

function docWith(blocks) {
  return {
    type: "doc",
    content: blocks.map(([id, text]) => ({
      type: "paragraph",
      attrs: { id, direction: "rtl", alignment: "right" },
      content: text ? [{ type: "text", text }] : [],
    })),
  };
}

const PG_AVAILABLE = hasLocalPostgresBinaries();

test(
  "Phase 2 Real PostgreSQL Integration: Prisma transactions, jsonb merge, CAS concurrency, P2002 races & batch isolation",
  { skip: !PG_AVAILABLE ? "Local PostgreSQL binaries not installed" : false },
  async (t) => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "nosha-pg-phase2-"));
    const dataDir = path.join(tmpDir, "pgdata");
    const logFile = path.join(tmpDir, "pg.log");
    const port = await getFreePort();
    const dbUrl = `postgresql://postgres@127.0.0.1:${port}/postgres`;

    let pool = null;
    let prisma = null;
    let started = false;

    t.after(async () => {
      if (prisma) {
        await prisma.$disconnect().catch(() => {});
      }
      if (pool) {
        await pool.end().catch(() => {});
      }
      if (started) {
        spawnSync("pg_ctl", ["-D", dataDir, "-m", "immediate", "stop"], {
          stdio: "ignore",
        });
      }
      fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    // 1. Initialize & start completely isolated ephemeral PostgreSQL instance
    execFileSync(
      "initdb",
      ["-D", dataDir, "-U", "postgres", "--auth=trust", "--encoding=UTF8", "--no-locale"],
      { stdio: "pipe" },
    );

    execFileSync(
      "pg_ctl",
      [
        "-D",
        dataDir,
        "-l",
        logFile,
        "-o",
        `-p ${port} -k ${tmpDir} -c listen_addresses=127.0.0.1`,
        "start",
      ],
      { stdio: "pipe" },
    );
    started = true;

    // 2. Apply real Prisma migrations strictly to this isolated temp PostgreSQL DB
    execFileSync("npx", ["prisma", "migrate", "deploy"], {
      stdio: "pipe",
      env: {
        ...process.env,
        DATABASE_URL: dbUrl,
        DIRECT_URL: dbUrl,
      },
    });

    pool = new pg.Pool({ connectionString: dbUrl, max: 10 });
    const adapter = new PrismaPg(pool);
    prisma = new PrismaClient({ adapter });

    // Seed a test user in PostgreSQL
    const userId = "pg-test-user-1";
    await prisma.user.create({
      data: {
        id: userId,
        name: "Phase 2 Tester",
        email: "phase2-tester@example.com",
        emailVerified: true,
      },
    });

    // -----------------------------------------------------------------------
    // Subtest A: Real PostgreSQL concurrent duplicate opId (P2002 race)
    // -----------------------------------------------------------------------
    await t.test("PG [A]: Concurrent identical opId hits real P2002 safely without incrementing twice or failing", async () => {
      const pageId = "pg-page-idem";
      const seed = await applySyncOp(prisma, userId, {
        opId: "pg-seed-idem",
        entityType: "page_document",
        entityId: pageId,
        opType: "upsert_document",
        baseVersion: 1,
        payload: { id: pageId, pageId, contentJson: docWith([["b1", "Initial"]]) },
      });
      assert.equal(seed.status, "acked");
      assert.equal(seed.serverVersion, 1);

      const sameOp = {
        opId: "pg-dup-op-concurrent",
        entityType: "page_document",
        entityId: pageId,
        opType: "upsert_document",
        baseVersion: 1,
        payload: { id: pageId, pageId, contentJson: docWith([["b1", "Updated once"]]) },
      };

      // Fire 3 concurrent requests with the EXACT SAME opId against real PostgreSQL!
      const [r1, r2, r3] = await Promise.all([
        applySyncOp(prisma, userId, sameOp),
        applySyncOp(prisma, userId, sameOp),
        applySyncOp(prisma, userId, sameOp),
      ]);

      for (const r of [r1, r2, r3]) {
        assert.ok(
          r.status === "acked" || r.status === "retryable_error",
          `Unexpected status: ${JSON.stringify(r)}`,
        );
      }
      // At least one acked at v2, and retrying any retryable one immediately deduplicates to v2
      const retryFinal = await applySyncOp(prisma, userId, sameOp);
      assert.equal(retryFinal.status, "acked");
      assert.equal(retryFinal.serverVersion, 2);

      const row = await prisma.pageDocument.findUnique({ where: { pageId } });
      assert.equal(row.serverVersion, 2, "Must increment ONCE in PostgreSQL, never twice");
      assert.equal(row.contentJson.content[0].content[0].text, "Updated once");
    });

    // -----------------------------------------------------------------------
    // Subtest B: Real PostgreSQL jsonb key reordering + clean 3-way merge
    // -----------------------------------------------------------------------
    await t.test("PG [B]: PostgreSQL jsonb key reordering does not cause false conflicts during 3-way merge", async () => {
      const pageId = "pg-page-jsonb-merge";
      const baseDoc = docWith([
        ["b1", "First block"],
        ["b2", "Second block"],
      ]);

      await applySyncOp(prisma, userId, {
        opId: "pg-jsonb-v1",
        entityType: "page_document",
        entityId: pageId,
        opType: "upsert_document",
        baseVersion: 1,
        payload: { id: pageId, pageId, contentJson: baseDoc },
      });

      // Device B edits b1 -> stored in PostgreSQL jsonb (v2)
      const devB = await applySyncOp(prisma, userId, {
        opId: "pg-jsonb-v2-devB",
        entityType: "page_document",
        entityId: pageId,
        opType: "upsert_document",
        baseVersion: 1,
        payload: {
          id: pageId,
          pageId,
          contentJson: docWith([
            ["b1", "First block edited by Device B"],
            ["b2", "Second block"],
          ]),
        },
      });
      assert.equal(devB.status, "acked");
      assert.equal(devB.serverVersion, 2);

      // Device A (stale v1) edits b2 -> real PG jsonb serverDoc has reordered keys vs JS baseDoc!
      const devA = await applySyncOp(prisma, userId, {
        opId: "pg-jsonb-v3-devA",
        entityType: "page_document",
        entityId: pageId,
        opType: "upsert_document",
        baseVersion: 1,
        baseDoc,
        payload: {
          id: pageId,
          pageId,
          contentJson: docWith([
            ["b1", "First block"],
            ["b2", "Second block edited by Device A"],
          ]),
        },
      });
      assert.equal(devA.status, "acked");
      assert.equal(devA.serverVersion, 3);
      assert.equal(devA.mergedDoc.content[0].content[0].text, "First block edited by Device B");
      assert.equal(devA.mergedDoc.content[1].content[0].text, "Second block edited by Device A");

      const row = await prisma.pageDocument.findUnique({ where: { pageId } });
      assert.equal(row.serverVersion, 3);
      assert.equal(row.contentJson.content[0].content[0].text, "First block edited by Device B");
      assert.equal(row.contentJson.content[1].content[0].text, "Second block edited by Device A");
    });

    // -----------------------------------------------------------------------
    // Subtest C: Real PostgreSQL concurrent conflicting writes (atomic CAS lock!)
    // -----------------------------------------------------------------------
    await t.test("PG [C]: Concurrent conflicting edits to same block trigger atomic CAS — zero lost updates", async () => {
      const pageId = "pg-page-cas";
      const baseDoc = docWith([["b1", "Original"]]);

      await applySyncOp(prisma, userId, {
        opId: "pg-cas-seed",
        entityType: "page_document",
        entityId: pageId,
        opType: "upsert_document",
        baseVersion: 1,
        payload: { id: pageId, pageId, contentJson: baseDoc },
      });

      const [resA, resB] = await Promise.all([
        applySyncOp(prisma, userId, {
          opId: "pg-cas-devA",
          entityType: "page_document",
          entityId: pageId,
          opType: "upsert_document",
          baseVersion: 1,
          baseDoc,
          payload: { id: pageId, pageId, contentJson: docWith([["b1", "Edit from A"]]) },
        }),
        applySyncOp(prisma, userId, {
          opId: "pg-cas-devB",
          entityType: "page_document",
          entityId: pageId,
          opType: "upsert_document",
          baseVersion: 1,
          baseDoc,
          payload: { id: pageId, pageId, contentJson: docWith([["b1", "Edit from B"]]) },
        }),
      ]);

      const statuses = [resA.status, resB.status].sort();
      assert.deepEqual(
        statuses,
        ["acked", "conflict"],
        `Exactly one must win CAS and the other must detect conflict; got: ${JSON.stringify([resA, resB])}`,
      );

      const row = await prisma.pageDocument.findUnique({ where: { pageId } });
      assert.equal(row.serverVersion, 2);
    });

    // -----------------------------------------------------------------------
    // Subtest D: Real PostgreSQL version validation for Page & PopupDocument (no forceOverwrite!)
    // -----------------------------------------------------------------------
    await t.test("PG [D]: Page & PopupDocument validate baseVersion atomically and block forceOverwrite bypass", async () => {
      const pageId = "pg-page-meta";
      const popupId = "pg-popup-1";

      await applySyncOp(prisma, userId, {
        opId: "pg-meta-v1",
        entityType: "page",
        entityId: pageId,
        opType: "upsert_page",
        baseVersion: 1,
        payload: { title: "Initial Title", icon: { type: "emoji", value: "📝" } },
      });

      // Device B updates title -> v2
      const pB = await applySyncOp(prisma, userId, {
        opId: "pg-meta-v2-B",
        entityType: "page",
        entityId: pageId,
        opType: "upsert_page",
        baseVersion: 1,
        payload: { title: "Title by B", icon: { type: "emoji", value: "📝" } },
      });
      assert.equal(pB.serverVersion, 2);

      // Device A edits conflicting title from stale v1 -> MUST conflict!
      const pAConflict = await applySyncOp(prisma, userId, {
        opId: "pg-meta-v2-A-conflict",
        entityType: "page",
        entityId: pageId,
        opType: "upsert_page",
        baseVersion: 1,
        baseMeta: { title: "Initial Title", icon: { type: "emoji", value: "📝" } },
        payload: { title: "Title by A", icon: { type: "emoji", value: "📝" }, forceOverwrite: true },
      });
      assert.equal(pAConflict.status, "conflict");
      assert.deepEqual(pAConflict.conflictingFields, ["title"]);
      assert.equal((await prisma.page.findUnique({ where: { id: pageId } })).title, "Title by B");

      // PopupDocument version validation in real PostgreSQL
      await applySyncOp(prisma, userId, {
        opId: "pg-pop-v1",
        entityType: "popup_document",
        entityId: popupId,
        opType: "upsert_popup",
        baseVersion: 1,
        payload: {
          id: popupId,
          sourceDocumentId: pageId,
          sourceBlockId: "b1",
          title: "Pop 1",
          contentJson: docWith([["pb1", "Body 1"]]),
        },
      });
      await applySyncOp(prisma, userId, {
        opId: "pg-pop-v2-B",
        entityType: "popup_document",
        entityId: popupId,
        opType: "upsert_popup",
        baseVersion: 1,
        payload: {
          id: popupId,
          title: "Pop B",
          contentJson: docWith([["pb1", "Body 1"]]),
        },
      });
      const popConflict = await applySyncOp(prisma, userId, {
        opId: "pg-pop-v2-A-conflict",
        entityType: "popup_document",
        entityId: popupId,
        opType: "upsert_popup",
        baseVersion: 1,
        baseDoc: docWith([["pb1", "Body 1"]]),
        baseMeta: { title: "Pop 1" },
        payload: {
          id: popupId,
          title: "Pop A",
          contentJson: docWith([["pb1", "Body 1"]]),
        },
      });
      assert.equal(popConflict.status, "conflict");
      assert.deepEqual(popConflict.conflictingFields, ["title"]);
      assert.equal((await prisma.popupDocument.findUnique({ where: { id: popupId } })).title, "Pop B");
    });

    // -----------------------------------------------------------------------
    // Subtest E: Real PostgreSQL multi-op batch with partial conflict/failure isolation
    // -----------------------------------------------------------------------
    await t.test("PG [E]: processSyncBatch isolates failing/conflicting entity while committing unrelated ops in PostgreSQL", async () => {
      const results = await processSyncBatch(prisma, userId, [
        {
          opId: "pg-batch-1",
          entityType: "page_document",
          entityId: "pg-batch-ok-1",
          opType: "upsert_document",
          baseVersion: 1,
          payload: { id: "pg-batch-ok-1", pageId: "pg-batch-ok-1", contentJson: docWith([["x1", "Saved 1"]]) },
        },
        {
          // Stale op against pg-page-meta (which is already at v2) -> conflict!
          opId: "pg-batch-2-conflict",
          entityType: "page",
          entityId: "pg-page-meta",
          opType: "upsert_page",
          baseVersion: 1,
          payload: { title: "Stale Batch Title" },
        },
        {
          // Follow-up op for the SAME conflicted entity -> MUST be deferred!
          opId: "pg-batch-3-deferred",
          entityType: "page",
          entityId: "pg-page-meta",
          opType: "upsert_page",
          baseVersion: 2,
          payload: { title: "Should Be Deferred" },
        },
        {
          opId: "pg-batch-4",
          entityType: "page_document",
          entityId: "pg-batch-ok-2",
          opType: "upsert_document",
          baseVersion: 1,
          payload: { id: "pg-batch-ok-2", pageId: "pg-batch-ok-2", contentJson: docWith([["x2", "Saved 2"]]) },
        },
      ]);

      assert.equal(results[0].status, "acked");
      assert.equal(results[1].status, "conflict");
      assert.equal(results[2].status, "deferred");
      assert.equal(results[3].status, "acked");

      assert.ok(await prisma.pageDocument.findUnique({ where: { pageId: "pg-batch-ok-1" } }));
      assert.ok(await prisma.pageDocument.findUnique({ where: { pageId: "pg-batch-ok-2" } }));
      assert.equal((await prisma.page.findUnique({ where: { id: "pg-page-meta" } })).title, "Title by B");
    });
  },
);
