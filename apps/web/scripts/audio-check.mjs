// Suivi des enregistrements vocaux.
//   node scripts/audio-check.mjs        -> pour dioula (dyu) et baoulé (bci), liste les phrases déjà enregistrées et celles qui manquent
//   node scripts/audio-check.mjs --csv  -> écrit aussi src/i18n/audio-a-enregistrer.csv (clé ; phrase française ; nom du fichier) à donner au locuteur
// Les fichiers vont dans public/audio/<langue>/<clé>.mp3 (voir MODE-SIMPLE.md).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fr = JSON.parse(readFileSync(join(root, 'src/i18n/fr.json'), 'utf8'));
const keys = Object.keys(fr).filter((k) => k.startsWith('say.') || k.startsWith('sym.') || k.startsWith('toast.'));
for (const lang of ['dyu', 'bci']) {
  const have = keys.filter((k) => existsSync(join(root, 'public/audio', lang, `${k}.mp3`)));
  const miss = keys.filter((k) => !have.includes(k));
  console.log(`\n${lang} : ${have.length}/${keys.length} phrases enregistrées`);
  if (miss.length) console.log('  manquantes : ' + miss.join(', '));
}
if (process.argv.includes('--csv')) {
  const q = (s) => `"${String(s).replace(/"/g, '""')}"`;
  const rows = ['﻿clé;phrase en français;fichier à créer', ...keys.map((k) => [k, fr[k], `${k}.mp3`].map(q).join(';'))];
  writeFileSync(join(root, 'src/i18n/audio-a-enregistrer.csv'), rows.join('\r\n'));
  console.log('\nÉcrit : src/i18n/audio-a-enregistrer.csv (ouvrable dans Excel)');
}
