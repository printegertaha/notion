import test from "node:test";
import assert from "node:assert/strict";
import { __setLocalDbForTests } from "../lib/local/db.js";
import {
  saveLocalPageDocument,
  updateLocalPageMeta,
} from "../lib/local/actions.js";
import { pushUndoEntry, performUndo } from "../lib/local/undoManager.js";
import { NoshaSyncEngine } from "../lib/local/syncEngine.js";
import {
  applySyncOp,
  processSyncBatch,
} from "../lib/sync/serverSyncOps.js";
import {
  mergePageMetadata,
  mergePopupDocuments,
  mergeTiptapDocuments,
  stableStringify,
} from "../lib/sync/mergeDocuments.js";
import {
  hasInFlightLocalWrites,
  createKeyedSerialQueue,
} from "../lib/local/writeQueue.js";
import {
  captureBlockRelativeSelection,
  resolveRestoredSelectionRange,
} from "../lib/editor/stabilityHelpers.js";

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

/**
 * Accurate in-memory Dexie-compatible IndexedDB mock supporting:
 * get, put, add, update, delete, bulkPut, bulkDelete, where().equals().toArray()/sortBy()/count()/delete(),
 * plus optional artificial per-operation hooks for deterministic concurrency tests.
 */
function createMemoryIndexedDb(hooks = {}) {
  let seqCounter = 0;

  function createTable(name, keyField, { autoInc = false } = {}) {
    const map = new Map();

    const table = {
      _map: map,
      async get(key) {
        if (hooks.beforeGet) await hooks.beforeGet(name, key);
        const v = map.get(key);
        return v ? structuredClone(v) : undefined;
      },
      async put(rec) {
        if (hooks.beforePut) await hooks.beforePut(name, rec);
        const clone = structuredClone(rec);
        const key = clone[keyField];
        map.set(key, clone);
        return key;
      },
      async add(rec) {
        if (hooks.beforeAdd) await hooks.beforeAdd(name, rec);
        const clone = structuredClone(rec);
        if (autoInc && clone[keyField] == null) {
          clone[keyField] = ++seqCounter;
        }
        const key = clone[keyField];
        map.set(key, clone);
        return key;
      },
      async update(key, patch) {
        if (hooks.beforeUpdate) await hooks.beforeUpdate(name, key, patch);
        const cur = map.get(key);
        if (!cur) return 0;
        map.set(key, structuredClone({ ...cur, ...patch }));
        return 1;
      },
      async delete(key) {
        map.delete(key);
      },
      async bulkPut(items) {
        for (const item of items) await table.put(item);
      },
      async bulkDelete(keys) {
        for (const k of keys) map.delete(k);
      },
      where(field) {
        return {
          equals(val) {
            const match = () => {
              const out = [];
              for (const rec of map.values()) {
                if (Array.isArray(val) && field.startsWith("[")) {
                  const fields = field.slice(1, -1).split("+");
                  if (fields.every((f, idx) => rec[f] === val[idx])) {
                    out.push(structuredClone(rec));
                  }
                } else if (rec[field] === val) {
                  out.push(structuredClone(rec));
                }
              }
              return out;
            };
            return {
              async toArray() {
                return match();
              },
              async sortBy(sortField) {
                return match().sort((a, b) => (a[sortField] ?? 0) - (b[sortField] ?? 0));
              },
              async count() {
                return match().length;
              },
              async delete() {
                const items = match();
                for (const item of items) map.delete(item[keyField]);
                return items.length;
              },
            };
          },
        };
      },
    };
    return table;
  }

  return {
    pages: createTable("pages", "id"),
    pageDocuments: createTable("pageDocuments", "pageId"),
    popupDocuments: createTable("popupDocuments", "id"),
    databases: createTable("databases", "id"),
    databaseProperties: createTable("databaseProperties", "id"),
    databaseViews: createTable("databaseViews", "id"),
    databaseRelations: createTable("databaseRelations", "id"),
    assets: createTable("assets", "id"),
    pendingAssets: createTable("pendingAssets", "id"),
    pageLinks: createTable("pageLinks", "id"),
    pageVersions: createTable("pageVersions", "id"),
    outbox: createTable("outbox", "seq", { autoInc: true }),
    undoStacks: createTable("undoStacks", "id"),
    recentPages: createTable("recentPages", "id"),
    conflicts: createTable("conflicts", "id"),
    vaultSession: createTable("vaultSession", "id"),
    async transaction(_mode, ...args) {
      const fn = args[args.length - 1];
      return fn();
    },
  };
}

/**
 * In-memory Prisma-compatible server store supporting atomic `updateMany` CAS
 * and `syncOpLog` unique constraint `(ownerId, opId)` enforcement (P2002).
 */
