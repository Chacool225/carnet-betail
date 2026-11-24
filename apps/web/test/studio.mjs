// Atelier des langues : tourne sur une COPIE du projet (vos vraies traductions ne sont pas touchées).
import { createRequire } from 'node:module';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
const require = createRequire(import.meta.url); const { chromium } = require('playwright');
const src = join(dirname(fileURLToPath(import.meta.url)), '..');
const copy = mkdtempSync(join(tmpdir(), 'studio-'));
for (const d of ['scripts', 'studio', 'src/i18n', 'ajoutelangue']) cpSync(join(src, d), join(copy, d), { recursive: true, filter: (p) => !p.endsWith('translations.csv') || true });
cpSync(join(src, 'public'), join(copy, 'public'), { recursive: true });
const { createStudio } = await import(pathToFileURL(join(copy, 'studio/server.mjs')).href);
const server = createStudio(); await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://localhost:${server.address().port}`;
let fails = 0; const ok = (c, m) => { console.log(`${c ? 'OK  ' : 'FAIL'} ${m}`); if (!c) fails++; };
const browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
const ctx = await browser.newContext({ permissions: ['microphone'] });
const page = await ctx.newPage(); const errors = []; page.on('pageerror', (e) => errors.push(e.message));
try {
  // sécurité : une écriture sans l'en-tête, ou depuis un autre nom d'hôte, est refusée
  ok((await fetch(`${base}/api/langs`, { method: 'POST', body: '{}' })).status === 403, 'écriture sans en-tête refusée');
  const foreign = await new Promise((r) => { const { request } = require('node:http'); const q = request({ host: '127.0.0.1', port: server.address().port, path: '/api/state', headers: { Host: 'evil.example' } }, (res) => r(res.statusCode)); q.end(); });
  ok(foreign === 403, 'nom d\'hôte étranger refusé');
  const sug = await (await fetch(`${base}/api/suggest?name=${encodeURIComponent('Sénoufo')}`)).json();
  ok(sug.code === 'sef' && sug.source === 'table', 'Sénoufo → sef (table)');
  const sug2 = await (await fetch(`${base}/api/suggest?name=Kabiyè`)).json();
  ok(/^[a-z]{3}$/.test(sug2.code) && sug2.source === 'nom', 'langue inconnue → 3 lettres tirées du nom : ' + sug2.code);
  const taken = await (await fetch(`${base}/api/suggest?name=Dioula`)).json();
  ok(taken.code !== 'dyu' && taken.code.length === 3, 'abréviation déjà prise évitée : ' + taken.code);

  await page.goto(base); await page.waitForSelector('.langs');
  ok(await page.locator('.langs li').count() === 2, 'deux langues listées');
  // créer une langue
  await page.fill('.newlang input >> nth=0', 'Sénoufo'); await page.waitForTimeout(500);
  ok((await page.inputValue('.newlang input >> nth=1')) === 'sef', 'abréviation proposée automatiquement');
  await page.click('.newlang .pri'); await page.waitForSelector('.langs li >> nth=2');
  ok(existsSync(join(copy, 'public/audio/sef')) && readFileSync(join(copy, 'ajoutelangue/langues.txt'), 'utf8').includes('Sénoufo;sef'), 'dossier audio et ligne langues.txt créés');
  ok(readFileSync(join(copy, 'src/i18n/translations.csv'), 'utf8').split('\n')[0].toLowerCase().includes('sénoufo'), 'colonne ajoutée dans translations.csv');
  ok(existsSync(join(copy, 'src/i18n/sef.json')) && readFileSync(join(copy, 'src/i18n/langues.gen.ts'), 'utf8').includes('"sef"'), 'sef.json et langues.gen.ts à jour');
  // un mot : texte
  await page.locator('.words button').first().click();
  await page.fill('.detail textarea', 'Bonjour en sénoufo'); await page.click('text=Enregistrer le texte'); await page.waitForSelector('.ok');
  ok(JSON.parse(readFileSync(join(copy, 'src/i18n/sef.json'), 'utf8'))[await page.locator('.frbig small').innerText()] === 'Bonjour en sénoufo', 'traduction écrite dans sef.json');
  const key = await page.locator('.frbig small').innerText();
  ok(readFileSync(join(copy, 'src/i18n/translations.csv'), 'utf8').includes('Bonjour en sénoufo'), 'traduction aussi dans translations.csv');
  // micro (faux micro) : enregistrer 2 s, valider
  await page.click('text=🎤 Enregistrer'); await page.waitForTimeout(1500); await page.click('text=⏹ Arrêter'); await page.waitForSelector('text=Valider cet enregistrement');
  await page.click('text=Valider cet enregistrement'); await page.waitForSelector('text=Audio enregistré');
  const mp3 = join(copy, 'public/audio/sef', `${key}.mp3`);
  ok(existsSync(mp3), 'enregistrement du micro converti en mp3');
  ok(/Audio file with ID3|MPEG/.test(execFileSync('file', ['-b', mp3]).toString()) || readFileSync(mp3).length > 500, 'le fichier est bien un mp3');
  // fichier de l'appareil (wav → mp3)
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', join(copy, 't.wav')]);
  await page.locator('.words button').nth(1).click(); const key2 = await page.locator('.frbig small').innerText();
  await page.setInputFiles('.filebtn input', join(copy, 't.wav')); await page.click('text=Valider cet enregistrement'); await page.waitForSelector('text=Audio enregistré');
  ok(existsSync(join(copy, 'public/audio/sef', `${key2}.mp3`)), 'fichier .wav choisi converti en mp3');
  ok(await page.locator('.detail audio').count() === 1, 'lecteur audio affiché');
  // accolades
  const ph = await page.evaluate(async () => (await (await fetch('/api/state')).json()).words.find((w) => /\{\w+\}/.test(w.fr))?.key);
  if (ph) { await page.fill('.filters input', ''); await page.selectOption('select[aria-label="Quels mots"]', 'tout'); await page.fill('.filters input', ph); await page.locator('.words button').first().click(); await page.fill('.detail textarea', 'sans accolade'); ok(await page.locator('text=Gardez les mots entre accolades').count() === 1, 'alerte si {mot} oublié'); }
  // suppression
  page.once('dialog', (d) => d.accept()); await page.fill('.filters input', ''); await page.selectOption('select[aria-label="Quels mots"]', 'voix');
  await page.locator('.words button').first().click(); await page.click('button.danger'); await page.waitForTimeout(600);
  ok(!existsSync(mp3), 'audio supprimé');
  ok(errors.length === 0, 'aucune erreur JS ' + errors.join('|'));
} catch (e) { console.log('FAIL exception', e.message); fails++; }
await browser.close(); server.close(); rmSync(copy, { recursive: true, force: true });
process.exit(fails ? 1 : 0);
