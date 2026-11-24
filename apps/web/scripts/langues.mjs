// Ajout de langues sans toucher au code.
//   Vous écrivez « Nom;abréviation » dans ajoutelangue/langues.txt, puis :  node scripts/langues.mjs   (pnpm langue:sync)
// Le script, pour chaque langue :
//   - crée src/i18n/<abréviation>.json si besoin ;
//   - crée public/audio/<abréviation>/ (les enregistrements y vont : <clé>.mp3) ;
//   - copie dans public/audio/<abréviation>/ les .mp3 déposés dans ajoutelangue/<abréviation>/ ;
//   - ajoute la colonne dans src/i18n/translations.csv sans rien perdre de ce qui y est déjà ;
//   - écrit src/i18n/langues.gen.ts, que l'application lit (ne pas le modifier à la main).
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = join(dirname(fileURLToPath(import.meta.url)), '..');
export const i18nDir = join(root, 'src/i18n');
const dropDir = join(root, 'ajoutelangue');
export const csvPath = join(i18nDir, 'translations.csv');
const q = (s) => `"${String(s ?? '').replace(/"/g, '""')}"`;
const writeIfChanged = (file, text) => { if (!existsSync(file) || readFileSync(file, 'utf8') !== text) { writeFileSync(file, text); return true; } return false; };

/** Lit ajoutelangue/langues.txt. Accepte « Dioula;dyu », « Dioula,dyu », « Dioula dyu » ou « Dioula : dyu ». */
export function readLangues() {
  const file = join(dropDir, 'langues.txt');
  if (!existsSync(file)) return { langs: [], errors: [`Fichier introuvable : ${file}`] };
  const langs = [], errors = [], seen = new Set(['fr']);
  readFileSync(file, 'utf8').replace(/^﻿/, '').split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line || line.startsWith('#')) return;
    const m = /^(.+?)\s*[;,:\t]\s*([A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})?)$/.exec(line) ?? /^(.+?)\s+([A-Za-z]{2,3})$/.exec(line);
    if (!m) { errors.push(`Ligne ${i + 1} ignorée : « ${line} » (attendu : Nom;abréviation, par exemple Dioula;dyu)`); return; }
    const label = m[1].trim(), code = m[2].toLowerCase();
    if (code === 'fr') { errors.push(`Ligne ${i + 1} ignorée : « fr » est la langue de référence, déjà présente.`); return; }
    if (seen.has(code)) { errors.push(`Ligne ${i + 1} ignorée : l'abréviation « ${code} » est déjà utilisée.`); return; }
    seen.add(code); langs.push({ code, label });
  });
  return { langs, errors };
}

export const readJson = (f) => JSON.parse(readFileSync(join(i18nDir, f), 'utf8'));
export function parseCsv(text) {
  const rows = []; let row = [], cell = '', inq = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inq) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') inq = false; else cell += c; }
    else if (c === '"') inq = true;
    else if (c === ';' || c === '\t') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim()));
}

/** Colonne du CSV d'une langue : repérée par son nom (« dioula ») ou son abréviation (« dyu »), sans tenir compte des majuscules. */
export function columnOf(header, lang) {
  const h = header.map((x) => x.replace(/^﻿/, '').trim().toLowerCase());
  const i = h.findIndex((x) => x === lang.label.toLowerCase() || x === lang.code || x === `${lang.label.toLowerCase()} (${lang.code})`);
  return i >= 2 ? i : -1;
}

