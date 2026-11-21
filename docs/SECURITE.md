# Revue de sécurité

Revue faite en lisant le code (config, authentification, envoi de photos, requêtes SQL, limites de débit, journal). Ce n'est **pas** un test d'intrusion : aucun outil d'attaque n'a été lancé. Un jury technique peut poser ces questions, voici les réponses vérifiées.

## Ce qui est déjà en place
| Sujet | État | Où |
|---|---|---|
| Requêtes SQL | Toutes paramétrées ($1, $2…). Les seules valeurs insérées dans le texte SQL (`LIMIT`, `OFFSET`, sens du tri, colonne de tri) viennent de listes fermées ou d'entiers validés par zod. | `modules/*/service.ts` |
| Mots de passe | Hachés ; blocage du compte après `LOGIN_MAX_ATTEMPTS` essais (15 min). | `lib/passwords.ts`, `lib/lockout.ts` |
| Sessions | Jeton d'accès court (15 min) ; jeton de renouvellement stocké **haché** (SHA-256) ; changement de mot de passe ferme les sessions. | `lib/tokens.ts` |
| Mot de passe oublié | Même réponse que le numéro existe ou non ; code à 6 chiffres, 5 essais max, usage unique. | `modules/auth` |
| Limites de débit | 300 requêtes/minute par adresse, 20/minute sur connexion, inscription et mot de passe oublié. | `app.ts`, `modules/auth/routes.ts` |
| En-têtes HTTP | `@fastify/helmet` ; CORS limité aux adresses de `CORS_ORIGINS`. | `app.ts` |
| Photos | Type vérifié par la **signature du fichier** (pas seulement par le nom), 1,5 Mo max, 10 par fiche, propriétaire seulement. | `modules/photos` |
| Rejeu des requêtes | Clés d'idempotence par utilisateur (une requête rejouée ne crée pas de doublon). | `plugins/idempotency.ts` |
| Export CSV | Cellules commençant par `= + - @` neutralisées (injection de formule Excel). | `lib/csv.ts` |
| Journal d'audit | Table en ajout seul (pas de modification ni suppression). | `migrations/002_append_only.sql` |
| Journaux serveur | Les en-têtes `authorization` et `cookie` sont masqués. | `app.ts` |

## Constats corrigés dans ce lot
1. **`.gitignore` n'ignorait que `.env`.** Les fichiers `.env.prod` (celui de DEPLOY.md) et `apps/api/.env.disabled` pouvaient partir sur GitHub avec leurs secrets. Désormais : tout `.env.*` est ignoré, sauf `.env.example`, ainsi que `backups/` et `*.dump`.
2. **Secret de signature faible accepté.** Seule la longueur (32 caractères) était contrôlée : `aaaa…` ou un secret d'exemple passait. En production, l'API refuse maintenant un secret avec moins de 12 caractères différents ou contenant un mot de modèle (`change`, `secret`, `example`, `password`, `test`…).

## À faire par vous (je ne peux pas le faire à votre place)
- **Changer le `JWT_SECRET`** qui figure dans votre `.env.example` : il ressemblait à une vraie valeur. Générez-en un nouveau (`openssl rand -base64 48`) pour la production. Si le projet a déjà été poussé sur GitHub avec un `.env`, considérez ce secret comme compromis et supprimez-le aussi de l'historique Git.
- **Retirer de Git** les fichiers déjà suivis : `git rm --cached apps/api/.env.disabled` (et tout `.env.*` suivi), puis commit.
- **Comptes de démonstration** : leur mot de passe (`Demo1234!`) est public. Ne les laissez pas sur une base publique.

## Limites connues (à connaître, pas forcément à corriger avant la démo)
- **Photos publiques par adresse.** `GET /photos/:id/file` ne demande pas de connexion (nécessaire pour les annonces). L'identifiant est un UUID aléatoire, donc non devinable, mais quiconque a le lien voit la photo.
- **Photos dans la base.** Elles sont stockées en base64 dans PostgreSQL : simple, mais la base grossit vite. Au-delà de quelques milliers de photos, prévoir un stockage d'objets.
- **Limite de débit en mémoire.** Elle est par processus : avec plusieurs instances de l'API, chacune compte pour elle-même.
- **Jetons dans le navigateur.** Ils sont gardés dans `localStorage` (nécessaire pour le mode hors ligne). Une faille XSS permettrait de les lire : l'application n'insère jamais de HTML venant des utilisateurs, mais c'est le risque classique de ce choix.
- **SMS.** Le code de réinitialisation passe par le webhook `SMS_WEBHOOK_URL`. Sans lui configuré, rien n'est envoyé.
- **Aucun scan automatique des dépendances.** Lancez `pnpm audit` avant la démo.
