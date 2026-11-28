// Every sentence the bot says (French, Discord markdown).
import { formatDuration } from './format.js';

const pick = (list) => list[Math.floor(Math.random() * list.length)];

export function milestoneLine(userId, hours) {
  if (hours === 1) return `🎉 <@${userId}> vient de passer sa **première heure** dans ce voc. Bienvenue à la maison.`;
  if (hours === 24) return `📅 <@${userId}> a cumulé **24 h** ici. Une journée entière. Respect… ou inquiétude.`;
  if (hours === 1000) return `👑 <@${userId}> : **1000 h** dans ce voc. Tu habites ici maintenant, c'est officiel.`;
  return pick([
    `🎉 <@${userId}> vient de passer **${hours} h** dans ce voc. La chaise a pris sa forme.`,
    `⏱️ **${hours} h** de voc pour <@${userId}>. Pense à boire de l'eau.`,
    `🏅 <@${userId}> atteint **${hours} h** ici. Je compte tout, c'est mon métier.`,
    `📈 <@${userId}> passe le cap des **${hours} h**. Le voc te remercie pour ta fidélité.`,
  ]);
}

export function recordLine(userId, duration, previous) {
  const old = previous
    ? ` Ancien record : <@${previous.userId}>, ${formatDuration(previous.duration)}.`
    : '';
  return `🏆 **Nouveau record** de la plus longue session : <@${userId}> est resté **${formatDuration(duration)}** d'affilée.${old}`;
}

export function forcedLine(executorId) {
  const who = executorId ? `<@${executorId}>` : "Quelqu'un";
  return `🔌 ${who} m'a débranché. Je reste dehors jusqu'au prochain \`/join\`.`;
}

export function movedLine() {
  return pick([
    "📦 On m'a déménagé ici. D'accord, c'est chez moi maintenant.",
    '📦 Nouveau salon, même mission : je ne bouge plus d\'ici.',
  ]);
}

export function presenceLine(since, now = Date.now()) {
  return `🔒 Garde le voc depuis ${formatDuration(now - since)}`;
}

export const replies = {
  joined: (channelId) => pick([
    `🔒 Je m'installe dans <#${channelId}>. Je ne bougerai plus.`,
    `🔒 <#${channelId}> est sous ma garde. Personne n'éteint la lumière.`,
  ]),
  retrying: (channelId) => `⏳ <#${channelId}> est noté, mais Discord traîne. Je réessaie tout seul jusqu'à y arriver.`,
  already: (channelId) => `Je suis déjà dans <#${channelId}>. Je ne bouge pas, promis.`,
  notInVoice: "Rejoins d'abord un salon vocal (ou choisis-en un avec l'option `salon`), puis refais `/join`.",
  notVoice: 'Je ne garde que les salons vocaux classiques.',
  notAllowedToMove: (channelId) => `Je garde déjà <#${channelId}>. Seul quelqu'un qui peut déplacer des membres peut m'envoyer ailleurs.`,
  missingPerms: (channelId) => `Je n'ai pas le droit d'entrer dans <#${channelId}> (il me faut « Voir le salon » et « Se connecter »).`,
  full: (channelId) => `<#${channelId}> est plein. Libère une place ou donne-moi la permission « Déplacer des membres ».`,
  announceOn: '📣 Annonces activées : paliers d\'heures et records seront annoncés dans le chat du voc.',
  announceOff: '🔕 Annonces coupées. Je compte toujours, mais en silence.',
  noStats: "Personne n'a encore de temps compté dans le voc gardé.",
};
