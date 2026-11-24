// Outils de traduction. Les langues viennent de ajoutelangue/langues.txt (voir ajoutelangue/LISEZ-MOI.txt).
//   node scripts/i18n.mjs export   -> met à jour src/i18n/translations.csv (clé ; français ; une colonne par langue), sans effacer ce qui y est déjà
//   node scripts/i18n.mjs import   -> relit translations.csv et met à jour le fichier de chaque langue (les cases vides sont ignorées)
//   node scripts/i18n.mjs check    -> affiche l'avancement de chaque langue
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { columnOf, csvPath, i18nDir, parseCsv, readJson, readLangues, syncLangues, writeCsv } from './langues.mjs';

const cmd = process.argv[2];
const { langs } = readLangues();
if (!langs.length) { console.log('Aucune langue dans ajoutelangue/langues.txt'); process.exit(1); }
if (cmd === 'export') {
  syncLangues({ quiet: true }); writeCsv(langs);
  console.log(`${Object.keys(readJson('fr.json')).length} phrases dans src/i18n/translations.csv (${langs.map((l) => l.label).join(', ')})`);
} else if (cmd === 'import') {
  syncLangues({ quiet: true });
  const fr = readJson('fr.json'), rows = parseCsv(readFileSync(csvPath, 'utf8').replace(/^\uFEFF/, ''));
  const header = rows[0] ?? [], body = rows.slice(1), parts = []; let unknown = 0;
  for (const [k] of body) if (!(k in fr)) unknown++;
  for (const l of langs) {
    const c = columnOf(header, l);
    if (c < 0) { console.warn(`⚠ colonne « ${l.label.toLowerCase()} » absente de translations.csv : ${l.label} non modifié`); continue; }
    const dict = {};
    for (const r of body) if (r[0] in fr && (r[c] ?? '').trim()) dict[r[0]] = r[c].trim();
    writeFileSync(join(i18nDir, `${l.code}.json`), JSON.stringify(dict, null, 1) + '\n');
    parts.push(`${l.label.toLowerCase()} : ${Object.keys(dict).length}`);
  }
  console.log(parts.join(' · ') + (unknown ? ` · ${unknown} clé(s) inconnue(s) ignorée(s)` : ''));
} else if (cmd === 'check') {
  const fr = readJson('fr.json'), total = Object.keys(fr).length;
  for (const l of langs) {
    const d = readJson(`${l.code}.json`), done = Object.keys(fr).filter((k) => (d[k] ?? '').trim()).length;
    console.log(`${l.label.toLowerCase()} (${l.code}) : ${done}/${total} (${Math.round((done * 100) / total)} %)`);
  }
} else { console.log('Usage : node scripts/i18n.mjs export | import | check'); process.exit(1); }
