import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VoiceStats, MIN_RECORD_MS } from '../src/stats.js';

const HOUR = 3_600_000;

// In-memory stand-in for Store.
function memoryStore() {
  const data = { guilds: {} };
  return {
    data,
    guild(id) {
      data.guilds[id] ??= { announce: true, users: {}, record: null };
      return data.guilds[id];
    },
    save() {},
  };
}

test('a session adds its length to the total', () => {
  const stats = new VoiceStats(memoryStore());
  stats.start('g', 'u', 0);
  stats.stop('g', 'u', 30 * 60_000);
  const s = stats.summary('g', 'u', 40 * 60_000);
  assert.equal(s.total, 30 * 60_000);
  assert.equal(s.sessions, 1);
  assert.equal(s.longest, 30 * 60_000);
  assert.equal(s.current, null);
});

test('ticks do not double count and live time shows in the summary', () => {
  const stats = new VoiceStats(memoryStore());
  stats.start('g', 'u', 0);
  stats.tick(10 * 60_000);
  stats.tick(20 * 60_000);
  const s = stats.summary('g', 'u', 25 * 60_000);
  assert.equal(s.total, 25 * 60_000);
  assert.equal(s.current, 25 * 60_000);
  stats.stop('g', 'u', 25 * 60_000);
  assert.equal(stats.summary('g', 'u', 99 * HOUR).total, 25 * 60_000);
});

test('crossing hour milestones emits one event per milestone', () => {
  const stats = new VoiceStats(memoryStore());
  stats.start('g', 'u', 0);
  const events = stats.tick(6 * HOUR);
  assert.deepEqual(events.map((e) => e.hours), [1, 5]);
  assert.deepEqual(stats.tick(7 * HOUR), []);
});

test('records need a minimum length and must beat the previous one', () => {
  const stats = new VoiceStats(memoryStore());
  stats.start('g', 'a', 0);
  assert.deepEqual(stats.stop('g', 'a', MIN_RECORD_MS - 1), []);

  stats.start('g', 'a', 0);
  const first = stats.stop('g', 'a', HOUR).find((e) => e.type === 'record');
  assert.equal(first.previous, null);

  stats.start('g', 'b', 0);
  assert.equal(stats.stop('g', 'b', HOUR / 2).some((e) => e.type === 'record'), false);

  stats.start('g', 'b', 0);
  const beaten = stats.stop('g', 'b', 2 * HOUR).find((e) => e.type === 'record');
  assert.equal(beaten.previous.userId, 'a');
});

test('leaderboard sorts by total and includes live sessions', () => {
  const stats = new VoiceStats(memoryStore());
  stats.start('g', 'a', 0);
  stats.stop('g', 'a', HOUR);
  stats.start('g', 'b', 0);
  const top = stats.leaderboard('g', 2 * HOUR);
  assert.deepEqual(top.map((r) => r.userId), ['b', 'a']);
  assert.equal(stats.rank('g', 'a', 2 * HOUR), 2);
});

test('stopAll only touches the given guild', () => {
  const stats = new VoiceStats(memoryStore());
  stats.start('g1', 'u', 0);
  stats.start('g2', 'u', 0);
  stats.stopAll('g1', HOUR);
  assert.equal(stats.isLive('g1', 'u'), false);
  assert.equal(stats.isLive('g2', 'u'), true);
});