function createMemoryPrismaServer() {
  const store = {
    pages: new Map(),
    pageDocuments: new Map(),
    popupDocuments: new Map(),
    pageLinks: new Map(),
    assetReferences: new Map(),
    assets: new Map(),
    databases: new Map(),
    syncOpLog: new Map(),
  };

  function makePrismaError(code, message) {
    const err = new Error(message);
    err.code = code;
    return err;
  }

  function buildTx() {
    return {
      syncOpLog: {
        async findUnique({ where }) {
          const key = `${where.ownerId_opId.ownerId}:${where.ownerId_opId.opId}`;
          const rec = store.syncOpLog.get(key);
          return rec ? structuredClone(rec) : null;
        },
        async create({ data }) {
          const key = `${data.ownerId}:${data.opId}`;
          if (store.syncOpLog.has(key)) {
            throw makePrismaError("P2002", "Unique constraint failed on ownerId_opId");
          }
          store.syncOpLog.set(key, structuredClone(data));
          return structuredClone(data);
        },
      },
      page: {
        async findUnique({ where }) {
          const rec = store.pages.get(where.id);
          return rec ? structuredClone(rec) : null;
        },
        async findFirst({ where }) {
          const rec = store.pages.get(where.id);
          if (!rec) return null;
          if (where.ownerId && rec.ownerId !== where.ownerId) return null;
          if (where.deletedAt === null && rec.deletedAt !== null) return null;
          return structuredClone(rec);
        },
        async findMany({ where }) {
          const out = [];
          for (const rec of store.pages.values()) {
            if (where?.ownerId && rec.ownerId !== where.ownerId) continue;
            if (where?.id?.in && !where.id.in.includes(rec.id)) continue;
            out.push(structuredClone(rec));
          }
          return out;
        },
        async create({ data }) {
          const rec = {
            title: "",
            titleDirection: "rtl",
            titleAlignment: "right",
            icon: null,
            cover: null,
            parentPageId: null,
            databaseId: null,
            sortKey: "000001",
            appearance: { font: "default", smallText: false, fullWidth: false },
            propertiesJson: {},
            isTemplate: false,
            deletedAt: null,
            trashGroupId: null,
            deletedParentId: null,
            serverVersion: 1,
            ...structuredClone(data),
          };
          store.pages.set(rec.id, rec);
          return structuredClone(rec);
        },
        async updateMany({ where, data }) {
          const rec = store.pages.get(where.id);
          if (!rec) return { count: 0 };
          if (where.ownerId && rec.ownerId !== where.ownerId) return { count: 0 };
          if (
            where.serverVersion !== undefined &&
            rec.serverVersion !== where.serverVersion
          ) {
            return { count: 0 };
          }
          const next = { ...rec, ...structuredClone(data) };
          if (data.serverVersion?.increment) {
            next.serverVersion = rec.serverVersion + data.serverVersion.increment;
          }
          store.pages.set(rec.id, next);
          return { count: 1 };
        },
      },
      pageDocument: {
        async findUnique({ where }) {
          const rec = store.pageDocuments.get(where.id || where.pageId);
          return rec ? structuredClone(rec) : null;
        },
        async findFirst({ where }) {
          const rec = store.pageDocuments.get(where.pageId || where.id);
          if (!rec) return null;
          if (where.ownerId && rec.ownerId !== where.ownerId) return null;
          return structuredClone(rec);
        },
        async create({ data }) {
          const rec = {
            schemaVersion: 1,
            serverVersion: 1,
            searchText: "",
            ...structuredClone(data),
          };
          store.pageDocuments.set(rec.pageId, rec);
          return structuredClone(rec);
        },
        async updateMany({ where, data }) {
          const rec = store.pageDocuments.get(where.id || where.pageId);
          if (!rec) return { count: 0 };
          if (where.ownerId && rec.ownerId !== where.ownerId) return { count: 0 };
          if (
            where.serverVersion !== undefined &&
            rec.serverVersion !== where.serverVersion
          ) {
            return { count: 0 };
          }
          const next = { ...rec, ...structuredClone(data) };
          if (data.serverVersion?.increment) {
            next.serverVersion = rec.serverVersion + data.serverVersion.increment;
          }
          store.pageDocuments.set(rec.pageId, next);
          return { count: 1 };
        },
      },
      popupDocument: {
        async findUnique({ where }) {
          const rec = store.popupDocuments.get(where.id);
          return rec ? structuredClone(rec) : null;
        },
        async findFirst({ where }) {
          const rec = store.popupDocuments.get(where.id);
          if (!rec) return null;
          if (where.ownerId && rec.ownerId !== where.ownerId) return null;
          return structuredClone(rec);
        },
        async create({ data }) {
          const rec = {
            title: "",
            schemaVersion: 1,
            serverVersion: 1,
            searchText: "",
            ...structuredClone(data),
          };
          store.popupDocuments.set(rec.id, rec);
          return structuredClone(rec);
        },
        async updateMany({ where, data }) {
          const rec = store.popupDocuments.get(where.id);
          if (!rec) return { count: 0 };
          if (where.ownerId && rec.ownerId !== where.ownerId) return { count: 0 };
          if (
            where.serverVersion !== undefined &&
            rec.serverVersion !== where.serverVersion
          ) {
            return { count: 0 };
          }
          const next = { ...rec, ...structuredClone(data) };
          if (data.serverVersion?.increment) {
            next.serverVersion = rec.serverVersion + data.serverVersion.increment;
          }
          store.popupDocuments.set(rec.id, next);
          return { count: 1 };
        },
      },
      pageLink: {
        async deleteMany({ where }) {
          for (const [k, v] of store.pageLinks.entries()) {
            if (v.ownerId === where.ownerId && v.sourcePageId === where.sourcePageId) {
              store.pageLinks.delete(k);
            }
          }
        },
        async createMany({ data }) {
          for (const item of data) store.pageLinks.set(item.id, structuredClone(item));
        },
      },
      assetReference: {
        async deleteMany({ where }) {
          for (const [k, v] of store.assetReferences.entries()) {
            if (
              v.ownerId === where.ownerId &&
              v.entityType === where.entityType &&
              v.entityId === where.entityId
            ) {
              store.assetReferences.delete(k);
            }
          }
        },
        async createMany({ data }) {
          for (const item of data) store.assetReferences.set(item.id, structuredClone(item));
        },
      },
      asset: {
        async findMany() {
          return [];
        },
      },
      database: {
        async findFirst() {
          return null;
        },
      },
    };
  }

  const prisma = {
    _store: store,
    syncOpLog: buildTx().syncOpLog,
    async $transaction(fn) {
      return fn(buildTx());
    },
  };
  return prisma;
}

function createSharedWebLocks() {
  const held = new Map();
  return {
    async request(name, optsOrCb, maybeCb) {
      const opts = typeof optsOrCb === "function" ? {} : optsOrCb || {};
      const cb = typeof optsOrCb === "function" ? optsOrCb : maybeCb;
      if (held.has(name)) {
        if (opts.ifAvailable) {
          return cb(null);
        }
        await held.get(name);
      }
      let release;
      const p = new Promise((r) => {
        release = r;
      });
      held.set(name, p);
      try {
        return await cb({ name });
      } finally {
        held.delete(name);
        release();
      }
    },
  };
}

function createSharedBroadcastHub() {
  const channels = new Set();
  return function createChannel(name) {
    const listeners = new Set();
    const ch = {
      name,
      addEventListener(type, fn) {
        if (type === "message") listeners.add(fn);
      },
      postMessage(data) {
        for (const peer of channels) {
          if (peer === ch || peer.name !== name) continue;
          for (const fn of peer._listeners) {
            fn({ data: structuredClone(data) });
          }
        }
      },
      close() {
        channels.delete(ch);
      },
      _listeners: listeners,
    };
    channels.add(ch);
    return ch;
  };
}

function createEventTargetMock() {
  const listeners = new Map();
  const dispatched = [];
  return {
    dispatched,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatchEvent(ev) {
      dispatched.push(ev);
      const set = listeners.get(ev.type);
      if (set) {
        for (const fn of [...set]) fn(ev);
      }
      return true;
    },
    trigger(type, ev = {}) {
      const event = {
        type,
        defaultPrevented: false,
        returnValue: undefined,
        preventDefault() {
          this.defaultPrevented = true;
        },
        ...ev,
      };
      this.dispatchEvent(event);
      return event;
    },
  };
}

function createServerFetch(prisma, userId, { onPost } = {}) {
  return async (url, init = {}) => {
    if (url === "/api/sync" && (!init.method || init.method === "GET")) {
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            pages: [...prisma._store.pages.values()].filter((p) => p.ownerId === userId),
            pageDocuments: [...prisma._store.pageDocuments.values()].filter(
              (d) => d.ownerId === userId,
            ),
            popupDocuments: [...prisma._store.popupDocuments.values()].filter(
              (p) => p.ownerId === userId,
            ),
            databases: [],
            databaseProperties: [],
            databaseViews: [],
            databaseRelations: [],
            pageLinks: [...prisma._store.pageLinks.values()].filter(
              (l) => l.ownerId === userId,
            ),
            assets: [],
          };
        },
      };
    }

    if (url === "/api/sync" && init.method === "POST") {
      const body = JSON.parse(init.body);
      if (onPost) {
        const custom = await onPost(body, init);
        if (custom) return custom;
      }
      const results = await processSyncBatch(prisma, userId, body.ops);
      return {
        ok: true,
        status: 200,
        async json() {
          return { ok: true, results };
        },
      };
    }

    if (url === "/api/sync?ping=1") {
      return { ok: true, status: 200, async json() { return { ok: true }; } };
    }

    return { ok: false, status: 404, async json() { return {}; } };
  };
}

