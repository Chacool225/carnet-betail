# Mode simple : état des 20 améliorations

Légende : ✅ fait et testé · 🟡 fait en partie · 📄 cahier des charges seulement (il manque un compte, un serveur ou une personne).

| # | Amélioration | État | Où |
|---|---|---|---|
| 1 | Images + voix + étapes pour les autres actions | ✅ ajouter un animal, vente, décès, vol, maladie | `src/ui/simple.tsx` (`Wizard`, `Counter`), `pages/animal.tsx`, `pages/animals.tsx` |
| 2 | Bouton voix on/off | ✅ | Profil → Confort → « Voix automatique » |
| 3 | « Mes animaux » en images | ✅ cartes avec pastille verte / grise / rouge | `SimpleAnimalGrid` dans `pages/animals.tsx` |
| 4 | Retour de réussite sans texte | ✅ grand ✔ vert / ✖ rouge + son + vibration | `ToastProvider` dans `ui/kit.tsx` |
| 5 | Erreurs dites à voix haute | ✅ en français (voir limites) | `speakText` dans `lib/voice.ts` |
| 6 | Rappels vocaux | ✅ lus automatiquement après « Bonjour » à l'ouverture (français) + bouton « Écouter mes rappels » | `pages/home.tsx` |
| 7 | Saisie par la voix | 🟡 bouton 🎤 pour le nom, français seulement, si le navigateur le permet | `VoiceInput` |
| 8 | Photo au lieu de texte | ✅ étape facultative 📷 dans l'assistant « maladie » (sans réseau : le cas part, pas la photo) | `SimpleCaseModal` |
| 9 | Chiffres avec repères visuels | ✅ rangée d'icônes sous le compteur | `Counter` |
| 10 | Connexion par code à 4 chiffres | ✅ existait déjà (clavier à gros boutons) | `pages/auth.tsx` |
| 11 | Pictogrammes cohérents | ✅ table unique `PICTO` pour tout le mode simple ; les écrans du mode normal gardent leurs icônes | `lib/picto.ts` |
| 12 | Taille du texte + contraste fort | ✅ | Profil → Confort |
| 13 | Vibration | ✅ | `haptic()` |
| 14 | Économie de données | ✅ les photos ne sont pas téléchargées (fiche animal, marché) ; les réponses JSON ne sont pas allégées | Profil → Confort |
| 15 | Vitesse de la voix | ✅ normale / lente (voix du téléphone et fichiers .mp3) | Profil → Confort |
| 16 | Proche aidant | 📄 (touche à l'API et aux droits d'accès : à décider avant) | |
| 17 | Voix en dioula et baoulé | 🟡 tout est prêt côté code ; il manque les enregistrements | `pnpm --filter @carnet/web audio:check` |
| 18 | SMS / appel automatique | 📄 | |
| 19 | Assistant vocal | 📄 | |
| 20 | Mode agent relais | 📄 (même raison que 16) | |

## Limites à connaître
- Voix du téléphone : seulement en français. En dioula et baoulé, rien n'est lu sans fichier `.mp3` (on ne lit pas du français avec un accent de synthèse). Les messages de réussite ou d'erreur (« Vente enregistrée ») sont des textes français : ils sont lus seulement quand la langue est le français ; dans les autres langues, le grand ✔ ou ✖, le son et la vibration restent.
- La reconnaissance vocale (🎤) dépend du navigateur (bonne sur Chrome Android, absente ou limitée ailleurs) et envoie le son au service de reconnaissance du navigateur. Le bouton n'apparaît que si elle existe.
- La vente en images ne demande ni prix ni acheteur : à compléter depuis l'écran normal.
- Aucun de ces écrans n'a été essayé sur un vrai téléphone ni avec de vrais éleveurs : les pictogrammes et les phrases sont à tester avec eux.
- Les messages de succès des écrans simples (cas signalé, vente, décès, vol, fiche créée) sont des clés `toast.*` : ils se traduisent et peuvent recevoir un enregistrement. Les autres messages de l'app restent en français.