/** Écrit translations.csv : une colonne par langue, valeurs du CSV existant conservées, sinon celles du fichier JSON. */
export function writeCsv(langs) {
  const fr = readJson('fr.json');
  const old = new Map();
  if (existsSync(csvPath)) {
    const rows = parseCsv(readFileSync(csvPath, 'utf8').replace(/^﻿/, ''));
    const cols = langs.map((l) => columnOf(rows[0] ?? [], l));
    for (const r of rows.slice(1)) old.set(r[0], cols.map((c) => (c >= 0 ? (r[c] ?? '').trim() : '')));
  }
  const dicts = langs.map((l) => (existsSync(join(i18nDir, `${l.code}.json`)) ? readJson(`${l.code}.json`) : {}));
  const lines = [['clé', 'français', ...langs.map((l) => l.label.toLowerCase())].join(';'),
    ...Object.keys(fr).map((k) => [q(k), q(fr[k]), ...langs.map((_, i) => q(old.get(k)?.[i] || dicts[i][k] || ''))].join(';'))];
  return writeIfChanged(csvPath, '﻿' + lines.join('\r\n') + '\r\n');
}

export function syncLangues({ quiet = false } = {}) {
  const { langs, errors } = readLangues();
  const log = (m) => { if (!quiet) console.log(m); };
  errors.forEach((e) => console.warn('⚠ ' + e));
  mkdirSync(join(root, 'public/audio'), { recursive: true });
  for (const l of langs) {
    const jf = join(i18nDir, `${l.code}.json`);
    if (!existsSync(jf)) { writeFileSync(jf, '{}\n'); log(`+ ${l.label} (${l.code}) : fichier de langue créé`); }
    const out = join(root, 'public/audio', l.code);
    if (!existsSync(out)) { mkdirSync(out, { recursive: true }); writeFileSync(join(out, '.gitkeep'), ''); log(`+ ${l.label} (${l.code}) : dossier audio créé (public/audio/${l.code})`); }
    const drop = join(dropDir, l.code);
    if (existsSync(drop)) {
      const keys = new Set(Object.keys(readJson('fr.json')));
      let copied = 0; const unknown = [], wrongFormat = [];
      for (const f of readdirSync(drop)) {
        if (f.startsWith('.')) continue;
        if (!/\.mp3$/i.test(f)) { wrongFormat.push(f); continue; }
        const name = f.replace(/\.mp3$/i, '');
        if (!keys.has(name)) { unknown.push(f); continue; }
        copyFileSync(join(drop, f), join(out, `${name}.mp3`)); copied++;
      }
      if (copied) log(`+ ${l.label} (${l.code}) : ${copied} enregistrement(s) copié(s) dans public/audio/${l.code}`);
      if (unknown.length) console.warn(`⚠ ${l.code} : nom(s) qui ne correspondent à aucune clé, ignoré(s) : ${unknown.slice(0, 5).join(', ')}${unknown.length > 5 ? '…' : ''}`);
      if (wrongFormat.length) console.warn(`⚠ ${l.code} : seul le format .mp3 est lu par l'application, ignoré(s) : ${wrongFormat.slice(0, 5).join(', ')}${wrongFormat.length > 5 ? '…' : ''}`);
    }
  }
  const ids = langs.map((_, i) => `d${i}`);
  const gen = `// Généré par \`pnpm --filter @carnet/web langue:sync\` à partir de ajoutelangue/langues.txt. Ne pas modifier à la main.
${langs.map((l, i) => `import ${ids[i]} from './${l.code}.json';`).join('\n')}

export const EXTRA_DICTS: Record<string, Record<string, string>> = {${langs.map((l, i) => ` ${JSON.stringify(l.code)}: ${ids[i]} as Record<string, string>,`).join('')} };
export const EXTRA_LANGS: { code: string; label: string; htmlLang: string }[] = [
${langs.map((l) => `  { code: ${JSON.stringify(l.code)}, label: ${JSON.stringify(l.label)}, htmlLang: ${JSON.stringify(l.code)} },`).join('\n')}
];
`;
  if (writeIfChanged(join(i18nDir, 'langues.gen.ts'), gen)) log('langues.gen.ts mis à jour');
  if (writeCsv(langs)) log('translations.csv mis à jour');
  return langs;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const langs = syncLangues({ quiet: process.argv.includes('--quiet') });
  console.log(`Langues : français${langs.map((l) => `, ${l.label} (${l.code})`).join('')}`);
}