// ---------------------------------------------------------------------------
// Scenario 1: Offline edit -> reconnect -> automatic sync without loss
// ---------------------------------------------------------------------------
test("Phase 2 [1]: Offline document edit persists in IndexedDB and syncs cleanly on reconnect", async () => {
  const db = createMemoryIndexedDb();
  const prisma = createMemoryPrismaServer();
  const userId = "u-offline";
  const pageId = "p-offline";
  const win = createEventTargetMock();
  const docTarget = createEventTargetMock();
  docTarget.visibilityState = "visible";

  let online = false;
  let postCount = 0;

  await db.pages.put({ id: pageId, userId, title: "Offline Note", serverVersion: 1 });
  await db.pageDocuments.put({
    id: pageId,
    pageId,
    userId,
    contentJson: docWith([["b1", "Initial"]]),
    serverVersion: 1,
    localRevision: 0,
  });

  const engine = new NoshaSyncEngine({
    getDb: () => db,
    getNavigator: () => ({ onLine: online }),
    getWindow: () => win,
    getDocument: () => docTarget,
    fetchImpl: createServerFetch(prisma, userId, {
      onPost: async () => {
        postCount += 1;
        return null;
      },
    }),
  });
  engine.start(userId);
  await new Promise((r) => setTimeout(r, 15));

  const editedDoc = docWith([["b1", "Edited while completely offline"]]);
  await db.pageDocuments.put({
    id: pageId,
    pageId,
    userId,
    contentJson: editedDoc,
    serverVersion: 1,
    localRevision: 1,
  });
  await engine.enqueueOp(userId, {
    entityType: "page_document",
    entityId: pageId,
    opType: "upsert_document",
    baseVersion: 1,
    baseDoc: docWith([["b1", "Initial"]]),
    localRevision: 1,
    payload: { id: pageId, pageId, contentJson: editedDoc },
  });

  // Flush while offline MUST NOT send HTTP request and MUST keep outbox intact
  await engine.flush();
  assert.equal(postCount, 0);
  const queuedOffline = await db.outbox.where("userId").equals(userId).toArray();
  assert.equal(queuedOffline.length, 1);
  assert.equal(queuedOffline[0].status, "pending");

  // Reconnect -> trigger `online` event -> syncs automatically
  online = true;
  win.trigger("online");
  await new Promise((r) => setTimeout(r, 25));

  assert.equal(postCount, 1);
  const remaining = await db.outbox.where("userId").equals(userId).toArray();
  assert.equal(remaining.length, 0);
  const serverDoc = prisma._store.pageDocuments.get(pageId);
  assert.equal(serverDoc.contentJson.content[0].content[0].text, "Edited while completely offline");

  engine.stop();
});

// ---------------------------------------------------------------------------
// Scenario 2: Same opId sent multiple times (sequential + P2002 race)
// ---------------------------------------------------------------------------
test("Phase 2 [2]: Repeated opId and concurrent P2002 race execute idempotently once", async () => {
  const prisma = createMemoryPrismaServer();
  const userId = "u-idem";
  const pageId = "p-idem";

  // Seed v1 on server
  await applySyncOp(prisma, userId, {
    opId: "seed-1",
    entityType: "page_document",
    entityId: pageId,
    opType: "upsert_document",
    baseVersion: 1,
    payload: { id: pageId, pageId, contentJson: docWith([["b1", "V1"]]) },
  });

  const op = {
    opId: "fixed-op-uuid-123",
    entityType: "page_document",
    entityId: pageId,
    opType: "upsert_document",
    baseVersion: 1,
    payload: { id: pageId, pageId, contentJson: docWith([["b1", "V2"]]) },
  };

  const first = await applySyncOp(prisma, userId, op);
  const second = await applySyncOp(prisma, userId, op);
  const third = await applySyncOp(prisma, userId, op);

  assert.equal(first.status, "acked");
  assert.equal(first.serverVersion, 2);
  assert.equal(second.serverVersion, 2);
  assert.equal(third.serverVersion, 2);
  assert.equal(prisma._store.pageDocuments.get(pageId).serverVersion, 2);

  // Explicit P2002 simulation during syncOpLog.create
  const p2002Prisma = {
    syncOpLog: {
      async findUnique() {
        return {
          resultJson: { opId: "race-op", status: "acked", serverVersion: 2 },
        };
      },
    },
    async $transaction() {
      const err = new Error("Unique constraint failed on ownerId_opId");
      err.code = "P2002";
      throw err;
    },
  };
  const raced = await applySyncOp(p2002Prisma, userId, {
    opId: "race-op",
    entityType: "page_document",
    entityId: pageId,
    opType: "upsert_document",
    baseVersion: 1,
    payload: { id: pageId, pageId, contentJson: docWith([["b1", "V2"]]) },
  });
  assert.equal(raced.status, "acked");
  assert.equal(raced.serverVersion, 2);
});

// ---------------------------------------------------------------------------
// Scenario 3: Stale ACK arriving after newer local edit (normal + mergedDoc)
// ---------------------------------------------------------------------------
test("Phase 2 [3]: Stale ACK never overwrites newer local edit and rebases mergedDoc safely", async () => {
  const db = createMemoryIndexedDb();
  const prisma = createMemoryPrismaServer();
  const userId = "u-ack-race";
  const pageId = "p-ack-race";
  const win = createEventTargetMock();

  const v1 = docWith([
    ["b1", "Paragraph 1"],
    ["b2", "Paragraph 2"],
  ]);
  const v2DeviceB = docWith([
    ["b1", "Paragraph 1 from Device B"],
    ["b2", "Paragraph 2"],
  ]);
  const editA1 = docWith([
    ["b1", "Paragraph 1"],
    ["b2", "Paragraph 2 from A1"],
  ]);
  const editA2 = docWith([
    ["b1", "Paragraph 1"],
    ["b2", "Paragraph 2 from A1 + A2 (typed while in-flight)"],
  ]);

  // Server already has v2 from Device B
  await applySyncOp(prisma, userId, {
    opId: "seed-v1",
    entityType: "page_document",
    entityId: pageId,
    opType: "upsert_document",
    baseVersion: 1,
    payload: { id: pageId, pageId, contentJson: v1 },
  });
  await applySyncOp(prisma, userId, {
    opId: "devB-v2",
    entityType: "page_document",
    entityId: pageId,
    opType: "upsert_document",
    baseVersion: 1,
    payload: { id: pageId, pageId, contentJson: v2DeviceB },
  });

  // Device A is still on v1 locally and writes editA1
  await db.pages.put({ id: pageId, userId, title: "Doc", serverVersion: 1 });
  await db.pageDocuments.put({
    id: pageId,
    pageId,
    userId,
    contentJson: editA1,
    serverVersion: 1,
    localRevision: 1,
  });

  let releaseInFlightFetch;
  let fetchCount = 0;

  const engine = new NoshaSyncEngine({
    getDb: () => db,
    getWindow: () => win,
    getNavigator: () => ({ onLine: true }),
    fetchImpl: createServerFetch(prisma, userId, {
      onPost: async (body) => {
        fetchCount += 1;
        if (fetchCount === 1) {
          // Pause first request so user types editA2 while op #1 is in-flight!
          await new Promise((r) => {
            releaseInFlightFetch = r;
          });
        }
        const results = await processSyncBatch(prisma, userId, body.ops);
        return {
          ok: true,
          status: 200,
          async json() {
            return { ok: true, results };
          },
        };
      },
    }),
  });
  engine.userId = userId;
  engine.startedUserId = userId;

  await engine.enqueueOp(userId, {
    entityType: "page_document",
    entityId: pageId,
    opType: "upsert_document",
    baseVersion: 1,
    baseDoc: v1,
    localRevision: 1,
    payload: { id: pageId, pageId, contentJson: editA1 },
  });

  // Start flush for editA1 (pauses mid-flight)
  const flush1Promise = engine.flush();
  await new Promise((r) => setTimeout(r, 15));

  // While op #1 is in-flight, user types editA2 locally!
  await db.pageDocuments.put({
    id: pageId,
    pageId,
    userId,
    contentJson: editA2,
    serverVersion: 1,
    localRevision: 2,
  });
  await engine.enqueueOp(userId, {
    entityType: "page_document",
    entityId: pageId,
    opType: "upsert_document",
    baseVersion: 1,
    baseDoc: editA1,
    localRevision: 2,
    payload: { id: pageId, pageId, contentJson: editA2 },
  });

  // Release op #1 response (server merged editA1 + Device B -> v3 mergedDoc!)
  releaseInFlightFetch();
  await flush1Promise;

  // Local doc MUST contain BOTH Device B's b1 edit AND Device A's newer in-flight editA2!
  const localAfterAck1 = await db.pageDocuments.get(pageId);
  assert.equal(localAfterAck1.serverVersion, 3);
  assert.equal(localAfterAck1.contentJson.content[0].content[0].text, "Paragraph 1 from Device B");
  assert.equal(
    localAfterAck1.contentJson.content[1].content[0].text,
    "Paragraph 2 from A1 + A2 (typed while in-flight)",
  );

  // Follow-up op #2 MUST be rebased to baseVersion 3 and contain the merged content!
  const outboxAfterAck1 = await db.outbox.where("userId").equals(userId).toArray();
  assert.equal(outboxAfterAck1.length, 1);
  assert.equal(outboxAfterAck1[0].baseVersion, 3);

  // Flush op #2 -> server now has BOTH edits at v4!
  await engine.flush();
  const serverFinal = prisma._store.pageDocuments.get(pageId);
  assert.equal(serverFinal.serverVersion, 4);
  assert.equal(serverFinal.contentJson.content[0].content[0].text, "Paragraph 1 from Device B");
  assert.equal(
    serverFinal.contentJson.content[1].content[0].text,
    "Paragraph 2 from A1 + A2 (typed while in-flight)",
  );

  // Verify `nosha:doc-merged` event was dispatched to update the live editor
  assert.ok(win.dispatched.some((e) => e.type === "nosha:doc-merged"));

  engine.stop();
});

