# Boucles RFID : stock, attribution par un agent, hors-ligne

## Qui fait quoi
| Qui | Ce qu'il fait | Où |
|---|---|---|
| Autorité | Génère un stock (1 à 1 000 à la fois), importe une liste (ex. celle de Vet'Tronic), télécharge en CSV, suit les boucles libres et attribuées | menu **Boucles** |
| Agent de terrain | Scanne le QR de l'animal (ou saisit son code), saisit le numéro de la boucle, l'associe | menu **Boucles** |
| Éleveur | Ne saisit plus de boucle : le champ RFID reste vide à la création | — |

## Règles
- Une boucle n'est associée qu'à un animal **individuel et actif** de la zone de l'agent. Un lot n'a pas de boucle.
- Si l'animal a déjà une boucle : l'agent voit son carnet de santé, rien ne change.
- **Aucune dissociation** : la base refuse de détacher ou de supprimer une boucle associée (déclencheur `rfid_tags_guard`).
- Le numéro doit être **dans le stock** (sinon `tag_unknown`) et libre (sinon `tag_used`).
- Les numéros générés commencent par **999** (code « essais » de la norme ISO 11784) : numéros de test ou internes, pas des numéros nationaux. Pour de vrais numéros, importer la liste officielle.
- Plafond : 1 000 à la génération, 5 000 à l'import, 20 000 boucles libres en tout.
- Un éleveur ne peut pas s'attribuer lui-même un numéro du stock (`rfid_reserved`).

## Hors-ligne
L'attribution passe par la file d'envoi (`tag.attach`). Sans réseau, le téléphone garde l'opération et l'envoie au retour du réseau. Si deux agents utilisent la même boucle hors-ligne, le second est refusé à la synchronisation (visible dans la file des envois refusés). Limite actuelle : hors-ligne, l'animal et la boucle ne sont vérifiés qu'à l'envoi (le stock n'est pas copié sur le téléphone).

## API
`GET /tags`, `GET /tags/summary`, `GET /tags/export.csv` (autorité) · `POST /tags/generate`, `POST /tags/import` (autorité) · `POST /tags/attach` (agent) · `GET /animals/rfid-check?rfid=` · `POST /sync` avec `type: "tag.attach"`.

## Mise en route
1. Appliquer la migration `007_boucles.sql` (démarrage de l'API).
2. Recharger le jeu de démo : `pnpm --filter @carnet/api seed:complet -- --reset --yes` (30 boucles libres, compte agent Soro, zone Korhogo, mot de passe `Demo1234!`).

## Espèces ajoutées
Équidés (cheval, âne), chiens, chats : toujours gérés animal par animal.
