# Gardien Vocal

Un bot Discord qui s'installe dans un salon vocal et **n'en part plus jamais** : le salon reste ouvert 24 h/24. En bonus, il compte le temps que chacun passe dans ce voc et fait un peu d'animation.

## Commandes

| Commande | Qui | Effet |
|---|---|---|
| `/join [salon]` | tout le monde | Le bot rejoint ton salon vocal (ou celui choisi) et le garde. S'il garde déjà un autre salon, seuls ceux qui ont « Déplacer des membres » peuvent l'envoyer ailleurs. |
| `/temps [membre]` | tout le monde | Temps cumulé dans le voc gardé, nombre de sessions, plus longue session, rang. |
| `/classement` | tout le monde | Top 10 des plus gros squatteurs + record de la plus longue session. |
| `/annonces actif:oui/non` | « Gérer le serveur » | Active ou coupe les annonces dans le chat du voc. |

Il n'y a **pas de `/quit`**, et il n'y en aura jamais.

## Comment il reste connecté

- **Coupure réseau, souci Discord, redémarrage, redéploiement Coolify** : il revient tout seul (nouvel essai après 2 s, 5 s, 15 s, 30 s, puis toutes les minutes). Le salon gardé est enregistré dans `data/gardien.json`, donc il le retrouve après un redémarrage.
- **Un modérateur le déconnecte** (clic droit → Déconnecter) : il le voit dans le journal d'audit, **reste dehors** et le dit dans le chat du voc. Un `/join` le rappelle. Sans la permission « Voir les logs du serveur », il ne peut pas faire la différence et revient toujours.
- **Un modérateur le déplace** dans un autre salon : il adopte ce nouveau salon.
- **Envoyé dans le salon AFK** par l'inactivité de Discord : il retourne dans son salon.
- **Salon supprimé** : il attend un nouveau `/join`.

Il est muet et sourd (`SELF_DEAF`) : il n'écoute personne et ne joue aucun son.

## Le côté fun

- **Compteur d'heures** de chaque membre dans le voc gardé (les bots ne comptent pas).
- **Paliers** annoncés dans le chat du voc : 1 h, 5 h, 10 h, 24 h, 50 h, 100 h, 250 h, 500 h, 1000 h.
- **Record** de la plus longue session d'affilée (10 min minimum), annoncé quand il tombe.
- **Statut** du bot : « 🔒 Garde le voc depuis 3 j 4 h ».

Les annonces ne mentionnent personne (pas de notification).

## Configurer l'application Discord

1. https://discord.com/developers/applications → **New Application** (une application à part, voir plus bas).
2. Onglet **Bot** → **Reset Token** → c'est `DISCORD_BOT_TOKEN`. Aucun « Privileged Intent » n'est nécessaire.
3. Onglet **OAuth2 → URL Generator** : scopes `bot` + `applications.commands`, permissions :
   - Voir les salons, Se connecter, Envoyer des messages (annonces dans le chat du voc) ;
   - **Voir les logs du serveur** (pour respecter les déconnexions par un modérateur) ;
   - facultatif : Déplacer des membres (pour entrer dans un salon plein).

   Ou directement : `https://discord.com/oauth2/authorize?client_id=<APPLICATION_ID>&scope=bot+applications.commands&permissions=1051776` (ajoute `16777216` au nombre, soit `17828992`, pour « Déplacer des membres »).

**Token partagé** : mieux vaut une application Discord dédiée. Le bot enregistre ses commandes une par une et n'efface jamais celles d'un autre bot, mais StudyGroup, lui, les enregistre en bloc et effacerait `/join`, `/temps`… à chaque redémarrage s'ils partageaient le même token.

## Variables d'environnement

Voir `.env.example` : `DISCORD_BOT_TOKEN` (obligatoire), `DISCORD_GUILD_ID`, `VOICE_CHANNEL_ID`, `SELF_DEAF`.

## En local

```bash
npm install
cp .env.example .env   # puis remplir DISCORD_BOT_TOKEN
npm start
npm test               # tests de la logique (sans Discord)
```

Node.js 22.12 ou plus récent.

## Déploiement sur Coolify

1. Pousser le dépôt sur GitHub.
2. Coolify → **New Resource → Docker Compose**, pointer vers ce dépôt (branche `main`). Coolify lit `docker-compose.yml`.
3. Renseigner les variables d'environnement dans Coolify (au moins `DISCORD_BOT_TOKEN`).
4. Pas de port ni de health check à configurer : le bot ne sert aucune page web.
5. Déployer. Le volume `gardien-data` garde le salon et les heures d'un déploiement à l'autre.

Les logs du conteneur disent ce qu'il fait (`Guarding #salon…`, reconnexions, déconnexion par un modérateur).
