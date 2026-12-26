# Atelier des langues EN LIGNE

Un petit site à part, que **vous** gérez et que **les traducteurs et les voix** utilisent depuis leur téléphone ou leur ordinateur.

- **Vous (administrateur)** : vous créez les langues, vous générez **un code d'accès par personne et par langue**, vous exportez le travail.
- **Un traducteur / une voix** : il entre son code, il ne voit **que sa langue**. Il lit la phrase en français, écrit la traduction, enregistre sa voix. Tout est sauvegardé au fur et à mesure.
- **Vous récupérez le travail** (un fichier zip) et une commande l'ajoute à votre projet Carnet Bétail.

Ce site ne contient **rien** de l'application (ni comptes, ni animaux, ni base de données) : seulement des textes et des fichiers mp3.

---

## 1. L'essayer chez vous (5 minutes)

Dans le dossier du projet :

```
pnpm --filter @carnet/web atelier:online
```

La fenêtre affiche une adresse (`http://localhost:5181`) et **votre code administrateur** (il change à chaque lancement ; pour le fixer : `$env:ADMIN_CODE="votre-code-long"` avant la commande, dans PowerShell). Ouvrez l'adresse, entrez le code. Vos langues et vos textes actuels (dioula, baoulé) sont déjà là.

Dans l'onglet **Accès**, créez un accès, copiez le code, ouvrez un second navigateur (ou une fenêtre privée) et connectez-vous avec : vous verrez ce que verra le traducteur.

---

## 2. Le mettre en ligne

### D'abord, préparer le dossier à mettre en ligne

```
pnpm --filter @carnet/web atelier:pack
```

Il crée le dossier `atelier-en-ligne` (à la racine du dépôt, à côté de `apps`). Il est **autonome** : il contient l'atelier, le français de référence et vos langues actuelles. Si vous avez reçu ce dossier déjà prêt, passez cette étape.

### Pourquoi il faut un « disque persistant »

Les textes et les voix sont des fichiers. Sur un hébergeur gratuit **sans disque persistant**, ils disparaissent à chaque redémarrage. Exemple vérifié : sur Render, un service gratuit a un système de fichiers « éphémère », sans disque, et s'endort après 15 minutes sans visite ([Render, services gratuits](https://render.com/docs/free)). Les disques persistants y sont réservés aux services payants ([Render, disques](https://render.com/docs/disks)). **Ne mettez donc pas l'atelier sur un service gratuit de ce type.**

### Option A : essai rapide depuis votre ordinateur (gratuit, sans compte)

Pratique pour **tester avec la première personne**. Votre ordinateur doit rester allumé et connecté pendant qu'elle travaille.

1. Installez ffmpeg si ce n'est pas fait (ffmpeg.org), et téléchargez `cloudflared` depuis le site de Cloudflare.
2. Dans le dossier `atelier-en-ligne`, dans PowerShell :
   ```
   $env:ADMIN_CODE="choisissez-un-code-long-et-secret"
   $env:PORT="8080"
   node server.mjs
   ```
3. Dans une seconde fenêtre PowerShell :
   ```
   cloudflared tunnel --url http://localhost:8080
   ```
   Il affiche une adresse en `https://….trycloudflare.com` : c'est le lien à envoyer. Il est en **https**, ce qui est nécessaire pour que le micro fonctionne.

Limites annoncées par Cloudflare : pas de garantie de disponibilité, l'adresse **change à chaque lancement**, et c'est prévu pour des tests ([Cloudflare, Quick Tunnels](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/index.md)). Les codes d'accès, eux, continuent de marcher d'un lancement à l'autre (ils sont dans le dossier `data`).

### Option B : un hébergeur avec disque (durable)

