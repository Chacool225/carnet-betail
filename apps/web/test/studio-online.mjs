// Atelier des langues EN LIGNE : droits, sécurité, voix, export, import dans le projet, et parcours dans le navigateur.
// Tourne sur des dossiers temporaires : vos vraies traductions ne sont pas touchées. Nécessite ffmpeg pour la partie voix.
import { createRequire } from 'node:module';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const require = createRequire(import.meta.url); const { chromium } = require('playwright');
const web = join(dirname(fileURLToPath(import.meta.url)), '..');
const { createOnline } = await import(pathToFileURL(join(web, 'studio-online/server.mjs')).href);
const { readZip, makeZip } = await import(pathToFileURL(join(web, 'studio-online/zip.mjs')).href);
const { buildUi, pack } = await import(pathToFileURL(join(web, 'scripts/atelier-en-ligne.mjs')).href);

let fails = 0; const ok = (c, m) => { console.log(`${c ? 'OK  ' : 'FAIL'} ${m}`); if (!c) fails++; };
const work = mkdtempSync(join(tmpdir(), 'ao-test-'));
const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
ok(hasFfmpeg, 'ffmpeg disponible pour le test');

const fr = JSON.parse(readFileSync(join(web, 'src/i18n/fr.json'), 'utf8'));
const keys = Object.keys(fr), K1 = keys.find((k) => k.startsWith('say.')), K2 = keys.find((k) => k.startsWith('say.') && k !== K1), KH = keys.find((k) => /\{\w+\}/.test(fr[k]));
const ADMIN = 'admin-secret-1234567';
const seed = join(work, 'seed'); mkdirSync(join(seed, 'tr'), { recursive: true });
writeFileSync(join(seed, 'langs.json'), JSON.stringify([{ code: 'dyu', label: 'Dioula' }, { code: 'bci', label: 'Baoulé' }]));
writeFileSync(join(seed, 'tr/dyu.json'), JSON.stringify({ [K2]: 'texte dioula existant' }));
const uiDir = join(work, 'ui'); await buildUi(uiDir);
const dataDir = join(work, 'data');
const server = createOnline({ adminCode: ADMIN, dataDir, uiDir, frPath: join(web, 'src/i18n/fr.json'), seedDir: seed, quiet: true });
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
let ipN = 0;
const call = async (token, method, path, body, raw = false, ip = `10.0.0.${++ipN}`) => {
  const r = await fetch(base + path, { method, headers: { 'X-Forwarded-For': ip, ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body && !raw ? { 'Content-Type': 'application/json' } : {}) }, body: body ? (raw ? body : JSON.stringify(body)) : undefined });
  const type = r.headers.get('content-type') ?? '';
  return { status: r.status, headers: r.headers, json: type.includes('json') ? await r.json().catch(() => ({})) : null, buf: type.includes('json') ? null : Buffer.from(await r.arrayBuffer()) };
};
const browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
try {
  // ---------- « pack » : le dépôt Git du dossier mis en ligne doit survivre aux mises à jour ----------
  const packDir = join(work, 'pack'); mkdirSync(join(packDir, '.git'), { recursive: true }); writeFileSync(join(packDir, '.git/HEAD'), 'ref: refs/heads/main\n'); writeFileSync(join(packDir, 'vieux-fichier.txt'), 'x'); mkdirSync(join(packDir, 'dist'), { recursive: true });
  await pack(packDir);
  ok(existsSync(join(packDir, '.git/HEAD')) && !existsSync(join(packDir, 'vieux-fichier.txt')) && existsSync(join(packDir, 'Dockerfile')) && existsSync(join(packDir, 'dist/app.js')) && existsSync(join(packDir, 'seed/langs.json')), 'pack : met le dossier à jour sans effacer .git (le lien avec GitHub reste)');

  // ---------- configuration et sécurité ----------
  let threw = false; try { createOnline({ adminCode: 'court', dataDir: join(work, 'x') }); } catch { threw = true; }
  ok(threw, 'un code administrateur trop court empêche le démarrage');
  ok((await call(null, 'GET', '/healthz')).status === 200, '/healthz répond sans code');
  const page0 = await call(null, 'GET', '/'); ok(page0.status === 200 && /noindex/.test(page0.buf.toString()) && page0.headers.get('x-frame-options') === 'DENY' && /default-src 'self'/.test(page0.headers.get('content-security-policy')), 'page de connexion servie avec en-têtes de sécurité et noindex');
  ok((await call(null, 'GET', '/api/state')).status === 401, 'sans code : refusé');
  ok((await call('mauvais-code', 'GET', '/api/state')).status === 401, 'mauvais code : refusé');
  const brute = '10.9.9.9'; let last = 0;
  for (let i = 0; i < 12; i++) last = (await call(`faux-${i}`, 'GET', '/api/me', null, false, brute)).status;
  ok(last === 429, 'après 10 essais ratés, l\'adresse est bloquée (429)');
  ok((await call(ADMIN, 'GET', '/api/me', null, false, brute)).status === 429, 'même le bon code est refusé pendant le blocage');
  ok((await call(ADMIN, 'GET', '/api/me')).json.role === 'admin', 'le bon code administrateur est accepté depuis une autre adresse');

  // ---------- administrateur : langues et accès ----------
  const st0 = (await call(ADMIN, 'GET', '/api/state')).json;
  ok(st0.langs.length === 2 && st0.words.length === keys.length, 'langues et phrases de départ reprises (graine)');
  ok(st0.tr.dyu[K2] === 'texte dioula existant', 'traduction existante reprise');
  ok((await call(ADMIN, 'POST', '/api/langs', { name: 'Sénoufo', code: 'sef' })).status === 201, 'langue créée');
  ok((await call(ADMIN, 'POST', '/api/langs', { name: 'Autre', code: 'sef' })).status === 409, 'abréviation déjà prise : refusé');
  ok((await call(ADMIN, 'POST', '/api/langs', { name: 'sénoufo', code: 'sno' })).status === 409, 'nom déjà pris : refusé');
  ok((await call(ADMIN, 'POST', '/api/langs', { name: 'X', code: 'f' })).status === 400, 'abréviation invalide : refusé');
  ok((await call(ADMIN, 'GET', '/api/suggest?name=Gouro')).json.code === 'goa', 'suggestion d\'abréviation');
  const noLabel = await call(ADMIN, 'POST', '/api/access', { lang: 'dyu', label: '  ' }); ok(noLabel.status === 400, 'accès sans nom de personne : refusé');
  ok((await call(ADMIN, 'POST', '/api/access', { lang: 'zzz', label: 'X' })).status === 404, 'accès pour une langue inconnue : refusé');
  const A = (await call(ADMIN, 'POST', '/api/access', { lang: 'dyu', label: 'Awa (traductrice)' })).json;
  const B = (await call(ADMIN, 'POST', '/api/access', { lang: 'bci', label: 'Koffi' })).json;
  ok(/^DYU-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(A.code) && A.code !== B.code, 'codes générés lisibles, sans caractères ambigus : ' + A.code);
  ok(!readFileSync(join(dataDir, 'access.json'), 'utf8').includes(A.code.replace(/-/g, '')) && !readFileSync(join(dataDir, 'access.json'), 'utf8').includes(A.code), 'le code n\'est jamais stocké en clair');
  ok((await call(A.code.toLowerCase().replace(/-/g, ' '), 'GET', '/api/me')).json?.lang === 'dyu', 'le code marche même recopié en minuscules et avec des espaces');

  // ---------- contributeur : limité à sa langue ----------
  const sa = (await call(A.code, 'GET', '/api/state')).json;
  ok(sa.role === 'contrib' && sa.langs.length === 1 && sa.langs[0].code === 'dyu' && !sa.tr.bci && !sa.audio.bci, 'le contributeur ne voit que sa langue');
  ok((await call(A.code, 'PUT', '/api/tr', { code: 'dyu', key: K1, text: 'I ni ce' })).status === 200, 'il écrit une traduction dans sa langue');
  ok((await call(ADMIN, 'GET', '/api/state')).json.tr.dyu[K1] === 'I ni ce', 'la traduction est bien enregistrée');
  ok((await call(A.code, 'PUT', '/api/tr', { code: 'bci', key: K1, text: 'x' })).status === 403, 'écrire dans une autre langue : refusé');
  ok((await call(A.code, 'PUT', '/api/tr', { code: 'dyu', key: 'cle.inconnue', text: 'x' })).status === 404, 'clé inconnue : refusé');
  ok((await call(A.code, 'POST', '/api/langs', { name: 'Z', code: 'zzz' })).status === 403, 'créer une langue : réservé à l\'administrateur');
  ok((await call(A.code, 'DELETE', '/api/langs/dyu', { confirm: 'Dioula' })).status === 403, 'supprimer une langue : réservé à l\'administrateur');
  ok((await call(A.code, 'GET', '/api/access')).status === 403 && (await call(A.code, 'POST', '/api/access', { lang: 'dyu', label: 'x' })).status === 403, 'gérer les accès : réservé à l\'administrateur');
  ok((await call(A.code, 'GET', '/api/export')).status === 403, 'export : réservé à l\'administrateur');
  ok((await call(A.code, 'POST', '/api/fr', { data: {}, apply: true })).status === 403, 'modifier le français : réservé à l\'administrateur');
  ok((await call(A.code, 'GET', `/audio/bci/${K1}.mp3`)).status === 403, 'écouter les voix d\'une autre langue : refusé');
  ok((await call(A.code, 'PUT', `/api/audio/dyu/${encodeURIComponent('../../secret')}`, Buffer.alloc(500), true)).status === 404, 'nom de fichier piégé (../) : refusé');
  ok((await call(A.code, 'PUT', '/api/tr', { code: 'dyu', key: K1, text: 'x'.repeat(2001) })).status === 400, 'texte démesuré : refusé');
  const bText = KH && (await call(B.code, 'PUT', '/api/tr', { code: 'bci', key: KH, text: 'Baoulé avec accolades' })).status === 200; ok(bText, 'un autre contributeur travaille dans sa propre langue');

  // ---------- voix ----------
  const wav = join(work, 't.wav'); execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', wav]);
  const up = await call(A.code, 'PUT', `/api/audio/dyu/${encodeURIComponent(K1)}`, readFileSync(wav), true); ok(up.status === 200, 'enregistrement (wav) accepté');
  const mp3 = join(dataDir, 'audio/dyu', `${K1}.mp3`); const head = existsSync(mp3) ? readFileSync(mp3).subarray(0, 3) : Buffer.alloc(3);
  ok(existsSync(mp3) && ((head[0] === 0x49 && head[1] === 0x44) || head[0] === 0xff), 'converti en vrai mp3');
  const got = await call(A.code, 'GET', `/audio/dyu/${encodeURIComponent(K1)}.mp3`); ok(got.status === 200 && got.headers.get('content-type') === 'audio/mpeg' && got.buf.length > 500, 'la voix s\'écoute avec le code d\'accès');
  ok((await call(null, 'GET', `/audio/dyu/${encodeURIComponent(K1)}.mp3`)).status === 401, 'sans code, pas d\'écoute');
  ok((await call(A.code, 'PUT', `/api/audio/dyu/${encodeURIComponent(K1)}`, Buffer.alloc(50), true)).status === 400, 'enregistrement vide : refusé');
  ok((await call(A.code, 'PUT', `/api/audio/dyu/${encodeURIComponent(K1)}`, Buffer.from('ceci n\'est pas de l\'audio, vraiment pas '.repeat(20)), true)).status === 400, 'fichier qui n\'est pas de l\'audio : refusé');
  ok(existsSync(mp3), 'l\'ancienne voix est toujours là après un fichier refusé');
  ok((await call(A.code, 'PUT', `/api/audio/dyu/${encodeURIComponent(K1)}`, readFileSync(wav), true)).status === 200 && existsSync(join(dataDir, '_corbeille/audio/dyu')) && readdirSync(join(dataDir, '_corbeille/audio/dyu')).length === 1, 'remplacer une voix garde l\'ancienne de côté');
  ok((await call(A.code, 'PUT', `/api/audio/dyu/${encodeURIComponent(K2)}`, readFileSync(wav), true)).status === 200, 'deuxième voix');
  ok((await call(A.code, 'DELETE', `/api/audio/dyu/${encodeURIComponent(K2)}`)).status === 200 && !existsSync(join(dataDir, 'audio/dyu', `${K2}.mp3`)), 'suppression d\'une voix (gardée dans la corbeille)');

  // clés avec accents, espaces et apostrophes (les symptômes : « sym.perte d'appétit ») : elles servent de noms de fichiers
  const KA = keys.find((k) => /\s/.test(k) && /'/.test(k)) ?? keys.find((k) => /[^\x00-\x7f]/.test(k)); ok(!!KA, 'le français contient bien des clés avec accents/espaces : ' + KA);
  ok((await call(A.code, 'PUT', '/api/tr', { code: 'dyu', key: KA, text: 'symptôme en dioula' })).status === 200, 'traduire une phrase dont la clé a des accents/espaces/apostrophes');
  ok((await call(A.code, 'PUT', `/api/audio/dyu/${encodeURIComponent(KA)}`, readFileSync(wav), true)).status === 200 && existsSync(join(dataDir, 'audio/dyu', `${KA}.mp3`)), 'enregistrer la voix de cette phrase');
  ok((await call(A.code, 'GET', `/audio/dyu/${encodeURIComponent(KA)}.mp3`)).status === 200, 'écouter la voix de cette phrase');
  for (const evilKey of ['constructor', '__proto__', 'toString']) ok((await call(A.code, 'PUT', '/api/tr', { code: 'dyu', key: evilKey, text: 'x' })).status === 404, `clé piégée « ${evilKey} » : refusée`);
  ok((await call(A.code, 'PUT', `/api/audio/dyu/${encodeURIComponent('a/b')}`, readFileSync(wav), true)).status === 404 && (await call(A.code, 'PUT', `/api/audio/dyu/${encodeURIComponent('..\\x')}`, readFileSync(wav), true)).status === 404, 'clés avec « / » ou « \\ » : refusées');

  // ---------- français de référence ----------
  const newFr = { ...fr, 'say.nouvelle.phrase': 'Une toute nouvelle phrase' }; delete newFr[keys.at(-1)];
  const dry = (await call(ADMIN, 'POST', '/api/fr', { data: newFr, apply: false })).json; ok(dry.added === 1 && dry.removed === 1 && !dry.applied, 'aperçu des différences du français');
  ok((await call(ADMIN, 'GET', '/api/state')).json.words.length === keys.length, 'l\'aperçu ne change rien');
  ok((await call(ADMIN, 'POST', '/api/fr', { data: { a: 1 }, apply: true })).status === 400 && (await call(ADMIN, 'POST', '/api/fr', { data: ['x'], apply: true })).status === 400, 'fichier français invalide : refusé');
  ok((await call(ADMIN, 'POST', '/api/fr', { data: newFr, apply: true })).json.applied === true, 'français mis à jour');
  ok((await call(A.code, 'GET', '/api/state')).json.words.some((w) => w.key === 'say.nouvelle.phrase'), 'la nouvelle phrase apparaît chez le contributeur');
  ok((await call(ADMIN, 'POST', '/api/fr', { data: fr, apply: true })).json.applied, 'français remis comme avant');

  // ---------- export ----------
  const ex = await call(ADMIN, 'GET', '/api/export'); ok(ex.status === 200 && ex.headers.get('content-type') === 'application/zip' && /atelier-export-\d{4}-\d\d-\d\d\.zip/.test(ex.headers.get('content-disposition')), 'export zip téléchargeable');
  const zipFile = join(work, 'export.zip'); writeFileSync(zipFile, ex.buf);
  const entries = readZip(ex.buf), names = entries.map((e) => e.name);
  ok(names.some((n) => n.endsWith('/manifest.json')) && names.some((n) => n.endsWith('/langues.txt')) && names.some((n) => n.endsWith(`/audio/dyu/${K1}.mp3`)) && names.some((n) => n.endsWith('/i18n/dyu.json')), 'le zip contient manifeste, langues, textes et voix');
  try { execFileSync('unzip', ['-tq', zipFile], { stdio: 'pipe' }); ok(true, 'le zip est valide pour l\'outil « unzip »'); } catch (e) { ok(!/not found|ENOENT/.test(String(e)), 'le zip est valide pour l\'outil « unzip »'); }
  const evil = makeZip([{ name: 'x/manifest.json', data: Buffer.from('{}') }, { name: '../evil.txt', data: Buffer.from('x') }]); let blocked = false; try { readZip(evil); } catch { blocked = true; } ok(blocked, 'zip avec chemin piégé (../) refusé à la lecture');

  // ---------- import dans une COPIE du projet ----------
  const proj = join(work, 'projet'); mkdirSync(proj);
  for (const d of ['scripts', 'studio', 'studio-online', 'src/i18n', 'ajoutelangue', 'public']) cpSync(join(web, d), join(proj, d), { recursive: true, filter: (p) => !/studio-online[\\/](dist|\.data|\.dev-seed)/.test(p) });
  writeFileSync(join(proj, 'package.json'), '{"type":"module"}');
  const { importAtelier } = await import(pathToFileURL(join(proj, 'scripts/importer-atelier.mjs')).href);
  const dyuBefore = readFileSync(join(proj, 'src/i18n/dyu.json'), 'utf8');
  const csvBefore = readFileSync(join(proj, 'src/i18n/translations.csv'), 'utf8');
  const sim = importAtelier(zipFile, { simulate: true, log: () => {} });
  ok(readFileSync(join(proj, 'src/i18n/dyu.json'), 'utf8') === dyuBefore && readFileSync(join(proj, 'src/i18n/translations.csv'), 'utf8') === csvBefore && !existsSync(join(proj, 'public/audio/dyu', `${K1}.mp3`)), 'simulation : rien n\'est écrit');
  const simD = sim.find((r) => r.code === 'dyu'); ok(simD.textsNew >= 2 && simD.voicesNew === 2, 'simulation : annonce 2 voix et des textes nouveaux');
  const lines = []; const rep = importAtelier(zipFile, { log: (l) => lines.push(l) });
  const dyu = JSON.parse(readFileSync(join(proj, 'src/i18n/dyu.json'), 'utf8'));
  ok(dyu[K1] === 'I ni ce' && dyu[K2] === 'texte dioula existant', 'textes fusionnés : nouveau ajouté, ancien conservé');
  ok(existsSync(join(proj, 'public/audio/dyu', `${K1}.mp3`)), 'voix copiée dans public/audio');
  ok(existsSync(join(proj, 'public/audio/dyu', `${KA}.mp3`)) && dyu[KA] === 'symptôme en dioula', 'voix et texte d\'une phrase à clé accentuée importés sous le bon nom');
  const decomposed = makeZip([{ name: 'e/manifest.json', data: Buffer.from(JSON.stringify({ format: 1, langs: [{ code: 'dyu', label: 'Dioula' }] })) }, { name: `e/audio/dyu/${KA.normalize('NFD')}.mp3`, data: readFileSync(join(proj, 'public/audio/dyu', `${K1}.mp3`)) }]);
  const dzip = join(work, 'nfd.zip'); writeFileSync(dzip, decomposed); const dr = importAtelier(dzip, { simulate: true, log: () => {} }).find((r) => r.code === 'dyu');
  ok(dr.voicesSkipped === 0 && dr.voicesNew + dr.voicesReplaced + dr.voicesSame === 1, 'nom de fichier à accents « décomposés » (autre outil de zip) reconnu');
  ok(readFileSync(join(proj, 'src/i18n/translations.csv'), 'utf8').includes('I ni ce'), 'texte aussi mis dans translations.csv (le CSV l\'emporte sur le JSON)');
  ok(readdirSync(join(proj, 'ajoutelangue/_corbeille')).some((d) => d.startsWith('avant-import-')), 'copie de sécurité faite avant l\'import');
  ok(readFileSync(join(proj, 'ajoutelangue/langues.txt'), 'utf8').includes('Sénoufo;sef') && readFileSync(join(proj, 'src/i18n/langues.gen.ts'), 'utf8').includes('"sef"'), 'nouvelle langue ajoutée à langues.txt et à l\'application');
  const again = importAtelier(zipFile, { log: () => {} }); const ag = again.find((r) => r.code === 'dyu'); ok(ag.textsNew === 0 && ag.textsChanged === 0 && ag.voicesNew === 0 && ag.voicesReplaced === 0 && ag.voicesSame === 2, 'importer deux fois ne change rien de plus');
  const bad = makeZip([{ name: 'e/manifest.json', data: Buffer.from(JSON.stringify({ format: 1, langs: [{ code: 'dyu', label: 'Dioula' }] })) }, { name: `e/audio/dyu/${K2}.mp3`, data: Buffer.from('pas un mp3 '.repeat(40)) }, { name: 'e/audio/dyu/cle.inconnue.mp3', data: readFileSync(join(proj, 'public/audio/dyu', `${K1}.mp3`)) }]);
  const badFile = join(work, 'bad.zip'); writeFileSync(badFile, bad); const br = importAtelier(badFile, { log: () => {} }).find((r) => r.code === 'dyu');
  ok(br.voicesSkipped === 2 && !existsSync(join(proj, 'public/audio/dyu', `${K2}.mp3`)), 'faux mp3 et clé inconnue : ignorés');
  let notExport = false; try { importAtelier(join(work, 'seed'), { simulate: true, log: () => {} }); } catch { notExport = true; } ok(notExport, 'un dossier qui n\'est pas un export est refusé');

  // ---------- renommer / supprimer une langue ----------
  ok((await call(ADMIN, 'PUT', '/api/langs/dyu', { name: 'Dioula', code: 'jul' })).status === 200, 'abréviation modifiée');
  const sj = (await call(A.code, 'GET', '/api/state')).json; ok(sj.langs[0].code === 'jul' && sj.tr.jul[K1] === 'I ni ce' && sj.audio.jul.includes(K1), 'le code d\'accès, les textes et les voix suivent le changement');
  ok((await call(ADMIN, 'DELETE', '/api/langs/sef', { confirm: 'pas le bon nom' })).status === 400, 'suppression sans le bon nom : refusée');
  const del = await call(ADMIN, 'DELETE', '/api/langs/bci', { confirm: 'baoulé' }); ok(del.status === 200 && !del.json.langs.some((l) => l.code === 'bci'), 'suppression avec le bon nom');
  ok((await call(B.code, 'GET', '/api/state')).status === 401, 'les accès d\'une langue supprimée sont révoqués');
  ok(readdirSync(join(dataDir, '_corbeille')).some((d) => d.startsWith('bci-')), 'la langue supprimée est gardée dans la corbeille');
  const list = (await call(ADMIN, 'GET', '/api/access')).json; ok(list.every((a) => !('hash' in a)) && list.find((x) => x.label === 'Koffi').revokedAt, 'la liste des accès ne montre jamais les codes, et indique les révoqués');
  const rv = await call(ADMIN, 'DELETE', `/api/access/${A.id}`); ok(rv.status === 200 && (await call(A.code, 'GET', '/api/state')).status === 401, 'accès révoqué : le code ne marche plus');
  ok((await call(ADMIN, 'POST', '/api/access', { lang: 'jul', label: 'Awa bis' })).status === 201, 'on peut créer un nouvel accès après une révocation');
  rmSync(join(dataDir, '..', 'x'), { recursive: true, force: true });

  // ---------- parcours dans le navigateur ----------
  const dir2 = join(work, 'data2');
  const server2 = createOnline({ adminCode: ADMIN, dataDir: dir2, uiDir, frPath: join(web, 'src/i18n/fr.json'), seedDir: seed, quiet: true });
  await new Promise((r) => server2.listen(0, '127.0.0.1', r)); const b2 = `http://127.0.0.1:${server2.address().port}`;
  const errors = [];
  const ctxA = await browser.newContext({ permissions: ['microphone'] }); const pa = await ctxA.newPage(); pa.on('pageerror', (e) => errors.push(e.message));
  await pa.goto(b2); await pa.waitForSelector('.login');
  await pa.fill('input[aria-label="Code d\'accès"]', 'FAUX-CODE-0000'); await pa.click('.login .pri'); await pa.waitForSelector('.login .err');
  ok(/incorrect/.test(await pa.locator('.login .err').innerText()), 'navigateur : mauvais code → message clair');
  // l'administrateur crée un accès depuis l'interface
  const ctxAdmin = await browser.newContext({ acceptDownloads: true }); const adm = await ctxAdmin.newPage(); adm.on('pageerror', (e) => errors.push(e.message));
  await adm.goto(b2); await adm.fill('input[aria-label="Code d\'accès"]', ADMIN); await adm.click('.login .pri'); await adm.waitForSelector('.top .tabs');
  ok(await adm.locator('.langs li').count() === 2, 'navigateur : l\'administrateur voit les 2 langues');
  await adm.click('.tabs >> text=Accès'); await adm.fill('.panel input[placeholder^="Awa"]', 'Moussa (voix dioula)'); await adm.selectOption('.panel select', 'dyu'); await adm.click('text=Créer l\'accès');
  await adm.waitForSelector('[data-testid=code]'); const uiCode = (await adm.locator('[data-testid=code]').innerText()).trim();
  ok(/^DYU-/.test(uiCode), 'navigateur : code affiché une seule fois : ' + uiCode);
  await adm.click('text=J\'ai noté le code, fermer'); await adm.waitForSelector('table.acc td:has-text("Moussa")');
  ok(await adm.locator('[data-testid=code]').count() === 0 && !(await adm.locator('table.acc').innerText()).includes(uiCode), 'navigateur : le code n\'est plus visible après fermeture');
  // le contributeur se connecte avec ce code
  await pa.fill('input[aria-label="Code d\'accès"]', uiCode); await pa.click('.login .pri'); await pa.waitForSelector('.words button');
  ok(/Dioula/.test(await pa.locator('.top h1').innerText()) && await pa.locator('.top .tabs').count() === 0 && await pa.locator('.langs').count() === 0, 'navigateur : le contributeur voit sa langue, sans onglets ni gestion des langues');
  await pa.locator('.words button').first().click(); await pa.waitForSelector('.detail textarea'); const k1 = await pa.locator('.frbig small').innerText();
  await pa.fill('.detail textarea', 'Bonjour en dioula'); await pa.click('text=Enregistrer le texte'); await pa.waitForSelector('.ok');
  ok(JSON.parse(readFileSync(join(dir2, 'tr/dyu.json'), 'utf8'))[k1] === 'Bonjour en dioula', 'navigateur : texte enregistré sur le serveur');
  await pa.click('text=🎤 Enregistrer'); await pa.waitForTimeout(1500); await pa.click('text=⏹ Arrêter'); await pa.waitForSelector('text=Valider cet enregistrement'); await pa.click('text=Valider cet enregistrement'); await pa.waitForSelector('text=Voix enregistrée');
  await pa.waitForTimeout(1500); ok(existsSync(join(dir2, 'audio/dyu', `${k1}.mp3`)), 'navigateur : voix du micro enregistrée en mp3');
  await pa.waitForSelector('.detail audio'); await pa.waitForFunction(() => document.querySelector('.detail audio')?.src.startsWith('blob:'));
  ok(true, 'navigateur : la voix se recharge et se lit (avec le code, via blob)');
  await pa.reload(); await pa.waitForSelector('.words button'); ok(true, 'navigateur : le code est retenu après rechargement');
  ok(await pa.locator('.words .key').first().isVisible(), 'navigateur : la clé de chaque phrase est affichée (pour distinguer les doublons)');
  await pa.fill('input[type=search]', 'Mes animaux'); await pa.locator('.words button', { hasText: 'say.myAnimals' }).click(); await pa.waitForSelector('.detail textarea');
  ok(/lu par la voix/.test(await pa.locator('.detail .hint').innerText()), 'navigateur : une phrase de voix est signalée « lue par la voix, pas affichée à l\'écran »');
  await pa.fill('.detail textarea', 'ne ka bɛgɛnw'); await pa.click('text=Enregistrer le texte'); await pa.waitForSelector('[data-testid=twins]');
  const twinTxt = await pa.locator('[data-testid=twins]').innerText(); ok(/tile\.myAnimals/.test(twinTxt) && /nav\.myAnimals/.test(twinTxt), 'navigateur : propose de reprendre la traduction pour les textes à l\'écran au même français');
  await pa.click('[data-testid=twins] button'); await pa.waitForSelector('.dialog'); await pa.click('.dialog .pri'); await pa.waitForSelector('text=Traduction reprise');
  const trNow = JSON.parse(readFileSync(join(dir2, 'tr/dyu.json'), 'utf8')); ok(trNow['tile.myAnimals'] === 'ne ka bɛgɛnw' && trNow['nav.myAnimals'] === 'ne ka bɛgɛnw' && trNow['say.myAnimals'] === 'ne ka bɛgɛnw', 'navigateur : traduction reprise pour les libellés de l\'écran, enregistrée sur le serveur');
  await pa.waitForTimeout(300); ok(await pa.locator('[data-testid=twins]').count() === 0, 'navigateur : la proposition disparaît une fois appliquée');
  ok(await pa.locator('select[aria-label="Quelles phrases"]').inputValue() === 'tout', 'navigateur : l\'atelier ouvre sur « Tous les textes de l\'app »');
  // téléphone : liste puis fiche
  const ctxM = await browser.newContext({ viewport: { width: 390, height: 800 } }); const pm = await ctxM.newPage(); pm.on('pageerror', (e) => errors.push(e.message));
  await pm.goto(b2); await pm.fill('input[aria-label="Code d\'accès"]', uiCode); await pm.click('.login .pri'); await pm.waitForSelector('.words button');
  ok(await pm.locator('.detail').count() === 0 || !(await pm.locator('.detail').isVisible()), 'téléphone : au début, seulement la liste');
  await pm.locator('.words button').first().click(); await pm.waitForSelector('.detail textarea');
  ok(!(await pm.locator('.words').isVisible()) && await pm.locator('.back').isVisible(), 'téléphone : la fiche remplace la liste, avec un bouton retour');
  await pm.click('.back'); await pm.waitForSelector('.words button'); ok(true, 'téléphone : retour à la liste');
  ok(await pm.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'téléphone : pas de défilement horizontal');
  // l'admin révoque : le contributeur est renvoyé à la connexion
  await adm.click('table.acc tr:has-text("Moussa") button:has-text("Révoquer")'); await adm.click('.dialog .solid'); await adm.waitForSelector('table.acc tr:has-text("Moussa") .pill.rev');
  await pa.reload(); await pa.waitForSelector('.login'); ok(true, 'navigateur : accès révoqué → retour à l\'écran de connexion');
  // export depuis l'interface
  await adm.click('.tabs >> text=Export'); const [dl] = await Promise.all([adm.waitForEvent('download'), adm.click('text=Télécharger l\'export')]);
  const dlPath = join(work, 'dl.zip'); await dl.saveAs(dlPath); ok(/atelier-export-/.test(dl.suggestedFilename()) && readZip(readFileSync(dlPath)).some((e) => e.name.endsWith('/manifest.json')), 'navigateur : export zip téléchargé depuis l\'interface');
  ok(errors.length === 0, 'aucune erreur JavaScript dans la console' + (errors.length ? ' : ' + errors[0] : ''));
  await ctxA.close(); await ctxAdmin.close(); await ctxM.close(); server2.close();
} catch (e) { console.error(e); fails++; } finally { await browser.close(); server.close(); rmSync(work, { recursive: true, force: true }); }
console.log(fails ? `\n${fails} échec(s)` : '\nAtelier en ligne : tout est OK'); process.exit(fails ? 1 : 0);
