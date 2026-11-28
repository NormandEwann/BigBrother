// Entry point: wires Discord events to the keeper (voice) and the stats.
import path from 'node:path';
import {
  ActivityType,
  ChannelType,
  Client,
  Events,
  GatewayIntentBits,
  PermissionFlagsBits,
} from 'discord.js';
import { config } from './config.js';
import { Store } from './store.js';
import { VoiceStats } from './stats.js';
import { VoiceKeeper } from './keeper.js';
import { commandData, handleCommand } from './commands.js';
import { forcedLine, milestoneLine, movedLine, presenceLine, recordLine } from './messages.js';

const TICK_MS = 60_000;
const PRESENCE_EVERY_TICKS = 5;

const store = new Store(path.join(config.dataDir, 'gardien.json'));
const stats = new VoiceStats(store);
const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates] });
const keeper = new VoiceKeeper(client, store, { selfDeaf: config.selfDeaf });
const ctx = { store, stats, keeper };

// ---- announcements in the voice channel's own text chat ----

async function say(guildId, channelId, content) {
  if (!channelId || !store.guild(guildId).announce) return;
  const channel = client.channels.cache.get(channelId);
  if (!channel?.isTextBased()) return;
  const perms = channel.permissionsFor(channel.guild.members.me);
  if (!perms?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages])) return;
  await channel.send({ content, allowedMentions: { parse: [] } })
    .catch((err) => console.warn(`[announce] ${err.message}`));
}

function announceStats(events) {
  for (const e of events) {
    const channelId = keeper.anchorOf(e.guildId)?.channelId;
    if (e.type === 'milestone') say(e.guildId, channelId, milestoneLine(e.userId, e.hours));
    if (e.type === 'record') say(e.guildId, channelId, recordLine(e.userId, e.duration, e.previous));
  }
}

// ---- stats follow the guarded channel ----

function syncStats(guildId) {
  const now = Date.now();
  stats.stopAll(guildId, now);
  const anchor = keeper.anchorOf(guildId);
  const channel = anchor && client.guilds.cache.get(guildId)?.channels.cache.get(anchor.channelId);
  if (!channel) return;
  for (const member of channel.members.values()) {
    if (!member.user.bot) stats.start(guildId, member.id, now);
  }
}

keeper.on('anchorChanged', (guildId) => syncStats(guildId));
keeper.on('moved', ({ guildId, channelId }) => {
  say(guildId, channelId, movedLine());
  updatePresence();
});
keeper.on('forced', ({ guildId, channelId, executorId }) => {
  say(guildId, channelId, forcedLine(executorId));
  updatePresence();
});

// ---- presence: "guards the voice channel for 3 d 4 h" ----

function updatePresence() {
  const anchors = [...client.guilds.cache.keys()].map((id) => keeper.anchorOf(id)).filter(Boolean);
  const since = Math.min(...anchors.map((a) => a.since));
  const state = anchors.length ? presenceLine(since) : '💤 Attend un /join';
  client.user.setPresence({ activities: [{ name: 'custom', type: ActivityType.Custom, state }] });
}

// ---- Discord events ----

client.once(Events.ClientReady, async () => {
  console.log(`[bot] Logged in as ${client.user.tag}.`);

  const targets = config.guildId ? [client.guilds.cache.get(config.guildId)].filter(Boolean) : [];
  for (const data of commandData) {
    // create() upserts one command at a time and never deletes commands of other bots
    // sharing the same application (see the README).
    if (targets.length) await Promise.all(targets.map((g) => g.commands.create(data)));
    else await client.application.commands.create(data);
  }
  console.log(`[bot] ${commandData.length} slash commands registered.`);

  // First start: guard the configured channel until someone decides otherwise.
  if (config.defaultChannelId) {
    const channel = await client.channels.fetch(config.defaultChannelId).catch(() => null);
    if (channel?.type === ChannelType.GuildVoice && store.guild(channel.guild.id).anchor === undefined) {
      await keeper.anchor(channel);
    }
  }

  for (const guild of client.guilds.cache.values()) {
    await keeper.refreshAudit(guild);
    if (keeper.anchorOf(guild.id)) {
      syncStats(guild.id);
      keeper.connect(guild.id);
    }
  }
  updatePresence();

  let ticks = 0;
  setInterval(() => {
    announceStats(stats.tick());
    keeper.watchdog();
    if (++ticks % PRESENCE_EVERY_TICKS === 0) updatePresence();
  }, TICK_MS);
});

client.on(Events.VoiceStateUpdate, (oldState, newState) => {
  const guild = newState.guild;
  if (newState.id === client.user.id) {
    keeper.onOwnVoiceState(oldState, newState);
    return;
  }
  if (oldState.channelId && !newState.channelId) keeper.scheduleAuditRefresh(guild);
  if (newState.member?.user.bot) return;

  const guarded = keeper.anchorOf(guild.id)?.channelId;
  if (!guarded) return;
  const wasIn = oldState.channelId === guarded;
  const isIn = newState.channelId === guarded;
  if (!wasIn && isIn) stats.start(guild.id, newState.id);
  if (wasIn && !isIn) announceStats(stats.stop(guild.id, newState.id));
});

client.on(Events.ChannelDelete, (channel) => {
  if (!channel.guildId || keeper.anchorOf(channel.guildId)?.channelId !== channel.id) return;
  console.log('[bot] Guarded channel deleted; waiting for a new /join.');
  keeper.release(channel.guildId);
  updatePresence();
});

client.on(Events.InteractionCreate, async (interaction) => {
  if (!interaction.isChatInputCommand()) return;
  await handleCommand(interaction, ctx);
  if (interaction.commandName === 'join') updatePresence();
});

// ---- lifecycle ----

function shutdown(signal) {
  console.log(`[bot] ${signal} received, saving and leaving.`);
  stats.tick();
  store.flush();
  keeper.stop();
  client.destroy().finally(() => process.exit(0));
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('unhandledRejection', (err) => console.error('[bot] Unhandled rejection:', err));

client.login(config.token);