// ---------------------------------------------------------------------------
// Scenario 4 & 5: Serial queue for same doc vs parallel writes for different docs
// ---------------------------------------------------------------------------
test("Phase 2 [4 & 5]: Same-document saves serialize FIFO while different documents save in parallel", async () => {
  const events = [];
  const db = createMemoryIndexedDb({
    async beforePut(table, rec) {
      if (table === "pageDocuments") {
        const text = rec.contentJson?.content?.[0]?.content?.[0]?.text || "";
        events.push(`start:${rec.pageId}:${text}`);
        // Deliberately make write #1 slower than write #2 to expose any race!
        if (text === "FirstSlow" || rec.pageId === "doc-slow") {
          await new Promise((r) => setTimeout(r, 60));
        } else {
          await new Promise((r) => setTimeout(r, 5));
        }
        events.push(`end:${rec.pageId}:${text}`);
      }
    },
  });

  __setLocalDbForTests(db);
  try {
    const userId = "u-queue";
    await db.pages.put({ id: "doc-same", userId, title: "Same", serverVersion: 1 });
    await db.pages.put({ id: "doc-slow", userId, title: "Slow", serverVersion: 1 });
    await db.pages.put({ id: "doc-fast", userId, title: "Fast", serverVersion: 1 });

    // [4] Two consecutive saves to the SAME document fired concurrently
    const p1 = saveLocalPageDocument(userId, "doc-same", docWith([["b1", "FirstSlow"]]), {
      recordUndo: true,
      beforeDoc: docWith([["b1", "Zero"]]),
    });
    const p2 = saveLocalPageDocument(userId, "doc-same", docWith([["b1", "SecondFast"]]), {
      recordUndo: true,
      beforeDoc: docWith([["b1", "FirstSlow"]]),
    });
    await Promise.all([p1, p2]);

    // FirstSlow MUST finish BEFORE SecondFast starts!
    const endFirstIdx = events.indexOf("end:doc-same:FirstSlow");
    const startSecondIdx = events.indexOf("start:doc-same:SecondFast");
    assert.ok(endFirstIdx !== -1 && startSecondIdx !== -1);
    assert.ok(endFirstIdx < startSecondIdx, `Expected FIFO order, got: ${events.join(", ")}`);

    // Final persisted doc and outbox MUST be SecondFast (never clobbered by FirstSlow!)
    const finalDoc = await db.pageDocuments.get("doc-same");
    assert.equal(finalDoc.contentJson.content[0].content[0].text, "SecondFast");
    assert.equal(finalDoc.localRevision, 2);

    const outboxOps = (await db.outbox.where("userId").equals(userId).toArray()).filter(
      (o) => o.entityId === "doc-same",
    );
    assert.equal(outboxOps.length, 1, "Un-dispatched same-doc saves should coalesce cleanly");
    assert.equal(outboxOps[0].payload.contentJson.content[0].content[0].text, "SecondFast");

    // [5] Two different documents saved concurrently MUST NOT block each other
    events.length = 0;
    const slowP = saveLocalPageDocument(userId, "doc-slow", docWith([["b1", "SlowDoc"]]), {
      recordUndo: false,
    });
    const fastP = saveLocalPageDocument(userId, "doc-fast", docWith([["b1", "FastDoc"]]), {
      recordUndo: false,
    });
    await Promise.all([slowP, fastP]);

    const endFastIdx = events.indexOf("end:doc-fast:FastDoc");
    const endSlowIdx = events.indexOf("end:doc-slow:SlowDoc");
    assert.ok(
      endFastIdx < endSlowIdx,
      `Expected doc-fast to finish before doc-slow (parallel), got: ${events.join(", ")}`,
    );

    // Undo manager serial queue verification
    await Promise.all([
      pushUndoEntry(userId, {
        kind: "page_document",
        entityId: "doc-same",
        groupKey: "g1",
        before: docWith([["b1", "A"]]),
        after: docWith([["b1", "B"]]),
        timestamp: 1000,
      }),
      pushUndoEntry(userId, {
        kind: "page_document",
        entityId: "doc-same",
        groupKey: "g2",
        before: docWith([["b1", "B"]]),
        after: docWith([["b1", "C"]]),
        timestamp: 3000,
      }),
    ]);
    const undone = await performUndo(userId);
    assert.equal(undone, true);
    const afterUndo = await db.pageDocuments.get("doc-same");
    assert.equal(afterUndo.contentJson.content[0].content[0].text, "B");
  } finally {
    __setLocalDbForTests(null);
  }
});

