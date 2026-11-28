// Tells whether the audit log shows a fresh "disconnect member" action.
// Discord merges these entries: the same entry id gets its `count` bumped,
// and the entry never names the target. So we compare against a snapshot.

const FRESH_ENTRY_MS = 60_000;

// entries: [{ id, count, createdTimestamp, executorId }] newest first.
// snapshot: Map(entryId -> count) taken before the disconnect.
export function findFreshDisconnect(entries, snapshot, now = Date.now()) {
  for (const entry of entries) {
    const previous = snapshot.get(entry.id);
    const fresh = previous === undefined
      ? now - entry.createdTimestamp < FRESH_ENTRY_MS
      : entry.count > previous;
    if (fresh) return entry;
  }
  return null;
}

export function snapshotOf(entries) {
  return new Map(entries.map((e) => [e.id, e.count]));
}
