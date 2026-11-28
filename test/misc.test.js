import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { formatDuration } from '../src/format.js';
import { findFreshDisconnect, snapshotOf } from '../src/audit.js';
import { Store } from '../src/store.js';
import { commandData } from '../src/commands.js';

test('formatDuration', () => {
  assert.equal(formatDuration(0), "moins d'une minute");
  assert.equal(formatDuration(45 * 60_000), '45 min');
  assert.equal(formatDuration(135 * 60_000), '2 h 15 min');
  assert.equal(formatDuration((3 * 24 + 4) * 3_600_000 + 5 * 60_000), '3 j 4 h');
});

test('audit: a new recent entry counts as a moderator disconnect', () => {
  const now = 1_000_000;
  const entries = [{ id: 'e2', count: 1, createdTimestamp: now - 3_000, executorId: 'mod' }];
  assert.equal(findFreshDisconnect(entries, new Map(), now)?.executorId, 'mod');
});

test('audit: an old unseen entry does not', () => {
  const now = 10_000_000;
  const entries = [{ id: 'e1', count: 4, createdTimestamp: now - 3_600_000, executorId: 'mod' }];
  assert.equal(findFreshDisconnect(entries, new Map(), now), null);
});

test('audit: a merged entry whose count went up does', () => {
  const entries = [{ id: 'e1', count: 3, createdTimestamp: 0, executorId: 'mod' }];
  assert.equal(findFreshDisconnect(entries, new Map([['e1', 2]]), 99_999_999)?.executorId, 'mod');
  assert.equal(findFreshDisconnect(entries, snapshotOf(entries), 99_999_999), null);
});

test('store: round trip, and a broken file is set aside', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gardien-'));
  const file = path.join(dir, 'data.json');
  const store = new Store(file);
  store.guild('g').anchor = { channelId: 'c', since: 1 };
  store.flush();
  assert.deepEqual(new Store(file).guild('g').anchor, { channelId: 'c', since: 1 });

  fs.writeFileSync(file, '{ not json');
  const fresh = new Store(file);
  assert.equal(fresh.guild('g').anchor, undefined);
  assert.ok(fs.readdirSync(dir).some((f) => f.includes('.broken-')));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('commands: there is a /join and never a /quit or /leave', () => {
  const names = commandData.map((c) => c.name);
  assert.ok(names.includes('join'));
  assert.ok(!names.some((n) => ['quit', 'leave', 'stop', 'disconnect'].includes(n)));
});