// ---------------------------------------------------------------------------
// Scenario 6: Multi-tab synchronization (Web Locks prevent duplicate flush + BroadcastChannel)
// ---------------------------------------------------------------------------
test("Phase 2 [6]: Two tabs sharing IndexedDB never double-send the same op and broadcast updates", async () => {
  const db = createMemoryIndexedDb();
  const prisma = createMemoryPrismaServer();
  const locks = createSharedWebLocks();
  const createChannel = createSharedBroadcastHub();
  const userId = "u-multitab";
  const pageId = "p-multitab";

  const win1 = createEventTargetMock();
  const win2 = createEventTargetMock();

  await db.pages.put({ id: pageId, userId, title: "Shared", serverVersion: 1 });
  await db.pageDocuments.put({
    id: pageId,
    pageId,
    userId,
    contentJson: docWith([["b1", "Start"]]),
    serverVersion: 1,
    localRevision: 0,
  });

  let httpPosts = 0;
  const fetchWithDelay = createServerFetch(prisma, userId, {
    onPost: async (body) => {
      httpPosts += 1;
      await new Promise((r) => setTimeout(r, 40));
      const results = await processSyncBatch(prisma, userId, body.ops);
      return { ok: true, status: 200, async json() { return { ok: true, results }; } };
    },
  });

  const tab1 = new NoshaSyncEngine({
    getDb: () => db,
    getLocks: () => locks,
    createChannel,
    getWindow: () => win1,
    getNavigator: () => ({ onLine: true }),
    fetchImpl: fetchWithDelay,
    tabId: "tab-1",
  });
  const tab2 = new NoshaSyncEngine({
    getDb: () => db,
    getLocks: () => locks,
    createChannel,
    getWindow: () => win2,
    getNavigator: () => ({ onLine: true }),
    fetchImpl: fetchWithDelay,
    tabId: "tab-2",
  });

  tab1.userId = userId;
  tab1.startedUserId = userId;
  tab2.userId = userId;
  tab2.startedUserId = userId;
  tab1.initBroadcastChannel();
  tab2.initBroadcastChannel();

  const updatedDoc = docWith([["b1", "Edited in Tab 1"]]);
  await db.pageDocuments.put({
    id: pageId,
    pageId,
    userId,
    contentJson: updatedDoc,
    serverVersion: 1,
    localRevision: 1,
  });
  await tab1.enqueueOp(userId, {
    entityType: "page_document",
    entityId: pageId,
    opType: "upsert_document",
    baseVersion: 1,
    baseDoc: docWith([["b1", "Start"]]),
    localRevision: 1,
    payload: { id: pageId, pageId, contentJson: updatedDoc },
  });
  tab1.broadcastLocalUpdate({
    userId,
    entityType: "page_document",
    entityId: pageId,
    localRevision: 1,
  });

  // Tab 2 receives live cross-tab update event
  await new Promise((r) => setTimeout(r, 15));
  const mergedEvInTab2 = win2.dispatched.find((e) => e.type === "nosha:doc-merged");
  assert.ok(mergedEvInTab2, "Tab 2 should receive cross-tab doc update");
  assert.equal(mergedEvInTab2.detail.doc.content[0].content[0].text, "Edited in Tab 1");

  // Both tabs trigger flush() at the exact same time -> Web Lock guarantees ONLY 1 HTTP POST!
  await Promise.all([tab1.flush(), tab2.flush()]);
  assert.equal(httpPosts, 1, "Exclusive Web Lock must prevent parallel duplicate flush");

  tab1.stop();
  tab2.stop();
});

// ---------------------------------------------------------------------------
// Scenario 7, 8, 9: Two devices (version validation, clean merge, real conflict & resolution)
// ---------------------------------------------------------------------------
test("Phase 2 [7 & 8]: Server enforces baseVersion on page, document & popup (no forceOverwrite bypass) and merges non-conflicting edits", async () => {
  const prisma = createMemoryPrismaServer();
  const userId = "u-2dev";
  const pageId = "p-2dev";
  const popupId = "pop-2dev";

  // Seed page + doc + popup at v1
  await applySyncOp(prisma, userId, {
    opId: "p-v1",
    entityType: "page",
    entityId: pageId,
    opType: "upsert_page",
    baseVersion: 1,
    payload: { title: "Title V1", icon: { type: "emoji", value: "📄" } },
  });
  await applySyncOp(prisma, userId, {
    opId: "d-v1",
    entityType: "page_document",
    entityId: pageId,
    opType: "upsert_document",
    baseVersion: 1,
    payload: { id: pageId, pageId, contentJson: docWith([["b1", "A"], ["b2", "B"]]) },
  });
  await applySyncOp(prisma, userId, {
    opId: "pop-v1",
    entityType: "popup_document",
    entityId: popupId,
    opType: "upsert_popup",
    baseVersion: 1,
    payload: {
      id: popupId,
      sourceDocumentId: pageId,
      sourceBlockId: "b1",
      title: "Pop V1",
      contentJson: docWith([["pb1", "Pop A"], ["pb2", "Pop B"]]),
    },
  });

  // Device B updates page title -> v2, doc b1 -> v2, popup title -> v2
  const bPage = await applySyncOp(prisma, userId, {
    opId: "b-p-v2",
    entityType: "page",
    entityId: pageId,
    opType: "upsert_page",
    baseVersion: 1,
    payload: { title: "Title from B", icon: { type: "emoji", value: "📄" } },
  });
  assert.equal(bPage.serverVersion, 2);

  const bDoc = await applySyncOp(prisma, userId, {
    opId: "b-d-v2",
    entityType: "page_document",
    entityId: pageId,
    opType: "upsert_document",
    baseVersion: 1,
    payload: { id: pageId, pageId, contentJson: docWith([["b1", "A-from-B"], ["b2", "B"]]) },
  });
  assert.equal(bDoc.serverVersion, 2);

  const bPop = await applySyncOp(prisma, userId, {
    opId: "b-pop-v2",
    entityType: "popup_document",
    entityId: popupId,
    opType: "upsert_popup",
    baseVersion: 1,
    payload: {
      id: popupId,
      title: "Pop Title from B",
      contentJson: docWith([["pb1", "Pop A"], ["pb2", "Pop B"]]),
    },
  });
  assert.equal(bPop.serverVersion, 2);

  // [8] Device A submits non-overlapping changes from stale baseVersion 1:
  // - page icon changed (not title) -> clean 3-way merge!
  const aPageMerge = await applySyncOp(prisma, userId, {
    opId: "a-p-merge",
    entityType: "page",
    entityId: pageId,
    opType: "upsert_page",
    baseVersion: 1,
    baseMeta: { title: "Title V1", icon: { type: "emoji", value: "📄" } },
    payload: { title: "Title V1", icon: { type: "emoji", value: "🚀" } },
  });
  assert.equal(aPageMerge.status, "acked");
  assert.equal(aPageMerge.serverVersion, 3);
  assert.equal(aPageMerge.mergedPage.title, "Title from B");
  assert.equal(aPageMerge.mergedPage.icon.value, "🚀");

  // - document b2 changed (not b1) -> clean 3-way merge!
  const aDocMerge = await applySyncOp(prisma, userId, {
    opId: "a-d-merge",
    entityType: "page_document",
    entityId: pageId,
    opType: "upsert_document",
    baseVersion: 1,
    baseDoc: docWith([["b1", "A"], ["b2", "B"]]),
    payload: { id: pageId, pageId, contentJson: docWith([["b1", "A"], ["b2", "B-from-A"]]) },
  });
  assert.equal(aDocMerge.status, "acked");
  assert.equal(aDocMerge.serverVersion, 3);
  assert.equal(aDocMerge.mergedDoc.content[0].content[0].text, "A-from-B");
  assert.equal(aDocMerge.mergedDoc.content[1].content[0].text, "B-from-A");

  // - popup block pb2 changed (not title) -> clean 3-way merge!
  const aPopMerge = await applySyncOp(prisma, userId, {
    opId: "a-pop-merge",
    entityType: "popup_document",
    entityId: popupId,
    opType: "upsert_popup",
    baseVersion: 1,
    baseDoc: docWith([["pb1", "Pop A"], ["pb2", "Pop B"]]),
    baseMeta: { title: "Pop V1" },
    payload: {
      id: popupId,
      title: "Pop V1",
      contentJson: docWith([["pb1", "Pop A"], ["pb2", "Pop B-from-A"]]),
    },
  });
  assert.equal(aPopMerge.status, "acked");
  assert.equal(aPopMerge.serverVersion, 3);
  assert.equal(aPopMerge.mergedPopup.title, "Pop Title from B");
  assert.equal(aPopMerge.mergedPopup.contentJson.content[1].content[0].text, "Pop B-from-A");

  // [7] Attempting to bypass version check with `forceOverwrite: true` MUST FAIL (return conflict)!
  const bypassAttempt = await applySyncOp(prisma, userId, {
    opId: "a-d-force-bypass",
    entityType: "page_document",
    entityId: pageId,
    opType: "upsert_document",
    baseVersion: 1,
    baseDoc: docWith([["b1", "A"], ["b2", "B"]]),
    payload: {
      id: pageId,
      pageId,
      contentJson: docWith([["b1", "Stale Overwrite Attempt"], ["b2", "B"]]),
      forceOverwrite: true,
    },
  });
  assert.equal(bypassAttempt.status, "conflict");
  assert.equal(bypassAttempt.serverVersion, 3);
  assert.equal(
    prisma._store.pageDocuments.get(pageId).contentJson.content[0].content[0].text,
    "A-from-B",
    "Server document must NOT be overwritten by stale forceOverwrite attempt",
  );
});

