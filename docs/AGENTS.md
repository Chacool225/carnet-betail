# Agents de terrain, codes uniques et boucles confiées

## Qui fait quoi
- **L'autorité** crée les agents (écran « Agents »), définit leurs informations (nom, téléphone, zone, organisation, fonction, notes), leur confie des boucles du stock, peut les désactiver ou leur redonner un mot de passe provisoire.
- **L'agent** voit dans « Boucles » la liste de celles qui lui sont confiées, en touche une, scanne ou saisit le code de l'animal, et l'associe. Hors ligne, l'association part à la reconnexion.
- **L'éleveur** a un code personnel (profil). Il servira à l'agent pour le retrouver (saisie à sa place, pour un éleveur sans smartphone : pas encore construit).

## Codes
- Agent : `AG-XXXXXX`. Éleveur : `EL-XXXXXX`. Donnés par la base à la création du compte (déclencheur), jamais modifiables.
- Alphabet sans caractères ambigus (0/O, 1/I/L) : un code se dicte ou se recopie sans erreur.

## Trace avant / après
Toute modification est gardée dans le journal d'audit avec la valeur avant et la valeur après (`detail.changes`) :
- fiche de l'agent (nom, téléphone, e-mail, zone, organisation, fonction, notes, compte actif ou désactivé) ;
- profil de n'importe quel utilisateur (nom, téléphone, e-mail, zone) ;
- fiche d'un animal (nom, race, sexe, naissance, poids, zone, boucle).
Une modification sans effet (même valeur) ne laisse aucune ligne. Chaque personne voit aussi dans son historique ce qu'un autre a changé sur son compte.

## Règles
- Une boucle confiée à un agent ne peut être posée que par lui (`tag_other_agent`). Une boucle non confiée reste posable par tout agent de la zone.
- Un agent ne change pas sa zone lui-même (`agent_zone_locked`) : c'est l'autorité.
- Un agent désactivé ne se connecte plus (`account_disabled`), ses sessions sont fermées. Les jetons d'accès déjà émis restent valables jusqu'à leur expiration (courte).
- Le mot de passe provisoire n'est montré qu'une fois, à la création ou à la réinitialisation.

## API
`GET/POST /agents`, `GET/PATCH /agents/:id`, `POST /agents/:id/reset-password` (autorité) · `POST /tags/assign`, `POST /tags/release` (autorité) · `GET /tags/mine` (agent) · migration `008_agents.sql`.

## Démo
`pnpm --filter @carnet/api seed:complet -- --reset --yes` : l'agent Soro a 10 boucles confiées et un historique (création, changement de zone et de fonction, attribution).