1. Mettez le dossier `atelier-en-ligne` dans un **dépôt GitHub privé** séparé (surtout pas dans celui de l'application).
2. Sur l'hébergeur, créez un service **à partir de ce dépôt** : il reconnaît le `Dockerfile` (il installe ffmpeg).
3. Ajoutez la variable **`ADMIN_CODE`** (12 caractères minimum, longue et secrète ; ne la mettez jamais dans GitHub).
4. Ajoutez un **volume (disque) monté sur `/data`**. C'est là que sont gardés les textes, les voix et les codes.
5. Déployez, ouvrez l'adresse fournie, vérifiez que `/healthz` répond « ok », puis connectez-vous avec le code administrateur.

Les noms exacts des boutons changent selon l'hébergeur ; suivez leur documentation pour « volume » et « variables d'environnement ». Offres relevées le 26 novembre 2026 (à revérifier avant de payer) :

| Hébergeur | Ce qui compte pour nous |
|---|---|
| **Railway** | Plan gratuit : 1 $ d'usage par mois, volume de 0,5 Go, « pour de petites applications qui peuvent dormir ». Plan Hobby : 5 $/mois (dont 5 $ d'usage), volume de 5 Go ([Railway, plans](https://docs.railway.com/pricing/plans)). |
| **Fly.io** | Plan gratuit avec 5 $ d'usage par mois, mais carte bancaire demandée au-delà du crédit de départ de 1 $. Petite machine (256 Mo) : environ 2,19 $/mois ; volume : 0,15 $/Go/mois ([Fly.io, tarifs](https://fly.io/pricing.md)). |
| **Render** | Disque seulement sur service payant : à partir de 7 $/mois, plus 0,25 $/Go/mois de disque ([Render, tarifs](https://render.com/pricing.md)). |

Ordre de grandeur de nos besoins : quelques dizaines de Mo (un traducteur ≈ 165 phrases courtes en mp3). **Un volume de 0,5 à 1 Go suffit largement.** Beaucoup d'hébergeurs demandent une carte bancaire internationale : si vous n'en avez pas, utilisez l'option A.

---

## 3. Travailler avec les traducteurs

1. **Créer la langue** (onglet *Traduire*, à gauche : « Nouvelle langue »). L'abréviation est proposée toute seule.
2. **Créer l'accès** (onglet *Accès*) : nom de la personne + langue. Un code du type `DYU-K7QM-3XRT-9WPA` s'affiche **une seule fois**. Le bouton « Copier le message à envoyer » prépare le message avec le lien et le code. Envoyez-le par WhatsApp.
3. La personne **entre son code**, choisit une phrase, **écrit, enregistre, valide**. Elle peut revenir quand elle veut ; le code est retenu sur son téléphone.
4. Vous suivez l'avancement (textes et voix) dans la liste des langues, et la dernière visite dans *Accès*.
5. Si un code est perdu ou ne doit plus servir : **Révoquer**, puis créez-en un nouveau. Le travail déjà fait est conservé.

### Récupérer le travail et l'ajouter au projet

1. Onglet **Export** → « Télécharger l'export (zip) ». À faire **régulièrement** : c'est aussi votre sauvegarde.
2. Dans PowerShell, depuis `apps\web` :
   ```
   node scripts/importer-atelier.mjs C:\chemin\atelier-export-2026-12-01.zip --simulation
   ```
   La **simulation** n'écrit rien : elle annonce ce qui sera ajouté (textes et voix nouveaux, remplacés, ignorés, avertissements). Puis, pour de bon :
   ```
   node scripts/importer-atelier.mjs C:\chemin\atelier-export-2026-12-01.zip
   ```
3. L'import fait d'abord une **copie de sécurité** dans `ajoutelangue\_corbeille\avant-import-…`. Il ajoute les langues nouvelles, fusionne les textes (les nouveaux s'ajoutent, ceux de la même phrase sont remplacés), copie les voix dans `public\audio\<langue>\` et met à jour `translations.csv`. Importer deux fois le même fichier ne change rien de plus.
4. Relancez l'application (`pnpm dev` ou `pnpm build`) et vérifiez.

### Quand l'application a de nouvelles phrases

Onglet **Export** → « Mettre à jour le français » : choisissez `apps/web/src/i18n/fr.json` de votre projet. L'atelier montre combien de phrases sont ajoutées, modifiées, retirées, et vous demande de confirmer. Les traductions déjà écrites sont gardées ; les nouvelles phrases apparaissent « à traduire ».

---

## 4. Sécurité : ce qui est en place, et ce qui reste à votre charge

**En place** : un code par personne (les codes ne sont jamais stockés en clair) ; chacun est limité à sa langue ; seules vos actions d'administrateur (créer/supprimer une langue, les accès, l'export, le français) exigent votre code ; au bout de 10 essais ratés, l'adresse est bloquée 15 minutes ; rien n'est supprimé pour de bon (voix remplacées, langues supprimées et français remplacé vont dans le dossier `_corbeille` du serveur) ; fichiers audio limités à 25 Mo et convertis par ffmpeg (un fichier qui n'est pas de l'audio est refusé).

**À votre charge**
- Un `ADMIN_CODE` **long et secret**, jamais dans GitHub ni dans un message. Changer `ADMIN_CODE` ne casse pas les codes des traducteurs.
- Un **dépôt GitHub privé** pour le dossier mis en ligne.
- **Exporter régulièrement** (sauvegarde).
- Les traducteurs voient le **français de l'application** : ne mettez rien de confidentiel dans `fr.json`.

---

## 5. La voix est une donnée personnelle : faites signer un accord

Avant d'enregistrer, demandez à chaque personne un accord écrit (même un message WhatsApp conservé). Modèle :

> Moi, [Nom Prénom], j'accepte que ma voix, enregistrée pour [la langue] dans le cadre du projet Carnet Bétail (Team 404), soit utilisée dans l'application Carnet Bétail pour lire des phrases aux éleveurs. Je comprends que ces enregistrements peuvent être diffusés dans l'application, y compris auprès de partenaires du projet. Je peux demander leur retrait en écrivant à [votre e-mail]. [Date] — [Signature ou « Bon pour accord »]

Précisez aussi si la personne est rémunérée ou remerciée. Si Vet'Tronic ou une institution utilise l'application, ils vous demanderont ce document.

## 6. Conseils pour de bonnes voix

- Une pièce calme, le téléphone à une main de la bouche, sans vent ni ventilateur.
- **Une seule personne par langue** quand c'est possible : la voix reste la même d'un écran à l'autre.
- Une phrase par enregistrement, sans « euh » ; on réécoute, et on refait si besoin (« Refaire »).
- Parler comme à un éleveur : clair, pas trop vite.

---

## Ce que cet atelier ne fait pas (encore)

- Pas de **validation par un second relecteur** : n'importe quel texte enregistré est exporté tel quel. Faites relire par une deuxième personne avant de publier (par exemple en lui donnant un accès).
- Pas d'historique des modifications de texte (les voix remplacées, elles, sont gardées de côté).
- Il n'a été testé que sur un ordinateur de test ; le déploiement réel et le micro sur de vrais téléphones sont à vérifier chez vous avec la première personne.
