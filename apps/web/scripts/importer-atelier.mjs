// Importe dans le projet le travail fait dans l'Atelier des langues EN LIGNE (zip téléchargé dans l'onglet « Export »).
//   node scripts/importer-atelier.mjs chemin\vers\atelier-export-2026-12-01.zip --simulation   → montre ce qui serait fait, n'écrit rien
//   node scripts/importer-atelier.mjs chemin\vers\atelier-export-2026-12-01.zip                → importe (copie de sécurité faite avant)
// Accepte aussi le dossier obtenu en dézippant. Rien n'est supprimé : les textes et voix importés s'ajoutent ou remplacent ceux de la même phrase.
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { columnOf, csvPath, i18nDir, parseCsv, readJson, readLangues, root, syncLangues } from './langues.mjs';
import { readZip } from '../studio-online/zip.mjs';

const q = (s) => `"${String(s ?? '').replace(/"/g, '""')}"`;
const stamp = () => new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const holders = (s) => (String(s).match(/\{\w+\}/g) ?? []).sort().join(',');
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k) && k !== '__proto__';
// Les noms de fichiers peuvent arriver en forme décomposée (é = e + accent) selon l'outil de zip : on les ramène à la clé exacte du français.
const frKey = (fr, k) => (has(fr, k) ? k : Object.keys(fr).find((x) => x.normalize('NFC') === String(k).normalize('NFC')));
const isMp3 = (b) => b.length >= 200 && ((b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0));

/** → Map<chemin relatif au dossier d'export, Buffer> ; `source` : un .zip ou un dossier. */
function readSource(source) {
  const files = new Map();
  if (!existsSync(source)) throw new Error(`Introuvable : ${source}`);
  if (statSync(source).isFile()) {
    if (!/\.zip$/i.test(source)) throw new Error('Donnez le fichier .zip de l\'export (ou le dossier dézippé).');
    for (const e of readZip(readFileSync(source))) files.set(e.name.replace(/\\/g, '/'), e.data);
  } else {
    const walk = (dir, rel = '') => { for (const f of readdirSync(dir)) { const p = join(dir, f), r = rel ? `${rel}/${f}` : f; statSync(p).isDirectory() ? walk(p, r) : files.set(r, readFileSync(p)); } };
    walk(source);
  }
  const man = [...files.keys()].find((k) => /(^|\/)manifest\.json$/.test(k));
  if (!man) throw new Error("Ce n'est pas un export de l'Atelier des langues (manifest.json introuvable).");
  const base = man.slice(0, -'manifest.json'.length);
  const out = new Map();
  for (const [k, v] of files) if (k.startsWith(base)) out.set(k.slice(base.length), v);
  return out;
}

