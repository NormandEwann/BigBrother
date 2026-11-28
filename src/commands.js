// Slash commands. There is deliberately NO /quit or /leave: only a moderator
// can kick the bot out, with Discord's own "Disconnect" action.
import {
  ChannelType,
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from 'discord.js';
import { formatDuration } from './format.js';
import { replies } from './messages.js';

const NO_PINGS = { parse: [] };
const MEDALS = ['🥇', '🥈', '🥉'];

export const commandData = [
  new SlashCommandBuilder()
    .setName('join')
    .setDescription('Le bot rejoint ton salon vocal et le garde ouvert pour toujours.')
    .setContexts(InteractionContextType.Guild)
    .addChannelOption((o) => o
      .setName('salon')
      .setDescription('Salon vocal à garder (par défaut : celui où tu es)')
      .addChannelTypes(ChannelType.GuildVoice)),
  new SlashCommandBuilder()
    .setName('temps')
    .setDescription('Temps passé dans le voc gardé.')
    .setContexts(InteractionContextType.Guild)
    .addUserOption((o) => o.setName('membre').setDescription('Quelqu\'un d\'autre que toi')),
  new SlashCommandBuilder()
    .setName('classement')
    .setDescription('Le top 10 des plus gros squatteurs du voc gardé.')
    .setContexts(InteractionContextType.Guild),
  new SlashCommandBuilder()
    .setName('annonces')
    .setDescription('Active ou coupe les annonces (paliers d\'heures, records) dans le chat du voc.')
    .setContexts(InteractionContextType.Guild)
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addBooleanOption((o) => o.setName('actif').setDescription('Oui ou non').setRequired(true)),
].map((builder) => builder.toJSON());

const ephemeral = (interaction, content) =>
  interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: NO_PINGS });

async function join(interaction, { keeper }) {
  const { guild, member } = interaction;
  const picked = interaction.options.getChannel('salon');
  const target = picked ? guild.channels.cache.get(picked.id) : member.voice?.channel;
  if (!target) return ephemeral(interaction, replies.notInVoice);
  if (target.type !== ChannelType.GuildVoice) return ephemeral(interaction, replies.notVoice);

  const anchor = keeper.anchorOf(guild.id);
  if (anchor?.channelId === target.id && keeper.isConnected(guild.id)) {
    return ephemeral(interaction, replies.already(target.id));
  }
  if (anchor && anchor.channelId !== target.id && !member.permissions.has(PermissionFlagsBits.MoveMembers)) {
    return ephemeral(interaction, replies.notAllowedToMove(anchor.channelId));
  }
  const perms = target.permissionsFor(guild.members.me);
  if (!perms?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect])) {
    return ephemeral(interaction, replies.missingPerms(target.id));
  }
  if (target.full && !perms.has(PermissionFlagsBits.MoveMembers)) {
    return ephemeral(interaction, replies.full(target.id));
  }

  await interaction.deferReply();
  const ok = await keeper.anchor(target);
  await interaction.editReply({
    content: ok ? replies.joined(target.id) : replies.retrying(target.id),
    allowedMentions: NO_PINGS,
  });
}

async function temps(interaction, { stats, keeper }) {
  const user = interaction.options.getUser('membre') ?? interaction.user;
  const now = Date.now();
  const s = stats.summary(interaction.guildId, user.id, now);
  if (s.total === 0) return ephemeral(interaction, `<@${user.id}> n'a encore aucune minute comptée dans le voc gardé.`);

  const rank = stats.rank(interaction.guildId, user.id, now);
  const channelId = keeper.anchorOf(interaction.guildId)?.channelId;
  const where = channelId ? ` dans <#${channelId}>` : '';
  const lines = [
    `⏱️ <@${user.id}> : **${formatDuration(s.total)}**${where}${rank ? ` (#${rank})` : ''}`,
    `${s.sessions} session${s.sessions > 1 ? 's' : ''} · plus longue : ${formatDuration(s.longest)}`,
  ];
  if (s.current !== null) lines.push(`🟢 En ce moment depuis ${formatDuration(s.current)}`);
  return interaction.reply({ content: lines.join('\n'), allowedMentions: NO_PINGS });
}

async function classement(interaction, { stats, store }) {
  const top = stats.leaderboard(interaction.guildId);
  if (!top.length) return ephemeral(interaction, replies.noStats);
  const rows = top.map((row, i) => `${MEDALS[i] ?? `**${i + 1}.**`} <@${row.userId}> : ${formatDuration(row.total)}`);
  const record = store.guild(interaction.guildId).record;
  if (record) rows.push('', `🏆 Record de session : <@${record.userId}>, ${formatDuration(record.duration)} d'affilée`);
  return interaction.reply({ content: ['**Classement du voc gardé**', ...rows].join('\n'), allowedMentions: NO_PINGS });
}

async function annonces(interaction, { store }) {
  const on = interaction.options.getBoolean('actif', true);
  store.guild(interaction.guildId).announce = on;
  store.save();
  return ephemeral(interaction, on ? replies.announceOn : replies.announceOff);
}

const handlers = { join, temps, classement, annonces };

export async function handleCommand(interaction, ctx) {
  const handler = handlers[interaction.commandName];
  if (!handler || !interaction.inCachedGuild()) return;
  try {
    await handler(interaction, ctx);
  } catch (err) {
    console.error(`[commands] /${interaction.commandName} failed:`, err);
    const content = 'Oups, quelque chose a planté de mon côté.';
    if (interaction.deferred || interaction.replied) await interaction.editReply({ content }).catch(() => {});
    else await ephemeral(interaction, content).catch(() => {});
  }
}
