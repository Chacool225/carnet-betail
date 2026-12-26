// Atelier des langues EN LIGNE.
//   - Vous (administrateur, code ADMIN_CODE) : créez des langues, générez un code d'accès par personne et par langue, exportez le travail.
//   - Un contributeur (code d'accès) : voit seulement SA langue ; il écrit les traductions et enregistre les voix.
// Ce serveur ne contient rien de l'application Carnet Bétail (ni comptes, ni base de données) : seulement des textes et des mp3.
// Variables : ADMIN_CODE (obligatoire, 12 caractères minimum), DATA_DIR (défaut ./data), PORT (défaut 8080).
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { suggestCode } from './codes.mjs';
import { makeZip } from './zip.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const SPOKEN = /^(say|sym|toast)\./;
// Clés de phrases : accents, espaces et apostrophes permis (ex. « sym.perte d'appétit »), mais jamais de « / », « \\ » ni de caractère de contrôle : la clé sert de nom de fichier.
const KEY = /^[^\\/\u0000-\u001f]{1,120}$/;
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k) && k !== '__proto__';
const LANG = /^[a-z]{2,3}$/;
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // sans 0/O, 1/I/L : évite les erreurs de recopie
const stamp = () => new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const bad = (message, status = 400) => Object.assign(new Error(message), { status });