export function importAtelier(source, { simulate = false, log = console.log } = {}) {
  const files = readSource(resolve(source));
  const manifest = JSON.parse(files.get('manifest.json').toString('utf8'));
  if (manifest.format !== 1) throw new Error(`Format d'export inconnu (${manifest.format}).`);
  const fr = readJson('fr.json');
  const { langs: known } = readLangues();
  const report = [];
  const csvUpdates = new Map(); // code → Map(clé → texte)
  const plan = [];

  for (const l of manifest.langs ?? []) {
    const code = String(l.code ?? '').toLowerCase(), label = String(l.label ?? '').trim();
    const r = { code, label, newLang: false, textsNew: 0, textsChanged: 0, textsSame: 0, textsSkipped: 0, voicesNew: 0, voicesReplaced: 0, voicesSame: 0, voicesSkipped: 0, warnings: [] };
    report.push(r);
    if (!/^[a-z]{2,3}$/.test(code) || code === 'fr' || !label || /[;\r\n]/.test(label)) { r.warnings.push('langue ignorée : nom ou abréviation invalide'); r.skipLang = true; continue; }
    const local = known.find((k) => k.code === code);
    if (local && local.label.toLowerCase() !== label.toLowerCase()) r.warnings.push(`le nom local « ${local.label} » est conservé (l'export l'appelle « ${label} »)`);
    if (!local) {
      const clash = known.find((k) => k.label.toLowerCase() === label.toLowerCase());
      if (clash) { r.warnings.push(`langue ignorée : « ${label} » existe déjà sous l'abréviation ${clash.code}`); r.skipLang = true; continue; }
      r.newLang = true;
    }
    const jf = join(i18nDir, `${code}.json`);
    const cur = existsSync(jf) ? readJson(`${code}.json`) : {};
    const incoming = files.has(`i18n/${code}.json`) ? JSON.parse(files.get(`i18n/${code}.json`).toString('utf8')) : {};
    const next = { ...cur }, cells = new Map();
    for (const [k, v] of Object.entries(incoming)) {
      const t = String(v ?? '').trim();
      const fk = frKey(fr, k);
      if (!fk || !t) { r.textsSkipped++; continue; }
      if (holders(t) !== holders(fr[fk])) r.warnings.push(`« ${k} » : les mots entre accolades ne correspondent pas au français (${holders(fr[k]) || 'aucun'}) — importé quand même, à vérifier`);
      if (!has(cur, fk) || !String(cur[fk]).trim()) r.textsNew++; else if (cur[fk] !== t) r.textsChanged++; else { r.textsSame++; continue; }
      next[fk] = t; cells.set(fk, t);
    }
    const audios = [];
    for (const [name, data] of files) {
      const m = new RegExp(`^audio/${code}/([^/]+)\\.mp3$`).exec(name);
      if (!m) continue;
      const k = frKey(fr, m[1]);
      if (!k || !isMp3(data)) { r.voicesSkipped++; continue; }
      const dest = join(root, 'public/audio', code, `${k}.mp3`);
      if (!existsSync(dest)) r.voicesNew++; else if (Buffer.compare(readFileSync(dest), data) !== 0) r.voicesReplaced++; else { r.voicesSame++; continue; }
      audios.push([k, data]);
    }
    csvUpdates.set(code, cells);
    plan.push({ code, label, newLang: r.newLang, next, changedKeys: cells.size, audios });
  }

  if (!simulate && plan.length) {
    const dir = join(root, 'ajoutelangue/_corbeille', `avant-import-${stamp()}`);
    mkdirSync(dir, { recursive: true });
    for (const f of [csvPath, join(root, 'ajoutelangue/langues.txt')]) if (existsSync(f)) copyFileSync(f, join(dir, basename(f)));
    for (const p of plan) { const f = join(i18nDir, `${p.code}.json`); if (existsSync(f)) copyFileSync(f, join(dir, `${p.code}.json`)); }
    const txt = join(root, 'ajoutelangue/langues.txt');
    for (const p of plan) if (p.newLang) { const old = existsSync(txt) ? readFileSync(txt, 'utf8') : ''; appendFileSync(txt, `${old && !old.endsWith('\n') ? '\n' : ''}${p.label};${p.code}\n`); }
    syncLangues({ quiet: true }); // crée le fichier de langue, le dossier audio et la colonne du CSV
    for (const p of plan) {
      if (p.changedKeys) writeFileSync(join(i18nDir, `${p.code}.json`), JSON.stringify(p.next, null, 1) + '\n');
      mkdirSync(join(root, 'public/audio', p.code), { recursive: true });
      for (const [k, data] of p.audios) writeFileSync(join(root, 'public/audio', p.code, `${k}.mp3`), data);
    }
    // translations.csv : « le CSV l'emporte » sur le JSON, donc on y met aussi les textes importés
    if (existsSync(csvPath)) {
      const rows = parseCsv(readFileSync(csvPath, 'utf8').replace(/^﻿/, ''));
      const { langs: after } = readLangues();
      for (const [code, cells] of csvUpdates) {
        const lang = after.find((x) => x.code === code); const c = lang ? columnOf(rows[0] ?? [], lang) : -1;
        if (c < 0) continue;
        for (const row of rows.slice(1)) if (cells.has(row[0])) { while (row.length <= c) row.push(''); row[c] = cells.get(row[0]); }
      }
      const [head, ...body] = rows;
      writeFileSync(csvPath, '﻿' + [head.join(';'), ...body.map((r) => r.map(q).join(';'))].join('\r\n') + '\r\n');
    }
    syncLangues({ quiet: true });
  }

  log(`${simulate ? 'SIMULATION (rien n\'est écrit)' : 'Import terminé'} — export du ${String(manifest.exportedAt ?? '').slice(0, 10)}`);
  for (const r of report) {
    if (r.skipLang) { log(`\n✗ ${r.label || r.code}`); r.warnings.forEach((w) => log(`   ⚠ ${w}`)); continue; }
    log(`\n${r.newLang ? '+ nouvelle langue' : '•'} ${r.label} (${r.code})`);
    log(`   textes : ${r.textsNew} nouveau(x), ${r.textsChanged} modifié(s), ${r.textsSame} identique(s)${r.textsSkipped ? `, ${r.textsSkipped} ignoré(s)` : ''}`);
    log(`   voix   : ${r.voicesNew} nouvelle(s), ${r.voicesReplaced} remplacée(s), ${r.voicesSame} identique(s)${r.voicesSkipped ? `, ${r.voicesSkipped} ignorée(s)` : ''}`);
    r.warnings.slice(0, 8).forEach((w) => log(`   ⚠ ${w}`));
    if (r.warnings.length > 8) log(`   ⚠ … et ${r.warnings.length - 8} autre(s) avertissement(s)`);
  }
  if (!simulate && plan.length) log('\nCopie de sécurité : ajoutelangue/_corbeille/avant-import-… \nÉtape suivante : pnpm --filter @carnet/web build (ou dev), puis vérifiez dans l\'application.');
  return report;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2), simulate = args.includes('--simulation');
  const path = args.find((a) => !a.startsWith('--'));
  if (!path) { console.log('Usage : node scripts/importer-atelier.mjs <export.zip ou dossier> [--simulation]'); process.exit(1); }
  try { importAtelier(path, { simulate }); } catch (e) { console.error(`\n✗ ${e.message}\n`); process.exit(1); }
}