test("Phase 2 [9]: True conflict preserves outbox op, never forceOverwrites, keeps both versions, and resolves cleanly", async () => {
  const db = createMemoryIndexedDb();
  const prisma = createMemoryPrismaServer();
  const userId = "u-conflict";
  const pageId = "p-conflict";
  const otherPageId = "p-unrelated";
  const win = createEventTargetMock();

  const baseDoc = docWith([["b1", "Shared base"]]);
  const serverDoc = docWith([["b1", "Device B edit"]]);
  const localDoc = docWith([["b1", "Device A edit"]]);

  await applySyncOp(prisma, userId, {
    opId: "c-v1",
    entityType: "page_document",
    entityId: pageId,
    opType: "upsert_document",
    baseVersion: 1,
    payload: { id: pageId, pageId, contentJson: baseDoc },
  });
  await applySyncOp(prisma, userId, {
    opId: "c-v2-devB",
    entityType: "page_document",
    entityId: pageId,
    opType: "upsert_document",
    baseVersion: 1,
    payload: { id: pageId, pageId, contentJson: serverDoc },
  });

  await db.pages.put({ id: pageId, userId, title: "Conflicted", serverVersion: 1 });
  await db.pageDocuments.put({
    id: pageId,
    pageId,
    userId,
    contentJson: localDoc,
    serverVersion: 1,
    localRevision: 1,
  });
  await db.pages.put({ id: otherPageId, userId, title: "Other", serverVersion: 1 });
  await db.pageDocuments.put({
    id: otherPageId,
    pageId: otherPageId,
    userId,
    contentJson: docWith([["o1", "Unrelated edit"]]),
    serverVersion: 1,
    localRevision: 1,
  });

  const engine = new NoshaSyncEngine({
    getDb: () => db,
    getWindow: () => win,
    getNavigator: () => ({ onLine: true }),
    fetchImpl: createServerFetch(prisma, userId),
  });
  engine.userId = userId;
  engine.startedUserId = userId;

  await engine.enqueueOp(userId, {
    entityType: "page_document",
    entityId: pageId,
    opType: "upsert_document",
    baseVersion: 1,
    baseDoc,
    localRevision: 1,
    payload: { id: pageId, pageId, contentJson: localDoc },
  });
  await engine.enqueueOp(userId, {
    entityType: "page_document",
    entityId: otherPageId,
    opType: "upsert_document",
    baseVersion: 1,
    localRevision: 1,
    payload: {
      id: otherPageId,
      pageId: otherPageId,
      contentJson: docWith([["o1", "Unrelated edit"]]),
    },
  });

  await engine.flush();

  // 1. Conflicted outbox op MUST NOT be deleted — marked `status: "conflict"`
  const outboxAfter = await db.outbox.where("userId").equals(userId).toArray();
  assert.equal(outboxAfter.length, 1);
  assert.equal(outboxAfter[0].entityId, pageId);
  assert.equal(outboxAfter[0].status, "conflict");

  // 2. Unrelated page STILL synced cleanly!
  assert.equal(
    prisma._store.pageDocuments.get(otherPageId).contentJson.content[0].content[0].text,
    "Unrelated edit",
  );

  // 3. Server doc was NOT overwritten!
  assert.equal(
    prisma._store.pageDocuments.get(pageId).contentJson.content[0].content[0].text,
    "Device B edit",
  );

  // 4. Conflict record persisted in db.conflicts with BOTH versions
  const conflicts = await db.conflicts.where("userId").equals(userId).toArray();
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].localDoc.content[0].content[0].text, "Device A edit");
  assert.equal(conflicts[0].serverDoc.content[0].content[0].text, "Device B edit");
  assert.equal(conflicts[0].serverVersion, 2);

  // 5. Explicit resolution with "both" keeps BOTH edits and syncs cleanly without forceOverwrite!
  await engine.resolveConflict(userId, conflicts[0].id, "both");
  await engine.flush();

  const resolvedServer = prisma._store.pageDocuments.get(pageId);
  assert.equal(resolvedServer.serverVersion, 3);
  const texts = resolvedServer.contentJson.content.map((b) => b.content[0].text);
  assert.deepEqual(texts, ["Device B edit", "Device A edit"]);
  assert.equal((await db.outbox.where("userId").equals(userId).toArray()).length, 0);
  assert.equal((await db.conflicts.where("userId").equals(userId).toArray()).length, 0);

  engine.stop();
});

// ---------------------------------------------------------------------------
// Scenario 10: Batch partial failure isolation + permanent rejected preserved as "failed"
// ---------------------------------------------------------------------------
test("Phase 2 [10]: Partial batch failure preserves failing op, defers same-entity follow-up, and commits unrelated ops", async () => {
  const prisma = createMemoryPrismaServer();
  const userId = "u-batch";

  const results = await processSyncBatch(
    prisma,
    userId,
    [
      {
        opId: "b-op-1",
        entityType: "page_document",
        entityId: "p-ok-1",
        opType: "upsert_document",
        baseVersion: 1,
        payload: { id: "p-ok-1", pageId: "p-ok-1", contentJson: docWith([["a", "OK1"]]) },
      },
      {
        opId: "b-op-2",
        entityType: "page_document",
        entityId: "p-fail",
        opType: "upsert_document",
        baseVersion: 1,
        payload: { id: "p-fail", pageId: "p-fail", contentJson: docWith([["b", "FAIL"]]) },
      },
      {
        opId: "b-op-3",
        entityType: "page_document",
        entityId: "p-fail",
        opType: "upsert_document",
        baseVersion: 1,
        payload: { id: "p-fail", pageId: "p-fail", contentJson: docWith([["b", "FOLLOWUP"]]) },
      },
      {
        opId: "b-op-4",
        entityType: "page_document",
        entityId: "p-ok-2",
        opType: "upsert_document",
        baseVersion: 1,
        payload: { id: "p-ok-2", pageId: "p-ok-2", contentJson: docWith([["c", "OK2"]]) },
      },
    ],
    async (p, owner, op) => {
      if (op.opId === "b-op-2") {
        throw new Error("TRANSIENT_DB_DEADLOCK");
      }
      return applySyncOp(p, owner, op);
    },
  );

  assert.equal(results[0].status, "acked");
  assert.equal(results[1].status, "retryable_error");
  assert.equal(results[2].status, "deferred");
  assert.equal(results[3].status, "acked");
  assert.ok(prisma._store.pageDocuments.has("p-ok-1"));
  assert.ok(prisma._store.pageDocuments.has("p-ok-2"));
  assert.equal(prisma._store.pageDocuments.has("p-fail"), false);

  // Verify client keeps rejected ops as status: "failed" instead of silently deleting them
  const db = createMemoryIndexedDb();
  const engine = new NoshaSyncEngine({
    getDb: () => db,
    getWindow: () => createEventTargetMock(),
    getNavigator: () => ({ onLine: true }),
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      async json() {
        return {
          ok: true,
          results: [{ opId: "rej-op", status: "rejected", error: "FORBIDDEN" }],
        };
      },
    }),
  });
  engine.userId = userId;
  engine.startedUserId = userId;
  await engine.enqueueOp(userId, {
    opId: "rej-op",
    entityType: "page",
    entityId: "p-foreign",
    opType: "upsert_page",
    baseVersion: 1,
    payload: { title: "X" },
  });
  await engine.flush();
  const diag = await engine.getSyncDiagnostics(userId);
  assert.equal(diag.failed, 1);
  const failedRow = (await db.outbox.where("userId").equals(userId).toArray())[0];
  assert.equal(failedRow.status, "failed");
  assert.equal(failedRow.lastError, "FORBIDDEN");
  engine.stop();
});

