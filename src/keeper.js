// Keeps the bot inside its guarded voice channel, whatever happens.
// - Network drops, Discord hiccups, restarts: reconnect with backoff.
// - Moved by someone with "Move Members": adopt the new channel.
// - Disconnected on purpose by a moderator (seen in the audit log): stay out.
import { EventEmitter } from 'node:events';
import { AuditLogEvent, PermissionFlagsBits } from 'discord.js';
import { joinVoiceChannel, entersState, VoiceConnectionStatus } from '@discordjs/voice';
import { findFreshDisconnect, snapshotOf } from './audit.js';

const RETRY_DELAYS_MS = [2_000, 5_000, 15_000, 30_000, 60_000];
const READY_TIMEOUT_MS = 20_000;
const AUDIT_SETTLE_MS = 2_000; // audit entries show up slightly after the kick
const AUDIT_REFRESH_DEBOUNCE_MS = 3_000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export class VoiceKeeper extends EventEmitter {
  constructor(client, store, { selfDeaf }) {
    super();
    this.client = client;
    this.store = store;
    this.selfDeaf = selfDeaf;
    this.connections = new Map(); // guildId -> VoiceConnection we currently own
    this.retries = new Map(); // guildId -> { attempt, timer }
    this.recovering = new Set();
    this.auditSnapshots = new Map(); // guildId -> Map(entryId -> count)
    this.auditTimers = new Map();
    this.warnedNoAudit = new Set();
    this.stopped = false;
  }

  anchorOf(guildId) {
    return this.store.guild(guildId).anchor ?? null;
  }

  isConnected(guildId) {
    return this.connections.get(guildId)?.state.status === VoiceConnectionStatus.Ready;
  }

  // Makes `channel` the guarded channel and joins it. Returns true once connected.
  async anchor(channel, { alreadyThere = false } = {}) {
    const guildId = channel.guild.id;
    const state = this.store.guild(guildId);
    const changed = state.anchor?.channelId !== channel.id;
    state.anchor = { channelId: channel.id, since: changed ? Date.now() : state.anchor.since };
    this.store.save();
    if (changed) this.emit('anchorChanged', guildId, channel.id);
    if (alreadyThere) return true;
    this.#cancelRetry(guildId);
    return this.connect(guildId);
  }

  // Forgets the guarded channel (moderator kick, channel deleted).
  release(guildId) {
    const state = this.store.guild(guildId);
    state.anchor = null;
    this.store.save();
    this.#cancelRetry(guildId);
    this.#drop(guildId);
    this.emit('anchorChanged', guildId, null);
  }

  async connect(guildId) {
    const anchor = this.anchorOf(guildId);
    if (!anchor || this.stopped) return false;
    const guild = this.client.guilds.cache.get(guildId);
    if (!guild) return false;
    const channel = guild.channels.cache.get(anchor.channelId);
    if (!channel) {
      console.warn(`[keeper] Guarded channel ${anchor.channelId} no longer exists in ${guild.name}.`);
      this.release(guildId);
      return false;
    }

    const options = { channelId: channel.id, selfDeaf: this.selfDeaf, selfMute: true };
    let connection = this.connections.get(guildId);
    if (connection && connection.state.status !== VoiceConnectionStatus.Destroyed) {
      connection.rejoin(options);
    } else {
      connection = joinVoiceChannel({ ...options, guildId, adapterCreator: guild.voiceAdapterCreator });
      this.connections.set(guildId, connection);
      this.#watch(guildId, connection);
    }

    try {
      await entersState(connection, VoiceConnectionStatus.Ready, READY_TIMEOUT_MS);
      this.retries.delete(guildId);
      console.log(`[keeper] Guarding #${channel.name} in ${guild.name}.`);
      return true;
    } catch (err) {
      if (this.connections.get(guildId) !== connection) return false;
      console.warn(`[keeper] Could not reach #${channel.name} (${err.message}); will retry.`);
      this.#drop(guildId);
      this.#scheduleRetry(guildId);
      return false;
    }
  }

  #watch(guildId, connection) {
    connection.on('error', (err) => console.warn(`[keeper] Voice error in ${guildId}: ${err.message}`));
    connection.on('stateChange', (_old, next) => {
      if (this.connections.get(guildId) !== connection) return; // stale connection
      if (next.status === VoiceConnectionStatus.Disconnected) this.#onDisconnected(guildId, connection);
    });
  }

  async #onDisconnected(guildId, connection) {
    try {
      // Being moved or a voice server swap goes back to signalling on its own.
      await Promise.race([
        entersState(connection, VoiceConnectionStatus.Signalling, 5_000),
        entersState(connection, VoiceConnectionStatus.Connecting, 5_000),
      ]);
    } catch {
      if (this.connections.get(guildId) !== connection) return;
      this.#drop(guildId);
      await this.#onLost(guildId);
    }
  }

  async #onLost(guildId) {
    if (this.stopped || this.recovering.has(guildId) || !this.anchorOf(guildId)) return;
    this.recovering.add(guildId);
    try {
      await sleep(AUDIT_SETTLE_MS);
      const guild = this.client.guilds.cache.get(guildId);
      const forced = guild ? await this.#findForcedDisconnect(guild) : null;
      if (forced) {
        const channelId = this.anchorOf(guildId)?.channelId;
        console.log(`[keeper] Disconnected by a moderator (${forced.executorId}); staying out.`);
        this.release(guildId);
        this.emit('forced', { guildId, channelId, executorId: forced.executorId });
        return;
      }
      this.#scheduleRetry(guildId);
    } finally {
      this.recovering.delete(guildId);
    }
  }

  // Called for every voice state change of the bot itself.
  onOwnVoiceState(oldState, newState) {
    const guildId = newState.guild.id;
    const anchor = this.anchorOf(guildId);
    if (!anchor || !oldState.channelId || !newState.channelId) return;
    if (newState.channelId === anchor.channelId) return;

    // Discord's idle timeout can drop members into the AFK channel: go back home.
    if (newState.channelId === newState.guild.afkChannelId) {
      console.log('[keeper] Sent to the AFK channel; going back.');
      this.connect(guildId);
      return;
    }
    console.log(`[keeper] Moved to #${newState.channel?.name}; adopting it.`);
    this.anchor(newState.channel, { alreadyThere: true });
    this.emit('moved', { guildId, channelId: newState.channelId });
  }

  // Safety net, run every minute: anything not connected and not already
  // being handled gets a reconnect.
  watchdog() {
    for (const guildId of this.client.guilds.cache.keys()) {
      if (!this.anchorOf(guildId) || this.retries.get(guildId)?.timer || this.recovering.has(guildId)) continue;
      const status = this.connections.get(guildId)?.state.status;
      if (!status || status === VoiceConnectionStatus.Destroyed) this.#scheduleRetry(guildId);
    }
  }

  #scheduleRetry(guildId) {
    if (this.stopped || this.retries.get(guildId)?.timer) return;
    const attempt = this.retries.get(guildId)?.attempt ?? 0;
    const delay = RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length - 1)];
    const timer = setTimeout(() => {
      this.retries.set(guildId, { attempt: attempt + 1, timer: null });
      this.connect(guildId);
    }, delay);
    this.retries.set(guildId, { attempt, timer });
  }

  #cancelRetry(guildId) {
    clearTimeout(this.retries.get(guildId)?.timer);
    this.retries.delete(guildId);
  }

  #drop(guildId) {
    const connection = this.connections.get(guildId);
    this.connections.delete(guildId);
    if (connection && connection.state.status !== VoiceConnectionStatus.Destroyed) connection.destroy();
  }

  // ---- audit log ----

  async #fetchDisconnectEntries(guild) {
    if (!guild.members.me?.permissions.has(PermissionFlagsBits.ViewAuditLog)) return null;
    try {
      const logs = await guild.fetchAuditLogs({ type: AuditLogEvent.MemberDisconnect, limit: 10 });
      return [...logs.entries.values()].map((e) => ({
        id: e.id,
        count: Number(e.extra?.count ?? 1),
        createdTimestamp: e.createdTimestamp,
        executorId: e.executorId ?? e.executor?.id ?? null,
      }));
    } catch (err) {
      console.warn(`[keeper] Audit log unavailable in ${guild.name}: ${err.message}`);
      return null;
    }
  }

  async refreshAudit(guild) {
    const entries = await this.#fetchDisconnectEntries(guild);
    if (entries) this.auditSnapshots.set(guild.id, snapshotOf(entries));
  }

  // Someone left a voice channel: they may have been kicked by a moderator,
  // so refresh the snapshot to avoid blaming that kick on the bot later.
  scheduleAuditRefresh(guild) {
    clearTimeout(this.auditTimers.get(guild.id));
    const timer = setTimeout(() => this.refreshAudit(guild), AUDIT_REFRESH_DEBOUNCE_MS);
    timer.unref?.();
    this.auditTimers.set(guild.id, timer);
  }

  async #findForcedDisconnect(guild) {
    const entries = await this.#fetchDisconnectEntries(guild);
    if (!entries) {
      if (!this.warnedNoAudit.has(guild.id)) {
        this.warnedNoAudit.add(guild.id);
        console.warn(`[keeper] No "View Audit Log" permission in ${guild.name}: moderator disconnects cannot be told apart, so I always come back.`);
      }
      return null;
    }
    const hit = findFreshDisconnect(entries, this.auditSnapshots.get(guild.id) ?? new Map());
    this.auditSnapshots.set(guild.id, snapshotOf(entries));
    return hit;
  }

  stop() {
    this.stopped = true;
    for (const guildId of [...this.retries.keys()]) this.#cancelRetry(guildId);
    for (const timer of this.auditTimers.values()) clearTimeout(timer);
    for (const guildId of [...this.connections.keys()]) this.#drop(guildId);
  }
}