export function createOnline(opts = {}) {
  const adminCode = String(opts.adminCode ?? '');
  if (adminCode.length < 12) throw new Error('ADMIN_CODE trop court : 12 caractères minimum (mélangez lettres et chiffres).');
  const dataDir = resolve(opts.dataDir ?? 'data');
  const uiDir = resolve(opts.uiDir ?? join(here, 'dist'));
  const frPath = resolve(opts.frPath ?? join(here, 'fr.json'));
  const seedDir = opts.seedDir ? resolve(opts.seedDir) : join(here, 'seed');
  const trDir = join(dataDir, 'tr'), audioRoot = join(dataDir, 'audio'), trash = join(dataDir, '_corbeille');
  for (const d of [dataDir, trDir, audioRoot]) mkdirSync(d, { recursive: true });
  const log = opts.quiet ? () => {} : (...a) => console.log(new Date().toISOString().slice(0, 19), ...a);

  // ---------- fichiers (écriture atomique : on écrit à côté puis on renomme) ----------
  const readJson = (f, fallback) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return fallback; } };
  const writeJson = (f, v) => { const t = `${f}.${process.pid}.tmp`; writeFileSync(t, JSON.stringify(v, null, 1) + '\n'); renameSync(t, f); };
  const langsFile = join(dataDir, 'langs.json'), accessFile = join(dataDir, 'access.json'), secretFile = join(dataDir, 'secret.key');

  // Graine : au tout premier démarrage, reprend les langues et les textes déjà écrits dans le projet.
  if (!existsSync(langsFile)) {
    const seedLangs = readJson(join(seedDir, 'langs.json'), []);
    writeJson(langsFile, seedLangs.map((l) => ({ ...l, createdAt: new Date().toISOString() })));
    for (const l of seedLangs) { const f = join(seedDir, 'tr', `${l.code}.json`); if (existsSync(f)) cpSync(f, join(trDir, `${l.code}.json`)); }
  }
  if (!existsSync(accessFile)) writeJson(accessFile, []);
  if (!existsSync(secretFile)) writeFileSync(secretFile, randomBytes(32).toString('hex'), { mode: 0o600 });
  const secret = readFileSync(secretFile, 'utf8').trim();

  const readLangs = () => readJson(langsFile, []);
  const readAccess = () => readJson(accessFile, []);
  const loadFr = () => readJson(existsSync(join(dataDir, 'fr.json')) ? join(dataDir, 'fr.json') : frPath, {});
  const trFile = (code) => join(trDir, `${code}.json`);
  const readTr = (code) => readJson(trFile(code), {});
  const audioDir = (code) => join(audioRoot, code);
  const audioKeys = (code) => (existsSync(audioDir(code)) ? readdirSync(audioDir(code)).filter((f) => f.endsWith('.mp3')).map((f) => f.slice(0, -4)) : []);

  // ---------- accès ----------
  const sha = (s) => createHash('sha256').update(s).digest();
  const sameText = (a, b) => timingSafeEqual(sha(a), sha(b));
  const norm = (c) => String(c ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const hashCode = (c) => createHmac('sha256', secret).update(norm(c)).digest('hex');
  const group = (s) => s.match(/.{1,4}/g).join('-');
  const makeCode = (lang) => lang.toUpperCase() + '-' + group(Array.from({ length: 12 }, () => ALPHABET[randomInt(ALPHABET.length)]).join(''));
  const lastSeen = new Map();

  const fails = new Map();
  const ipOf = (req) => { const x = String(req.headers['x-forwarded-for'] ?? '').split(',').map((s) => s.trim()).filter(Boolean); return x.at(-1) || req.socket.remoteAddress || '?'; };
  const blocked = (ip) => { const f = fails.get(ip); return !!f && f.n >= 10 && f.reset > Date.now(); };
  const noteFail = (ip) => {
    const now = Date.now(); let f = fails.get(ip);
    if (!f || f.reset < now) f = { n: 0, reset: now + 15 * 60_000 };
    f.n++; fails.set(ip, f);
    if (fails.size > 2000) for (const [k, v] of fails) if (v.reset < now) fails.delete(k);
  };

  /** → { role: 'admin' } | { role: 'contrib', id, lang, label } ; sinon erreur 401 (ou 429 après trop d'essais ratés). */
  function authenticate(req) {
    const ip = ipOf(req);
    if (blocked(ip)) throw bad('Trop d\'essais ratés : réessayez dans 15 minutes.', 429);
    const m = /^Bearer\s+(.+)$/i.exec(String(req.headers.authorization ?? ''));
    const token = m?.[1]?.trim() ?? '';
    if (token && sameText(token, adminCode)) return { role: 'admin', label: 'Administrateur' };
    if (token) {
      const h = hashCode(token);
      const list = readAccess();
      const a = list.find((x) => !x.revokedAt && x.hash.length === h.length && timingSafeEqual(Buffer.from(x.hash), Buffer.from(h)));
      if (a && readLangs().some((l) => l.code === a.lang)) {
        if (Date.now() - (lastSeen.get(a.id) ?? 0) > 60_000) { lastSeen.set(a.id, Date.now()); a.lastUsed = new Date().toISOString(); writeJson(accessFile, list); }
        return { role: 'contrib', id: a.id, lang: a.lang, label: a.label };
      }
    }
    noteFail(ip);
    throw bad(token ? 'Code incorrect ou révoqué.' : 'Entrez votre code d\'accès.', 401);
  }
  const mustAdmin = (auth) => { if (auth.role !== 'admin') throw bad('Réservé à l\'administrateur.', 403); };
  const mustLang = (auth, code) => {
    if (!LANG.test(code ?? '') || !readLangs().some((l) => l.code === code)) throw bad('Langue inconnue.', 404);
    if (auth.role !== 'admin' && auth.lang !== code) throw bad('Cette langue ne vous est pas attribuée.', 403);
  };
  const mustKey = (key) => { if (typeof key !== 'string' || !KEY.test(key) || !has(loadFr(), key)) throw bad('Phrase inconnue.', 404); };
  const touch = (auth) => {
    if (auth.role !== 'contrib') return;
    const list = readAccess(); const a = list.find((x) => x.id === auth.id);
    if (a) { a.count = (a.count ?? 0) + 1; writeJson(accessFile, list); }
  };

  // ---------- état ----------
  let ffmpegOk = opts.ffmpeg ?? null;
  if (ffmpegOk === null) { ffmpegOk = false; spawn('ffmpeg', ['-version']).on('error', () => { ffmpegOk = false; }).on('close', (c) => { ffmpegOk = c === 0; }); }

  function stateFor(auth) {
    const fr = loadFr();
    const langs = readLangs().filter((l) => auth.role === 'admin' || l.code === auth.lang);
    const tr = {}, audio = {};
    for (const l of langs) { tr[l.code] = readTr(l.code); audio[l.code] = audioKeys(l.code); }
    const words = Object.keys(fr).map((key) => ({ key, fr: fr[key], spoken: SPOKEN.test(key), group: key.split('.')[0] }));
    return { role: auth.role, you: auth.label, langs: langs.map(({ code, label }) => ({ code, label })), words, tr, audio, ffmpeg: ffmpegOk };
  }

  function toMp3(input, output) {
    return new Promise((ok, ko) => {
      const p = spawn('ffmpeg', ['-y', '-v', 'error', '-i', input, '-vn', '-t', '90', '-ac', '1', '-ar', '44100', '-b:a', '64k', output]);
      let err = ''; p.stderr.on('data', (d) => { err += d; });
      const timer = setTimeout(() => p.kill('SIGKILL'), 60_000);
      p.on('error', () => { clearTimeout(timer); ko(bad('Le serveur ne sait pas convertir l\'audio (ffmpeg manquant).', 500)); });
      p.on('close', (c) => { clearTimeout(timer); c === 0 ? ok() : ko(bad('Fichier audio illisible. ' + err.split('\n')[0])); });
    });
  }

  const archive = (what, ...parts) => { const dir = join(trash, `${what}-${stamp()}`); mkdirSync(dir, { recursive: true }); return dir; };

  // ---------- opérations ----------
  function setTranslation(auth, code, key, text) {
    mustLang(auth, code); mustKey(key);
    const t = String(text ?? '').trim();
    if (t.length > 2000) throw bad('Texte trop long (2000 caractères maximum).');
    const d = readTr(code);
    if (t) d[key] = t; else delete d[key];
    writeJson(trFile(code), d); touch(auth);
  }

  function createLang(name, codeRaw) {
    const label = String(name ?? '').trim(), c = String(codeRaw ?? '').trim().toLowerCase();
    if (!label || label.length > 40 || /[;\r\n]/.test(label)) throw bad('Écrivez le nom de la langue.');
    if (!LANG.test(c)) throw bad("L'abréviation doit avoir 2 ou 3 lettres.");
    const langs = readLangs();
    if (c === 'fr' || langs.some((l) => l.code === c)) throw bad(`L'abréviation « ${c} » est déjà utilisée.`, 409);
    if (langs.some((l) => l.label.toLowerCase() === label.toLowerCase())) throw bad(`« ${label} » existe déjà.`, 409);
    langs.push({ code: c, label, createdAt: new Date().toISOString() }); writeJson(langsFile, langs);
  }

  function updateLang(oldCode, name, codeRaw) {
    const langs = readLangs(); const lang = langs.find((l) => l.code === oldCode);
    if (!lang) throw bad('Langue inconnue.', 404);
    const label = String(name ?? '').trim(), code = String(codeRaw ?? '').trim().toLowerCase();
    if (!label || label.length > 40 || /[;\r\n]/.test(label)) throw bad('Écrivez le nom de la langue.');
    if (!LANG.test(code)) throw bad("L'abréviation doit avoir 2 ou 3 lettres.");
    if (code === 'fr' || langs.some((l) => l.code === code && l.code !== oldCode)) throw bad(`L'abréviation « ${code} » est déjà utilisée.`, 409);
    if (langs.some((l) => l.code !== oldCode && l.label.toLowerCase() === label.toLowerCase())) throw bad(`« ${label} » existe déjà.`, 409);
    if (label === lang.label && code === oldCode) throw bad("Rien n'a changé.");
    if (code !== oldCode) {
      if (existsSync(trFile(oldCode))) renameSync(trFile(oldCode), trFile(code));
      if (existsSync(audioDir(oldCode))) renameSync(audioDir(oldCode), audioDir(code));
      const acc = readAccess(); acc.forEach((a) => { if (a.lang === oldCode) a.lang = code; }); writeJson(accessFile, acc);
    }
    lang.label = label; lang.code = code; writeJson(langsFile, langs);
  }

  /** Supprime une langue : tout est déplacé dans data/_corbeille/ (récupérable à la main) et ses accès sont révoqués. */
  function deleteLang(code, confirmName) {
    const langs = readLangs(); const lang = langs.find((l) => l.code === code);
    if (!lang) throw bad('Langue inconnue.', 404);
    if (String(confirmName ?? '').trim().toLowerCase() !== lang.label.toLowerCase()) throw bad('Le nom tapé ne correspond pas : suppression annulée.');
    const dir = archive(code);
    if (existsSync(trFile(code))) renameSync(trFile(code), join(dir, `${code}.json`));
    if (existsSync(audioDir(code))) renameSync(audioDir(code), join(dir, 'audio'));
    writeJson(langsFile, langs.filter((l) => l.code !== code));
    const acc = readAccess(); const now = new Date().toISOString();
    acc.forEach((a) => { if (a.lang === code && !a.revokedAt) a.revokedAt = now; }); writeJson(accessFile, acc);
    return dir;
  }

  function createAccess(lang, labelRaw) {
    if (!readLangs().some((l) => l.code === lang)) throw bad('Langue inconnue.', 404);
    const label = String(labelRaw ?? '').trim();
    if (!label || label.length > 60) throw bad('Indiquez le nom de la personne (60 caractères maximum).');
    const code = makeCode(lang), list = readAccess();
    const entry = { id: randomBytes(6).toString('hex'), label, lang, hash: hashCode(code), createdAt: new Date().toISOString(), lastUsed: null, revokedAt: null, count: 0 };
    list.push(entry); writeJson(accessFile, list);
    return { id: entry.id, code, label, lang };
  }

  async function putAudio(auth, code, key, body) {
    mustLang(auth, code); mustKey(key);
    if (!ffmpegOk) throw bad("Le serveur ne sait pas convertir l'audio (ffmpeg manquant).", 500);
    if (body.length < 200) throw bad('Enregistrement vide.');
    mkdirSync(audioDir(code), { recursive: true });
    const out = join(audioDir(code), `${key}.mp3`), tmpIn = join(tmpdir(), `atelier-${Date.now()}-${randomBytes(4).toString('hex')}.bin`), tmpOut = `${out}.${process.pid}.tmp.mp3`;
    writeFileSync(tmpIn, body);
    try {
      await toMp3(tmpIn, tmpOut);
      if (statSync(tmpOut).size < 200) throw bad('Enregistrement vide.');
      if (existsSync(out)) { const d = join(trash, 'audio', code); mkdirSync(d, { recursive: true }); renameSync(out, join(d, `${key}-${stamp()}.mp3`)); }
      renameSync(tmpOut, out);
    } finally { rmSync(tmpIn, { force: true }); rmSync(tmpOut, { force: true }); }
    touch(auth);
  }
  function deleteAudio(auth, code, key) {
    mustLang(auth, code); mustKey(key);
    const out = join(audioDir(code), `${key}.mp3`);
    if (existsSync(out)) { const d = join(trash, 'audio', code); mkdirSync(d, { recursive: true }); renameSync(out, join(d, `${key}-${stamp()}.mp3`)); }
    touch(auth);
  }

  /** Mise à jour du français de référence (fichier src/i18n/fr.json du projet). apply=false : seulement la liste des différences. */
  function setFrench(data, apply) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw bad('Fichier invalide : un objet JSON { "clé": "texte" } est attendu.');
    const keys = Object.keys(data);
    if (!keys.length || keys.length > 5000) throw bad('Fichier invalide : nombre de phrases incorrect.');
    for (const k of keys) { if (!KEY.test(k) || k === '__proto__' || typeof data[k] !== 'string') throw bad(`Fichier invalide près de la clé « ${k.slice(0, 40)} ».`); }
    const old = loadFr();
    const added = keys.filter((k) => !has(old, k)), removed = Object.keys(old).filter((k) => !has(data, k)), changed = keys.filter((k) => has(old, k) && old[k] !== data[k]);
    if (apply) {
      if (existsSync(join(dataDir, 'fr.json'))) { const d = archive('fr'); renameSync(join(dataDir, 'fr.json'), join(d, 'fr.json')); }
      writeJson(join(dataDir, 'fr.json'), data);
    }
    return { total: keys.length, added: added.length, removed: removed.length, changed: changed.length, sample: { added: added.slice(0, 5), removed: removed.slice(0, 5), changed: changed.slice(0, 5) }, applied: !!apply };
  }

  function exportZip() {
    const day = new Date().toISOString().slice(0, 10), root = `atelier-export-${day}`;
    const fr = loadFr(), spoken = Object.keys(fr).filter((k) => SPOKEN.test(k));
    const langs = readLangs(), entries = [], summary = [];
    for (const l of langs) {
      const tr = readTr(l.code), keep = Object.fromEntries(Object.entries(tr).filter(([k, v]) => has(fr, k) && String(v).trim()));
      const audios = audioKeys(l.code).filter((k) => has(fr, k));
      if (Object.keys(keep).length) entries.push({ name: `${root}/i18n/${l.code}.json`, data: Buffer.from(JSON.stringify(keep, null, 1) + '\n') });
      for (const k of audios) entries.push({ name: `${root}/audio/${l.code}/${k}.mp3`, data: readFileSync(join(audioDir(l.code), `${k}.mp3`)), store: true });
      summary.push({ code: l.code, label: l.label, texts: Object.keys(keep).length, voices: audios.length, totalTexts: Object.keys(fr).length, totalVoices: spoken.length });
    }
    entries.unshift({ name: `${root}/langues.txt`, data: Buffer.from(langs.map((l) => `${l.label};${l.code}`).join('\n') + '\n') });
    entries.unshift({ name: `${root}/manifest.json`, data: Buffer.from(JSON.stringify({ format: 1, exportedAt: new Date().toISOString(), langs: summary }, null, 1) + '\n') });
    entries.unshift({ name: `${root}/LISEZ-MOI.txt`, data: Buffer.from(
      `Export de l'Atelier des langues en ligne (${day}).\r\n\r\n` +
      `Pour l'ajouter à votre projet Carnet Bétail (dossier apps/web) :\r\n` +
      `  node scripts/importer-atelier.mjs chemin\\vers\\ce-fichier.zip --simulation   (voir ce qui sera fait, sans rien écrire)\r\n` +
      `  node scripts/importer-atelier.mjs chemin\\vers\\ce-fichier.zip                (importer pour de bon)\r\n` +
      `Une copie de sécurité de vos traductions actuelles est faite avant l'import.\r\n`) });
    return { name: `${root}.zip`, data: makeZip(entries) };
  }

  // ---------- HTTP ----------
  const SEC = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow', 'X-Frame-Options': 'DENY',
    'Content-Security-Policy': "default-src 'self'; media-src 'self' blob:; img-src 'self' data:; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'" };
  const send = (req, res, status, body, type = 'application/json; charset=utf-8', extra = {}) => {
    const h = { ...SEC, 'Content-Type': type, 'Cache-Control': 'no-store', ...extra };
    if (String(req.headers['x-forwarded-proto'] ?? '') === 'https') h['Strict-Transport-Security'] = 'max-age=15552000';
    res.writeHead(status, h); res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
  };
  const readBody = (req, max) => new Promise((ok, ko) => {
    const declared = Number(req.headers['content-length'] ?? 0);
    if (declared > max) { req.resume(); return ko(bad(`Fichier trop gros (${Math.round(max / 1048576) || '<1'} Mo maximum).`, 413)); }
    const parts = []; let n = 0;
    req.on('data', (c) => { n += c.length; if (n > max) { ko(bad('Fichier trop gros.', 413)); req.destroy(); } else parts.push(c); });
    req.on('end', () => ok(Buffer.concat(parts))); req.on('error', ko);
  });
  const jsonBody = async (req, max = 100_000) => { try { return JSON.parse((await readBody(req, max)).toString() || '{}'); } catch (e) { if (e.status) throw e; throw bad('Requête illisible.'); } };
  const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
  const sendStatic = (req, res, file) => {
    if (!existsSync(file) || !statSync(file).isFile()) return send(req, res, 404, { message: 'Introuvable' });
    send(req, res, 200, readFileSync(file), MIME[file.slice(file.lastIndexOf('.'))] ?? 'application/octet-stream');
  };

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://x'); const path = url.pathname, method = req.method ?? 'GET';
      if (path === '/healthz') return send(req, res, 200, 'ok', 'text/plain');
      if (method === 'GET' && (path === '/' || path === '/index.html')) return sendStatic(req, res, join(uiDir, 'index.html'));
      if (method === 'GET' && (path === '/app.js' || path === '/app.css')) return sendStatic(req, res, join(uiDir, path));
      if (!path.startsWith('/api/') && !path.startsWith('/audio/')) return send(req, res, 404, { message: 'Introuvable' });

      const auth = authenticate(req);
      let m;
      if (method === 'GET' && path === '/api/me') return send(req, res, 200, { role: auth.role, lang: auth.lang ?? null, label: auth.label });
      if (method === 'GET' && path === '/api/state') return send(req, res, 200, stateFor(auth));

      if (method === 'PUT' && path === '/api/tr') {
        const { code, key, text } = await jsonBody(req);
        setTranslation(auth, code, key, text); log(auth.label, 'texte', code, key);
        return send(req, res, 200, { ok: true });
      }
      if ((m = /^\/api\/audio\/([a-z]{2,3})\/([^/]+)$/.exec(path)) && (method === 'PUT' || method === 'DELETE')) {
        const code = m[1], key = decodeURIComponent(m[2]);
        if (method === 'DELETE') { deleteAudio(auth, code, key); log(auth.label, 'audio supprimé', code, key); return send(req, res, 200, { ok: true }); }
        mustLang(auth, code); mustKey(key);
        await putAudio(auth, code, key, await readBody(req, 25 * 1024 * 1024)); log(auth.label, 'audio', code, key);
        return send(req, res, 200, { ok: true });
      }
      if (method === 'GET' && (m = /^\/audio\/([a-z]{2,3})\/([^/]+)\.mp3$/.exec(path))) {
        const code = m[1], key = decodeURIComponent(m[2]); mustLang(auth, code); mustKey(key);
        const f = join(audioDir(code), `${key}.mp3`);
        if (!existsSync(f)) return send(req, res, 404, { message: 'Pas encore d\'audio.' });
        return send(req, res, 200, readFileSync(f), 'audio/mpeg');
      }

      // ----- administrateur seulement -----
      mustAdmin(auth);
      if (method === 'GET' && path === '/api/suggest') return send(req, res, 200, suggestCode(url.searchParams.get('name') ?? '', readLangs().map((l) => l.code)));
      if (method === 'POST' && path === '/api/langs') { const b = await jsonBody(req); createLang(b.name, b.code); log('admin', 'langue créée', b.code); return send(req, res, 201, stateFor(auth)); }
      if ((m = /^\/api\/langs\/([a-z]{2,3})$/.exec(path)) && method === 'PUT') { const b = await jsonBody(req); updateLang(m[1], b.name, b.code); log('admin', 'langue modifiée', m[1]); return send(req, res, 200, stateFor(auth)); }
      if (m && method === 'DELETE') { const b = await jsonBody(req); const dir = deleteLang(m[1], b.confirm); log('admin', 'langue supprimée', m[1]); return send(req, res, 200, { ...stateFor(auth), backup: dir.replace(dataDir, 'data') }); }

      if (method === 'GET' && path === '/api/access') {
        const langs = readLangs();
        return send(req, res, 200, readAccess().map(({ hash, ...a }) => ({ ...a, langLabel: langs.find((l) => l.code === a.lang)?.label ?? a.lang })));
      }
      if (method === 'POST' && path === '/api/access') { const b = await jsonBody(req); const r = createAccess(b.lang, b.label); log('admin', 'accès créé', r.lang, r.label); return send(req, res, 201, r); }
      if ((m = /^\/api\/access\/([0-9a-f]{12})$/.exec(path)) && method === 'DELETE') {
        const list = readAccess(); const a = list.find((x) => x.id === m[1]);
        if (!a) throw bad('Accès inconnu.', 404);
        if (!a.revokedAt) a.revokedAt = new Date().toISOString();
        writeJson(accessFile, list); log('admin', 'accès révoqué', a.lang, a.label);
        return send(req, res, 200, { ok: true });
      }

      if (method === 'POST' && path === '/api/fr') {
        const b = await jsonBody(req, 3 * 1024 * 1024);
        return send(req, res, 200, setFrench(b.data, b.apply === true));
      }
      if (method === 'GET' && path === '/api/export') {
        const z = exportZip(); log('admin', 'export', z.name);
        return send(req, res, 200, z.data, 'application/zip', { 'Content-Disposition': `attachment; filename="${z.name}"` });
      }
      send(req, res, 404, { message: 'Introuvable' });
    } catch (e) {
      const status = e.status ?? 500;
      if (status === 500) console.error(e);
      send(req, res, status, { message: status === 500 ? 'Erreur du serveur.' : e.message });
    }
  });
  return server;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const port = Number(process.env.PORT ?? 8080);
  try {
    const server = createOnline({ adminCode: process.env.ADMIN_CODE, dataDir: process.env.DATA_DIR ?? 'data' });
    server.listen(port, '0.0.0.0', () => console.log(`Atelier des langues en ligne : port ${port} (données : ${resolve(process.env.DATA_DIR ?? 'data')})`));
  } catch (e) { console.error('\n' + e.message + '\n'); process.exit(1); }
}
