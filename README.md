# Carnet de santé numérique du bétail — backend

Hackathon SELAB 2026, thématique 1. Monorepo pnpm. Ce dépôt contient le backend complet, en 5 lots (voir `docs/BACKEND_LOTS.md`).

## Démarrer

```bash
pnpm install
cp apps/api/.env.example apps/api/.env   
pnpm --filter @carnet/api test           
pnpm --filter @carnet/api migrate        
pnpm --filter @carnet/api seed           # comptes de démonstration (jeu minimal)
pnpm --filter @carnet/api seed:complet  
pnpm dev:api                             # http://localhost:3001
pnpm --filter @carnet/web dev
pnpm --filter @carnet/web studio         # http://localhost:5180 page de langue(Nouveaux enregistrements : après en avoir ajouté avec l'atelier, relance pnpm --filter @carnet/web dev ou build)
(pnpm --filter @carnet/web i18n:export
>> pnpm --filter @carnet/web studio)
(recharge)
pnpm --filter @carnet/web i18n:import

expect(n).toBe(Nomb.migrations );
dans apps\web (losque je veux importe (atelier-langues))(
    dir scripts\importer-atelier.mjs
    node scripts/importer-atelier.mjs C:\Users\traor\Downloads\atelier-export-2026-11-27.zip --simulation
    node scripts/importer-atelier.mjs C:\Users\traor\Downloads\atelier-export-2026-11-27.zip
)
```

Sans `DATABASE_URL`, l'API utilise PGlite (un vrai PostgreSQL en WebAssembly, données dans `.data/pglite`). Avec Docker : `docker compose up -d`, puis `DATABASE_URL=postgres://carnet:carnet@localhost:5432/carnet`.

## Comptes de démonstration (fictifs)

Mot de passe de tous : `Demo1234!`

| Rôle | Téléphone | Code (mode simple) |
|---|---|---|
| Éleveur | 07 12 34 56 78 | 1234 |
| Éleveur | 07 23 45 67 89 | 4321 |
| Vétérinaire (vérifié) | 05 01 02 03 04 | — |
| Agent | 01 02 03 04 05 | — |
| Autorité | 05 05 05 05 05 | — |

## Routes du lot 5

- Synchronisation : `POST /sync` (100 opérations au plus, rejouables par `clientId`) · `GET /sync/pull?since=`
- Indicateurs : `GET /stats/overview` · `GET /stats/zones` (autorité et agents)
- Exports : `GET /export/animals.csv` · `GET /export/cases.csv`
- Déploiement : `Dockerfile`, `docker-compose.prod.yml`, `scripts/backup.sh`, `scripts/restore.sh`, voir `docs/DEPLOY.md`

## Routes du lot 4

- Mouvements : `GET /animals/:id/flows` · `POST /animals/:id/sale|slaughter|transfer|theft|recovery`
- Marché : `POST|DELETE /animals/:id/listing` · `GET /market`
- Alertes : `GET /alerts` · `PATCH /alerts/:id/handle` · `GET /agent/overview`

Alertes créées automatiquement : vol déclaré (haute), maladie à déclaration obligatoire (haute), foyer suspect (3 élevages de la même zone, même maladie, 14 jours : moyenne), forte mortalité d'un lot (20 % ou plus d'un lot de 10 têtes ou plus : moyenne).

## Routes du lot 3

- Accès vétérinaire : `POST /access/scan` · `GET /access` · `GET|POST /animals/:id/access` · `DELETE /animals/:id/access/:vetId`
- Santé : `GET|POST /animals/:id/health-events` · `GET /animals/:id/health-summary` · `GET /reminders?days=` · `POST /animals/:id/mortality` · `GET|POST /animals/:id/cases` · `PATCH /cases/:caseId`

Un accès vétérinaire dure 30 jours et se prolonge à chaque scan ou soin ; seuls les vétérinaires dont le numéro d'ordre est vérifié (par l'autorité) en obtiennent. L'historique de santé est en ajout seul : une erreur se corrige par un nouvel acte. La liste des maladies à déclaration obligatoire (`src/lib/diseases.ts`) est une liste de travail à faire valider par un vétérinaire.

## Routes du lot 2

`GET|POST /animals` · `GET /animals/lookup?code=|rfid=` · `GET|PATCH /animals/:id` · `POST /animals/:id/photos` · `DELETE /animals/:id/photos/:photoId`

Code public : `CI-BOV-00431` (BOV, OVI, CAP, POR, VOL, LAP, POI). Bovin, ovin, caprin : animal seul ; volaille, lapin, poisson : lot ; porcin : les deux. Les photos s'enregistrent par adresse (https:// ou /uploads/) : l'envoi de fichier n'est pas encore branché. Le statut d'un animal ne se change pas ici : il change par les mouvements du lot 4.

## Routes du lot 1

`GET /health` · `GET /zones` · `POST /auth/register` · `POST /auth/login` · `POST /auth/pin-login` · `POST /auth/refresh` · `POST /auth/logout` · `POST /auth/change-password` · `POST /auth/pin` · `GET|PATCH /me` · `GET /vets` · `POST /vets/:id/verify` · `GET /openapi.yaml`

Contrat complet : `packages/contract/openapi.yaml`.

## Choix de sécurité

- Mots de passe et codes : scrypt avec sel (module `node:crypto`). Le cahier prévoyait argon2 ; scrypt évite une dépendance native.
- Un code à 4 chiffres se devine vite : il est protégé par le verrouillage (5 échecs → 15 minutes), il ne sert qu'à la connexion des éleveurs, et le débit des routes d'authentification est limité.
- Jetons d'accès de 15 minutes ; jeton de renouvellement à usage unique, stocké sous forme d'empreinte ; sa réutilisation révoque toute la session.
- Réponse identique pour « compte inconnu » et « mauvais mot de passe », avec un calcul factice pour égaliser le temps de réponse.
- Historique (`health_events`, `flows`, `transfers`, `audit_log`) protégé par des déclencheurs SQL : ni modification ni suppression.

## Limites connues

- Aucun fichier de verrouillage des dépendances n'est fourni : les versions sont des fourchettes. Lancez `pnpm install` puis versionnez `pnpm-lock.yaml`.
- Les lots 1 à 5 (y compris l'image Docker) n'ont pas pu être exécutés dans l'environnement où il a été écrit (registre de paquets inaccessible). Le premier `pnpm test` est la vraie vérification.


## Interface web
Voir `apps/web/README.md` (React 19, hors-ligne via `/sync`, mode simple, tests Chromium).
