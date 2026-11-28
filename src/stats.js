// Counts how long each member stays in the guarded voice channel.
// Pure logic (no Discord objects) so it can be unit tested.

const HOUR = 3_600_000;
export const MILESTONE_HOURS = [1, 5, 10, 24, 50, 100, 250, 500, 1000];
// Sessions shorter than this never become the guild record.
export const MIN_RECORD_MS = 10 * 60_000;

export class VoiceStats {
  constructor(store) {
    this.store = store;
    this.live = new Map(); // "guildId:userId" -> { guildId, userId, start, last }
  }

  #user(guildId, userId) {
    const users = this.store.guild(guildId).users;
    users[userId] ??= { total: 0, sessions: 0, longest: 0 };
    return users[userId];
  }

  isLive(guildId, userId) {
    return this.live.has(`${guildId}:${userId}`);
  }

  start(guildId, userId, now = Date.now()) {
    const key = `${guildId}:${userId}`;
    if (!this.live.has(key)) this.live.set(key, { guildId, userId, start: now, last: now });
  }

  // Moves time elapsed since the last checkpoint into the total; returns milestone events.
  #accrue(session, now) {
    const user = this.#user(session.guildId, session.userId);
    const before = user.total;
    user.total += Math.max(0, now - session.last);
    session.last = now;
    return MILESTONE_HOURS
      .filter((h) => before < h * HOUR && user.total >= h * HOUR)
      .map((hours) => ({ type: 'milestone', guildId: session.guildId, userId: session.userId, hours }));
  }

  stop(guildId, userId, now = Date.now()) {
    const key = `${guildId}:${userId}`;
    const session = this.live.get(key);
    if (!session) return [];
    this.live.delete(key);
    const events = this.#accrue(session, now);
    const user = this.#user(guildId, userId);
    const length = now - session.start;
    user.sessions += 1;
    user.longest = Math.max(user.longest, length);

    const guild = this.store.guild(guildId);
    if (length >= MIN_RECORD_MS && (!guild.record || length > guild.record.duration)) {
      events.push({ type: 'record', guildId, userId, duration: length, previous: guild.record });
      guild.record = { userId, duration: length, at: now };
    }
    this.store.save();
    return events;
  }

  stopAll(guildId, now = Date.now()) {
    const events = [];
    for (const session of [...this.live.values()]) {
      if (session.guildId === guildId) events.push(...this.stop(guildId, session.userId, now));
    }
    return events;
  }

  // Periodic checkpoint so a crash loses at most one interval.
  tick(now = Date.now()) {
    const events = [];
    for (const session of this.live.values()) events.push(...this.#accrue(session, now));
    if (this.live.size) this.store.save();
    return events;
  }

  summary(guildId, userId, now = Date.now()) {
    const user = this.store.guild(guildId).users[userId] ?? { total: 0, sessions: 0, longest: 0 };
    const session = this.live.get(`${guildId}:${userId}`);
    const pending = session ? Math.max(0, now - session.last) : 0;
    const current = session ? now - session.start : null;
    return {
      total: user.total + pending,
      sessions: user.sessions + (session ? 1 : 0),
      longest: Math.max(user.longest, current ?? 0),
      current,
    };
  }

  leaderboard(guildId, now = Date.now(), limit = 10) {
    const ids = new Set(Object.keys(this.store.guild(guildId).users));
    for (const s of this.live.values()) if (s.guildId === guildId) ids.add(s.userId);
    return [...ids]
      .map((userId) => ({ userId, total: this.summary(guildId, userId, now).total }))
      .filter((row) => row.total > 0)
      .sort((a, b) => b.total - a.total)
      .slice(0, limit);
  }

  rank(guildId, userId, now = Date.now()) {
    const index = this.leaderboard(guildId, now, Infinity).findIndex((r) => r.userId === userId);
    return index === -1 ? null : index + 1;
  }
}