## 17. Enregistrer les voix (dioula, baoulé)
1. `pnpm --filter @carnet/web audio:check -- --csv` écrit `src/i18n/audio-a-enregistrer.csv` : la liste des phrases à faire dire.
2. Le locuteur enregistre chaque phrase (téléphone, pièce calme, une demi-seconde de silence avant et après), puis on convertit en `.mp3`.
3. Nom du fichier = la clé : `public/audio/dyu/say.sick.mp3` (dioula) ou `public/audio/bci/say.sick.mp3` (baoulé).
4. `pnpm --filter @carnet/web audio:check` montre ce qui manque encore.
5. La langue ne s'active dans l'app qu'une fois ses textes traduits (`translations.csv`, voir `src/i18n/LANGUES.md`).

## 8. Photo au lieu de texte (cahier des charges)
Dans l'assistant « maladie », ajouter une étape facultative 📷 qui ouvre l'appareil photo et joint l'image à l'animal avec la route photos existante (`PhotoModal`). À décider avec un vétérinaire : la photo doit-elle déclencher une alerte pour qu'il la regarde ?

## 16. Proche aidant (cahier des charges)
- Table `delegates(owner_id, delegate_id, created_at, expires_at)`.
- L'éleveur génère un code à 6 chiffres valable 24 h ; le proche le saisit, puis agit « au nom de » l'éleveur.
- Chaque action doit être enregistrée dans le journal d'audit avec les deux identités. À valider avec l'autorité : un aidant a-t-il le droit de déclarer un vol ou une vente ?

## 18. SMS / appel automatique (cahier des charges)
- Il faut un fournisseur (par exemple Twilio, Orange SMS API, Africa's Talking) avec une clé API, à mettre dans les variables d'environnement, jamais dans Git.
- Tâche planifiée côté API : pour chaque alerte sanitaire nouvelle, envoyer un SMS aux éleveurs de la zone qui ont activé l'option. Journaliser chaque envoi pour éviter les doublons.
- Appel vocal automatique : même principe avec un fichier audio enregistré dans la langue de l'éleveur.
- Coût à chiffrer avant la démo.

## 19. Assistant vocal (cahier des charges)
Dialogue « Mon veau tousse » → questions fermées en images → conseil prudent + renvoi vers un vétérinaire. À ne construire qu'avec un vétérinaire qui valide les réponses : une mauvaise réponse sur la santé d'un animal a un coût réel. Commencer par un arbre de décision écrit à la main, pas par un modèle de langage libre.

## 20. Mode agent relais (cahier des charges)
Un agent ou un vétérinaire saisit pour un éleveur absent. Il faut le consentement de l'éleveur (code reçu par SMS ou fiche signée), le même journal d'audit que le point 16, et une limite de durée.

## Écrans éleveur en mode simple (partie 3)
Mode simple activé : ces écrans deviennent de grosses cartes (picto, couleur, haut-parleur) — code dans `src/pages/simple-views.tsx` :
- **Alertes** : carte rouge/orange/bleue selon la gravité, picto selon le type, date relative.
- **Historique** : 4 grosses pastilles de filtre, cartes colorées par catégorie.
- **Marché** : deux grosses entrées (demandes, vendre), puis cartes avec photo, prix, zone.
- **Scanner** : gros bouton caméra, fiche en carte, avertissement « volé » lu à voix haute.
- **Messages** : cartes, point bleu si non lu, « Tout est lu ».
- **Envois** : ✔ « Tout est envoyé » ou 🕒 compteur + gros bouton « Envoyer maintenant ».
Voix : phrases fixes (`say.*`) enregistrées en dioula/baoulé ; textes venus des données lus par la voix française (ou phrase enregistrée du type dans une autre langue).
Pas encore en mode simple : fiche animal (lecture), Demandes/négociation, détail d'une annonce.
Test : `pnpm --filter @carnet/web test:simple3`.