// ---------------------------------------------------------------------------
// Scenario 11: App restart with incomplete outbox (crashed in_flight + persisted conflict + dirty pageLinks)
// ---------------------------------------------------------------------------
test("Phase 2 [11]: App restart recovers crashed in_flight op with same opId, preserves conflicts & dirty pageLinks", async () => {
  const db = createMemoryIndexedDb();
  const prisma = createMemoryPrismaServer();
  const userId = "u-restart";
  const pageId = "p-restart";

  // Server has stale version of page and stale empty pageLinks
  await applySyncOp(prisma, userId, {
    opId: "seed-restart",
    entityType: "page_document",
    entityId: pageId,
    opType: "upsert_document",
    baseVersion: 1,
    payload: { id: pageId, pageId, contentJson: docWith([["b1", "Old server text"]]) },
  });

  // Local IndexedDB simulates crash mid-flush:
  await db.pages.put({ id: pageId, userId, title: "Restart Page", serverVersion: 1 });
  await db.pageDocuments.put({
    id: pageId,
    pageId,
    userId,
    contentJson: docWith([["b1", "Unsynced before crash"]]),
    serverVersion: 1,
    localRevision: 1,
  });
  await db.pageLinks.put({
    id: `${pageId}:b1:target-1:mention`,
    userId,
    sourcePageId: pageId,
    targetPageId: "target-1",
    sourceBlockId: "b1",
    linkType: "mention",
  });
  await db.outbox.add({
    opId: "crashed-op-uuid",
    userId,
    entityType: "page_document",
    entityId: pageId,
    opType: "upsert_document",
    baseVersion: 1,
    baseDoc: docWith([["b1", "Old server text"]]),
    localRevision: 1,
    payload: { id: pageId, pageId, contentJson: docWith([["b1", "Unsynced before crash"]]) },
    status: "in_flight",
    attemptCount: 1,
    retryCount: 0,
    ownerTabId: "dead-tab",
    createdAt: Date.now() - 5000,
  });
  // Existing unresolved conflict on another page MUST survive restart!
  await db.conflicts.put({
    id: "page_document:p-other-conflict",
    userId,
    entityType: "page_document",
    entityId: "p-other-conflict",
    serverVersion: 2,
    localDoc: docWith([["x", "Local"]]),
    serverDoc: docWith([["x", "Server"]]),
    createdAt: Date.now() - 10000,
  });

  const sentOpIds = [];
  const restartedEngine = new NoshaSyncEngine({
    getDb: () => db,
    getWindow: () => createEventTargetMock(),
    getDocument: () => createEventTargetMock(),
    getNavigator: () => ({ onLine: true }),
    fetchImpl: createServerFetch(prisma, userId, {
      onPost: async (body) => {
        for (const o of body.ops) sentOpIds.push(o.opId);
        return null;
      },
    }),
    tabId: "restarted-tab",
  });

  restartedEngine.start(userId);
  await new Promise((r) => setTimeout(r, 40));

  // 1. Crashed in_flight op recovered and sent with EXACT SAME opId!
  assert.deepEqual(sentOpIds, ["crashed-op-uuid"]);
  assert.equal(
    prisma._store.pageDocuments.get(pageId).contentJson.content[0].content[0].text,
    "Unsynced before crash",
  );
  // 2. Persisted conflict survived restart!
  const persistedConflicts = await db.conflicts.where("userId").equals(userId).toArray();
  assert.equal(persistedConflicts.length, 1);
  assert.equal(persistedConflicts[0].id, "page_document:p-other-conflict");
  // 3. Local dirty pageLinks were NOT wiped by bootstrapFromServer!
  const localLinks = await db.pageLinks.where("userId").equals(userId).toArray();
  assert.equal(localLinks.length, 1);
  assert.equal(localLinks[0].sourcePageId, pageId);

  restartedEngine.stop();
});

// ---------------------------------------------------------------------------
// Scenario 12: Tab close / pagehide / visibilitychange durability + keepalive
// ---------------------------------------------------------------------------
test("Phase 2 [12]: Closing tab keeps local IndexedDB durable and triggers keepalive best-effort sync", async () => {
  const db = createMemoryIndexedDb();
  const prisma = createMemoryPrismaServer();
  const userId = "u-close";
  const pageId = "p-close";
  const win = createEventTargetMock();
  const docTarget = createEventTargetMock();
  docTarget.visibilityState = "visible";

  const keepaliveCalls = [];
  const engine = new NoshaSyncEngine({
    getDb: () => db,
    getWindow: () => win,
    getDocument: () => docTarget,
    getNavigator: () => ({ onLine: true }),
    fetchImpl: async (url, init) => {
      if (url === "/api/sync" && init?.method === "POST") {
        keepaliveCalls.push({ keepalive: Boolean(init.keepalive), body: JSON.parse(init.body) });
        // Simulate network aborted mid-close!
        throw new Error("TAB_CLOSED_ABORT");
      }
      return { ok: true, status: 200, async json() { return {}; } };
    },
  });

  engine.start(userId);
  await new Promise((r) => setTimeout(r, 15));

  const edited = docWith([["b1", "Saved right before closing tab"]]);
  await db.pageDocuments.put({
    id: pageId,
    pageId,
    userId,
    contentJson: edited,
    serverVersion: 1,
    localRevision: 1,
  });
  const enq = await engine.enqueueOp(userId, {
    entityType: "page_document",
    entityId: pageId,
    opType: "upsert_document",
    baseVersion: 1,
    localRevision: 1,
    payload: { id: pageId, pageId, contentJson: edited },
  });

  // Trigger pagehide + beforeunload
  docTarget.visibilityState = "hidden";
  docTarget.trigger("visibilitychange");
  const unloadEv = win.trigger("beforeunload");
  await new Promise((r) => setTimeout(r, 20));

  // No intrusive unload prompt when local IndexedDB writes are already settled
  assert.equal(hasInFlightLocalWrites(), false);
  assert.equal(unloadEv.defaultPrevented, false);

  // Best-effort keepalive was attempted
  assert.ok(keepaliveCalls.some((c) => c.keepalive === true));

  // Even though keepalive fetch aborted during tab close, local IndexedDB & outbox remain 100% intact with same opId!
  const localDoc = await db.pageDocuments.get(pageId);
  assert.equal(localDoc.contentJson.content[0].content[0].text, "Saved right before closing tab");
  const outbox = await db.outbox.where("userId").equals(userId).toArray();
  assert.equal(outbox.length, 1);
  assert.equal(outbox[0].opId, enq.opId);
  assert.ok(outbox[0].attemptCount >= 1, "attemptCount bumped so opId stays immutable");

  engine.stop();
});

