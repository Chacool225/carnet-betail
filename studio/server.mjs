// Atelier des langues : petit serveur LOCAL (127.0.0.1 uniquement) qui écrit dans les fichiers du projet.
//   pnpm --filter @carnet/web studio      puis ouvrir http://localhost:5180
// Il lit/écrit : ajoutelangue/langues.txt, src/i18n/<code>.json, src/i18n/translations.csv, public/audio/<code>/<clé>.mp3
// Les enregistrements (micro ou fichier) sont convertis en mp3 mono par ffmpeg (le seul format lu par l'application).
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { columnOf, csvPath, i18nDir, parseCsv, readJson, readLangues, root, syncLangues } from '../scripts/langues.mjs';
import { suggestCode } from './codes.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.STUDIO_PORT ?? 5180);
const audioDir = (code) => join(root, 'public/audio', code);
const SPOKEN = /^(say|sym|toast)\./;
const q = (s) => `"${String(s ?? '').replace(/"/g, '""')}"`;

const send = (res, status, body, type = 'application/json; charset=utf-8') => { res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' }); res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body)); };
const fail = (res, status, message) => send(res, status, { message });
const readBody = (req, max = 25 * 1024 * 1024) => new Promise((ok, ko) => {
  const parts = []; let n = 0;
  req.on('data', (c) => { n += c.length; if (n > max) { ko(new Error('Fichier trop gros (25 Mo maximum).')); req.destroy(); } else parts.push(c); });
  req.on('end', () => ok(Buffer.concat(parts))); req.on('error', ko);
});

function state() {
  const fr = readJson('fr.json');
  const { langs } = readLangues();
  const tr = {}, audio = {};
  for (const l of langs) {
    tr[l.code] = existsSync(join(i18nDir, `${l.code}.json`)) ? readJson(`${l.code}.json`) : {};
    audio[l.code] = existsSync(audioDir(l.code)) ? readdirSync(audioDir(l.code)).filter((f) => f.endsWith('.mp3')).map((f) => f.slice(0, -4)) : [];
  }
  const words = Object.keys(fr).map((key) => ({ key, fr: fr[key], spoken: SPOKEN.test(key), group: key.split('.')[0] }));
  return { langs, words, tr, audio, ffmpeg: ffmpegOk };
}

/** Met à jour une case du CSV (colonne de la langue) pour que « le CSV l'emporte » ne rende pas l'ancienne valeur. */
function setCsvCell(lang, key, text) {
  if (!existsSync(csvPath)) return;
  const rows = parseCsv(readFileSync(csvPath, 'utf8').replace(/^﻿/, ''));
  const c = columnOf(rows[0] ?? [], lang);
  if (c < 0) return;
  const row = rows.find((r, i) => i > 0 && r[0] === key);
  if (!row) return;
  while (row.length <= c) row.push('');
  row[c] = text;
  writeFileSync(csvPath, '﻿' + rows.map((r) => r.map(q).join(';')).join('\r\n') + '\r\n');
}

function setTranslation(code, key, text) {
  const { langs } = readLangues(); const lang = langs.find((l) => l.code === code);
  if (!lang) throw Object.assign(new Error('Langue inconnue.'), { status: 404 });
  if (!(key in readJson('fr.json'))) throw Object.assign(new Error('Clé inconnue.'), { status: 404 });
  const f = join(i18nDir, `${code}.json`);
  const d = existsSync(f) ? readJson(`${code}.json`) : {};
  const t = String(text ?? '').trim();
  if (t) d[key] = t; else delete d[key];
  writeFileSync(f, JSON.stringify(d, null, 1) + '\n');
  setCsvCell(lang, key, t);
}

let ffmpegOk = false;
spawn('ffmpeg', ['-version']).on('error', () => { ffmpegOk = false; }).on('close', (c) => { ffmpegOk = c === 0; });

function toMp3(input, output) {
  return new Promise((ok, ko) => {
    const p = spawn('ffmpeg', ['-y', '-v', 'error', '-i', input, '-vn', '-ac', '1', '-ar', '44100', '-b:a', '64k', output]);
    let err = ''; p.stderr.on('data', (d) => { err += d; });
    p.on('error', () => ko(new Error("ffmpeg est introuvable : installez-le (ffmpeg.org) et relancez l'atelier.")));
    p.on('close', (c) => (c === 0 ? ok() : ko(new Error('Fichier audio illisible. ' + err.split('\n')[0]))));
  });
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.mp3': 'audio/mpeg' };
const sendFile = (res, file) => {
  if (!existsSync(file) || !statSync(file).isFile()) return fail(res, 404, 'Introuvable');
  const ext = file.slice(file.lastIndexOf('.'));
  send(res, 200, readFileSync(file), MIME[ext] ?? 'application/octet-stream');
};

export function createStudio() {
  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      const path = url.pathname;
      // Protection : seulement depuis cet ordinateur (contre les pages web malveillantes et le « DNS rebinding »).
      const host = (req.headers.host ?? '').replace(/:\d+$/, '');
      if (!['localhost', '127.0.0.1'].includes(host)) return fail(res, 403, 'Accès refusé.');
      if (req.method !== 'GET' && req.headers['x-studio'] !== '1') return fail(res, 403, 'Accès refusé.');

      if (req.method === 'GET' && path === '/api/state') return send(res, 200, state());
      if (req.method === 'GET' && path === '/api/suggest') return send(res, 200, suggestCode(url.searchParams.get('name') ?? '', readLangues().langs.map((l) => l.code)));

      if (req.method === 'POST' && path === '/api/langs') {
        const { name, code } = JSON.parse((await readBody(req, 10_000)).toString() || '{}');
        const label = String(name ?? '').trim(), c = String(code ?? '').trim().toLowerCase();
        if (!label || /[;\r\n]/.test(label)) return fail(res, 400, 'Écrivez le nom de la langue.');
        if (!/^[a-z]{2,3}$/.test(c)) return fail(res, 400, "L'abréviation doit avoir 2 ou 3 lettres.");
        const { langs } = readLangues();
        if (c === 'fr' || langs.some((l) => l.code === c)) return fail(res, 409, `L'abréviation « ${c} » est déjà utilisée.`);
        if (langs.some((l) => l.label.toLowerCase() === label.toLowerCase())) return fail(res, 409, `« ${label} » existe déjà.`);
        const file = join(root, 'ajoutelangue/langues.txt');
        const old = existsSync(file) ? readFileSync(file, 'utf8') : '';
        appendFileSync(file, `${old && !old.endsWith('\n') ? '\n' : ''}${label};${c}\n`);
        syncLangues({ quiet: true });
        return send(res, 201, state());
      }

      if (req.method === 'PUT' && path === '/api/tr') {
        const { code, key, text } = JSON.parse((await readBody(req, 100_000)).toString() || '{}');
        setTranslation(code, key, text);
        return send(res, 200, { ok: true });
      }

      let m;
      if ((m = /^\/api\/audio\/([a-z]{2,3})\/(.+)$/.exec(path)) && (req.method === 'PUT' || req.method === 'DELETE')) {
        const code = m[1], key = decodeURIComponent(m[2]);
        if (!readLangues().langs.some((l) => l.code === code)) return fail(res, 404, 'Langue inconnue.');
        if (!(key in readJson('fr.json'))) return fail(res, 404, 'Clé inconnue.');
        const out = join(audioDir(code), `${key}.mp3`);
        if (req.method === 'DELETE') { rmSync(out, { force: true }); return send(res, 200, { ok: true }); }
        if (!ffmpegOk) return fail(res, 500, "ffmpeg est introuvable : installez-le (ffmpeg.org) et relancez l'atelier.");
        const body = await readBody(req);
        if (body.length < 200) return fail(res, 400, 'Enregistrement vide.');
        mkdirSync(audioDir(code), { recursive: true });
        const tmp = join(tmpdir(), `studio-${Date.now()}-${Math.random().toString(36).slice(2)}.bin`);
        writeFileSync(tmp, body);
        try { await toMp3(tmp, out + '.tmp.mp3'); writeFileSync(out, readFileSync(out + '.tmp.mp3')); } finally { rmSync(tmp, { force: true }); rmSync(out + '.tmp.mp3', { force: true }); }
        return send(res, 200, { ok: true });
      }
      if (req.method === 'GET' && (m = /^\/audio\/([a-z]{2,3})\/(.+)\.mp3$/.exec(path))) {
        const f = normalize(join(audioDir(m[1]), `${decodeURIComponent(m[2])}.mp3`));
        if (!f.startsWith(audioDir(m[1]))) return fail(res, 403, 'Accès refusé.');
        return sendFile(res, f);
      }
      if (req.method === 'GET') {
        if (path === '/' || path === '/index.html') return sendFile(res, join(here, 'index.html'));
        if (path === '/app.js' || path === '/app.css') return sendFile(res, join(here, 'dist', path));
      }
      fail(res, 404, 'Introuvable');
    } catch (e) { fail(res, e.status ?? 500, e.message ?? 'Erreur'); }
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  createStudio().listen(PORT, '127.0.0.1', () => console.log(`\nAtelier des langues : http://localhost:${PORT}\n(Ctrl+C pour arrêter ; les fichiers du projet sont modifiés directement.)\n`));
}
