/**
 * Keyed per-entity serial execution queues with optional cross-tab Web Locks
 * coordination and synchronous in-flight write tracking for safe page unload.
 *
 * Guarantees:
 * - Operations targeting the SAME key (e.g. same document or outbox entity) run strictly
 *   in FIFO order without interleaving IndexedDB reads/writes.
 * - Operations targeting DIFFERENT keys run concurrently without blocking each other.
 */

let activeLocalWriteCount = 0;

export function hasInFlightLocalWrites() {
  return activeLocalWriteCount > 0;
}

export function getInFlightLocalWriteCount() {
  return activeLocalWriteCount;
}

async function runWithOptionalWebLock(lockName, task) {
  const locks =
    typeof navigator !== "undefined" && navigator?.locks?.request
      ? navigator.locks
      : null;

  if (!locks || !lockName) {
    return task();
  }

  try {
    return await locks.request(lockName, () => task());
  } catch (err) {
    // Only fall back if Web Locks itself is unavailable/disallowed (e.g. opaque origin).
    // Propagate errors thrown by `task()` itself.
    if (err && err.name === "SecurityError") {
      return task();
    }
    throw err;
  }
}

export function createKeyedSerialQueue({ lockPrefix = null, trackLocalWrite = false } = {}) {
  const tails = new Map();

  return function enqueue(key, task) {
    const safeKey = String(key || "__default__");
    const prev = tails.get(safeKey) || Promise.resolve();

    if (trackLocalWrite) {
      activeLocalWriteCount += 1;
    }

    const run = prev
      .catch(() => {})
      .then(() => {
        const lockName = lockPrefix ? `${lockPrefix}:${safeKey}` : null;
        return runWithOptionalWebLock(lockName, task);
      });

    const settled = run
      .finally(() => {
        if (trackLocalWrite) {
          activeLocalWriteCount = Math.max(0, activeLocalWriteCount - 1);
        }
        if (tails.get(safeKey) === settled) {
          tails.delete(safeKey);
        }
      })
      .catch(() => {});

    tails.set(safeKey, settled);
    return run;
  };
}

export const enqueueEntityWrite = createKeyedSerialQueue({
  lockPrefix: "nosha-entity-write",
  trackLocalWrite: true,
});

export const enqueueOutboxWrite = createKeyedSerialQueue({
  lockPrefix: "nosha-outbox-write",
  trackLocalWrite: true,
});

export const enqueueUndoWrite = createKeyedSerialQueue({
  lockPrefix: "nosha-undo-write",
  trackLocalWrite: true,
});