// ---------------------------------------------------------------------------
// Scenario 13: Retry after Timeout (server already committed!) + new edit before retry
// ---------------------------------------------------------------------------
test("Phase 2 [13]: Timeout after server commit keeps opId fixed even if new edits arrive before retry, preventing duplicate apply & false conflict", async () => {
  const db = createMemoryIndexedDb();
  const prisma = createMemoryPrismaServer();
  const userId = "u-timeout";
  const pageId = "p-timeout";

  const v1 = docWith([["b1", "V1"]]);
  const v2 = docWith([["b1", "V2 (committed before timeout)"]]);
  const v3 = docWith([["b1", "V3 (typed while waiting to retry)"]]);

  await applySyncOp(prisma, userId, {
    opId: "t-seed",
    entityType: "page_document",
    entityId: pageId,
    opType: "upsert_document",
    baseVersion: 1,
    payload: { id: pageId, pageId, contentJson: v1 },
  });
  await db.pages.put({ id: pageId, userId, title: "Timeout", serverVersion: 1 });
  await db.pageDocuments.put({
    id: pageId,
    pageId,
    userId,
    contentJson: v2,
    serverVersion: 1,
    localRevision: 1,
  });

  let postNumber = 0;
  const seenOpIds = [];

  const engine = new NoshaSyncEngine({
    getDb: () => db,
    getWindow: () => createEventTargetMock(),
    getNavigator: () => ({ onLine: true }),
    fetchImpl: createServerFetch(prisma, userId, {
      onPost: async (body) => {
        postNumber += 1;
        for (const o of body.ops) seenOpIds.push(o.opId);
        // Server ACTUALLY commits op #1...
        const results = await processSyncBatch(prisma, userId, body.ops);
        // ...then client experiences a network timeout before reading response!
        if (postNumber === 1) {
          throw new Error("ETIMEDOUT");
        }
        return { ok: true, status: 200, async json() { return { ok: true, results }; } };
      },
    }),
  });
  engine.userId = userId;
  engine.startedUserId = userId;

  const op1 = await engine.enqueueOp(userId, {
    entityType: "page_document",
    entityId: pageId,
    opType: "upsert_document",
    baseVersion: 1,
    baseDoc: v1,
    localRevision: 1,
    payload: { id: pageId, pageId, contentJson: v2 },
  });

  // First flush commits on server (v1 -> v2) but times out on client!
  await engine.flush();
  assert.equal(prisma._store.pageDocuments.get(pageId).serverVersion, 2);

  // User types v3 BEFORE retry runs!
  await db.pageDocuments.put({
    id: pageId,
    pageId,
    userId,
    contentJson: v3,
    serverVersion: 1,
    localRevision: 2,
  });
  const op2 = await engine.enqueueOp(userId, {
    entityType: "page_document",
    entityId: pageId,
    opType: "upsert_document",
    baseVersion: 1,
    baseDoc: v2,
    localRevision: 2,
    payload: { id: pageId, pageId, contentJson: v3 },
  });

  // op2 MUST NOT overwrite/coalesce into already-dispatched op1!
  assert.notEqual(op2.seq, op1.seq);
  assert.notEqual(op2.opId, op1.opId);

  // Retry flush #2: resends op1 with EXACT SAME opId -> server deduplicates (still v2!), advances op2 -> baseVersion 2!
  await engine.flush();
  assert.equal(seenOpIds[0], op1.opId);
  assert.equal(seenOpIds[1], op1.opId);
  assert.equal(prisma._store.pageDocuments.get(pageId).serverVersion, 2);

  // Flush #3: sends op2 with advanced baseVersion 2 -> cleanly updates to v3 (ZERO false conflict!)
  await engine.flush();
  const finalServer = prisma._store.pageDocuments.get(pageId);
  assert.equal(finalServer.serverVersion, 3);
  assert.equal(finalServer.contentJson.content[0].content[0].text, "V3 (typed while waiting to retry)");
  assert.equal((await db.conflicts.where("userId").equals(userId).toArray()).length, 0);

  engine.stop();
});

// ---------------------------------------------------------------------------
// Extra Integrity Checks: Retry never abandons after 15 attempts + canonical JSONB + selection helpers
// ---------------------------------------------------------------------------
test("Phase 2 [Extra]: Retry continues beyond 15 attempts with bounded backoff & canonical stableStringify ignores jsonb key order", () => {
  const scheduledDelays = [];
  const engine = new NoshaSyncEngine({
    getNavigator: () => ({ onLine: true }),
    getWindow: () => createEventTargetMock(),
  });
  engine.scheduleFlush = (ms) => scheduledDelays.push(ms);

  for (let i = 0; i < 20; i++) {
    engine.scheduleRetry();
  }
  assert.equal(scheduledDelays.length, 20, "Retry must NEVER silently stop after 15 attempts");
  assert.ok(scheduledDelays[19] >= 120000 && scheduledDelays[19] < 120600);

  // Canonical stableStringify matches even when PostgreSQL jsonb reorders object keys
  const jsOrder = { attrs: { id: "b1", direction: "rtl", alignment: "right" }, type: "paragraph" };
  const pgJsonbOrder = { type: "paragraph", attrs: { alignment: "right", direction: "rtl", id: "b1" } };
  assert.equal(stableStringify(jsOrder), stableStringify(pgJsonbOrder));

  const mergeRes = mergeTiptapDocuments({
    baseDoc: { type: "doc", content: [jsOrder] },
    serverDoc: { type: "doc", content: [pgJsonbOrder] },
    clientDoc: { type: "doc", content: [jsOrder] },
  });
  assert.equal(mergeRes.hasConflict, false);

  // Page metadata 3-way merge merges non-overlapping appearance & propertiesJson keys
  const metaMerge = mergePageMetadata({
    baseMeta: { title: "T", appearance: { font: "default", fullWidth: false }, propertiesJson: { a: 1, b: 2 } },
    serverPage: { title: "T", appearance: { font: "serif", fullWidth: false }, propertiesJson: { a: 10, b: 2 } },
    clientPayload: { title: "T", appearance: { font: "default", fullWidth: true }, propertiesJson: { a: 1, b: 20 } },
  });
  assert.equal(metaMerge.hasConflict, false);
  assert.deepEqual(metaMerge.mergedMeta.appearance, { font: "serif", fullWidth: true });
  assert.deepEqual(metaMerge.mergedMeta.propertiesJson, { a: 10, b: 20 });

  // Popup 3-way merge detects conflicting titles while preserving both
  const popConflict = mergePopupDocuments({
    baseDoc: docWith([["p1", "Same"]]),
    baseTitle: "Old",
    serverDoc: docWith([["p1", "Same"]]),
    serverTitle: "Server Title",
    clientDoc: docWith([["p1", "Same"]]),
    clientTitle: "Client Title",
  });
  assert.equal(popConflict.hasConflict, true);
  assert.deepEqual(popConflict.conflictingFields, ["title"]);

  // Selection capture & restore helper preserves block-relative offset when earlier blocks shift
  const fakeNode1 = { attrs: { id: "b1" }, nodeSize: 20 };
  const fakeNode2 = { attrs: { id: "b2" }, nodeSize: 15 };
  const saved = captureBlockRelativeSelection({
    state: {
      doc: { content: { size: 35 } },
      selection: {
        from: 26,
        to: 26,
        $from: {
          depth: 1,
          pos: 26,
          node: () => fakeNode2,
          start: () => 21,
          sameParent: () => true,
        },
        $to: { pos: 26 },
      },
    },
  });
  assert.equal(saved.blockId, "b2");
  assert.equal(saved.fromOffset, 5);

  // Suppose Device B inserted 30 chars into b1 so b2 moved from pos 20 to pos 50
  const restored = resolveRestoredSelectionRange(
    {
      content: { size: 65 },
      descendants(cb) {
        cb({ attrs: { id: "b1" }, nodeSize: 50 }, 0);
        cb({ attrs: { id: "b2" }, nodeSize: 15 }, 50);
      },
    },
    saved,
  );
  assert.deepEqual(restored, { from: 56, to: 56 });
});

test("Phase 2 [Extra]: createKeyedSerialQueue handles rejected task without stalling subsequent tasks", async () => {
  const q = createKeyedSerialQueue();
  await assert.rejects(() => q("k1", async () => { throw new Error("boom"); }), /boom/);
  const nextVal = await q("k1", async () => "recovered");
  assert.equal(nextVal, "recovered");
});
