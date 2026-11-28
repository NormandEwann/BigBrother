// Reads the environment once and exposes a validated config object.

function required(name) {
  const value = process.env[name]?.trim();
  if (!value) {
    console.error(`[config] Missing environment variable ${name} (see .env.example).`);
    process.exit(1);
  }
  return value;
}

export const config = {
  token: required('DISCORD_BOT_TOKEN'),
  // Optional: register slash commands on this guild only (instant update).
  guildId: process.env.DISCORD_GUILD_ID?.trim() || null,
  // Optional: voice channel to guard on first start, before anyone uses /join.
  defaultChannelId: process.env.VOICE_CHANNEL_ID?.trim() || null,
  // Deafened by default: the bot never listens to anyone.
  selfDeaf: process.env.SELF_DEAF?.trim().toLowerCase() !== 'false',
  dataDir: process.env.DATA_DIR?.trim() || './data',
};
