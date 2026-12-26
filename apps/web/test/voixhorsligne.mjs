// Voix sans réseau : (1) la voix française choisie est une voix installée sur le téléphone, (2) les voix enregistrées se lisent depuis le cache, même en « 206 ».
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMock } from './mock-server.mjs';
import { writeAudioManifest } from '../scripts/audio-manifest.mjs';
const { chromium } = createRequire(import.meta.url)('playwright');
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
mkdirSync(join(root, 'dist/audio/dyu'), { recursive: true });
// Faux fichier mp3 (en-tête MPEG + du vide) : le test vérifie le cache et les réponses « 206 », pas le décodage ; pas besoin de ffmpeg.
writeFileSync(join(root, 'dist/audio/dyu/test.voix.mp3'), Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0x64]), Buffer.alloc(8600, 1)]));
writeFileSync(join(root, 'dist/audio/dyu/jamais.ecoute.mp3'), Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0x64]), Buffer.alloc(3000, 2)]));
const langs = writeAudioManifest(join(root, 'dist'));
const mock = createMock({ staticDir: join(root, 'dist') });
await new Promise((r) => mock.server.listen(0, r));
const base = `http://localhost:${mock.server.address().port}`;
const browser = await chromium.launch();
let fails = 0; const ok = (c, m) => { console.log(`${c ? 'OK  ' : 'FAIL'} ${m}`); if (!c) fails++; };
const ctx = await browser.newContext({ serviceWorkers: 'allow' });
await ctx.addInitScript(() => {
  window.__voices = [];
  const voices = [{ name: 'Google français', lang: 'fr-FR', localService: false }, { name: 'Voix du téléphone', lang: 'fr-FR', localService: true }];
  window.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; } };
  Object.defineProperty(window, 'speechSynthesis', { value: { getVoices: () => voices, addEventListener() {}, cancel() {}, speak(u) { window.__voices.push(u.voice?.name ?? 'défaut'); } } });
});
const page = await ctx.newPage(); const errors = []; page.on('pageerror', (e) => errors.push(e.message));
try {
  await page.goto(base); await page.waitForFunction(() => navigator.serviceWorker?.controller || navigator.serviceWorker?.ready.then(() => true), null, { timeout: 10000 });
  await page.evaluate(() => navigator.serviceWorker.ready); await page.reload(); await page.waitForTimeout(800);
  // téléchargement d'avance : un fichier que PERSONNE n'a écouté est déjà disponible hors ligne
  ok(langs.dyu.length === 2, 'la liste des voix contient les deux fichiers de test');
  await page.waitForTimeout(5000);
  await ctx.setOffline(true); await page.waitForTimeout(300);
  const never = await page.evaluate(async () => { const r = await fetch('/audio/dyu/jamais.ecoute.mp3'); return [r.status, (await r.arrayBuffer()).byteLength]; });
  ok(never[0] === 200 && never[1] === 3004, 'sans réseau : une voix jamais écoutée est déjà là (' + never.join(' ') + ')');
  await ctx.setOffline(false); await page.waitForTimeout(300);
  // voix enregistrée : mise en cache en ligne, puis lue hors ligne en « 206 »
  const online = await page.evaluate(async () => { const r = await fetch('/audio/dyu/test.voix.mp3'); return [r.status, (await r.arrayBuffer()).byteLength]; });
  ok(online[0] === 200 && online[1] > 1000, 'en ligne : le mp3 est servi (' + online[1] + ' octets)');
  await page.waitForTimeout(500);
  await ctx.setOffline(true); await page.waitForTimeout(300);
  const off = await page.evaluate(async () => { const r = await fetch('/audio/dyu/test.voix.mp3', { headers: { Range: 'bytes=0-99' } }); return [r.status, r.headers.get('content-range'), (await r.arrayBuffer()).byteLength]; });
  ok(off[0] === 206 && off[2] === 100 && /^bytes 0-99\//.test(off[1]), 'sans réseau : réponse partielle « 206 » depuis le cache : ' + off.join(' '));
  const full = await page.evaluate(async () => { const r = await fetch('/audio/dyu/test.voix.mp3'); return [r.status, (await r.arrayBuffer()).byteLength]; });
  ok(full[0] === 200 && full[1] === online[1], 'sans réseau : fichier entier lu depuis le cache');
  const missing = await page.evaluate(async () => (await fetch('/audio/dyu/inconnu.mp3')).status);
  ok(missing === 503, 'sans réseau, voix jamais préparée : pas de plantage (' + missing + ')');
  // voix française : en ligne voix par défaut ; sans réseau, voix installée sur l'appareil ; aucune voix locale → message clair
  await ctx.setOffline(false); await page.waitForTimeout(300);
  await page.goto(base + '/#/connexion'); await page.fill('input[autocomplete=username]', '0712345678'); await page.fill('input[type=password]', 'Demo1234!'); await page.click('button.pri');
  await page.waitForSelector('.app'); await page.goto(base + '/#/profil'); await page.getByLabel(/Mode simple/).click(); await page.waitForTimeout(600);
  await page.goto(base + '/#/alertes'); await page.waitForSelector('.sdone, .scards'); await page.waitForTimeout(500);
  await page.evaluate(() => { window.__voices.length = 0; });
  await page.locator('.speak').first().click(); await page.waitForTimeout(200);
  ok((await page.evaluate(() => window.__voices.at(-1))) === 'défaut', 'en ligne : voix par défaut du téléphone');
  await ctx.setOffline(true); await page.waitForTimeout(300);
  await page.locator('.speak').first().click(); await page.waitForTimeout(200);
  ok((await page.evaluate(() => window.__voices.at(-1))) === 'Voix du téléphone', 'sans réseau : voix installée sur le téléphone choisie');
  await page.evaluate(() => { const v = [{ name: 'Google français', lang: 'fr-FR', localService: false }]; window.speechSynthesis.getVoices = () => v; window.__voices.length = 0; });
  await page.locator('.speak').first().click(); await page.waitForTimeout(400);
  ok(await page.getByText(/Pas de voix française installée/).count() === 1, 'aucune voix installée : message qui explique quoi faire');
  // pastille « tout est installé » : rouge avant préparation, verte une fois tout en place
  await ctx.setOffline(false); await page.evaluate(() => { const v = [{ name: 'Voix du téléphone', lang: 'fr-FR', localService: true }]; window.speechSynthesis.getVoices = () => v; }); await page.goto(base + '/#/profil'); await page.waitForSelector('[data-testid=ready-dot]');
  ok((await page.getAttribute('[data-testid=ready-dot]', 'data-level')) === 'red', 'pastille ROUGE : rien n\'est encore préparé');
  ok(await page.getByTestId('ready-list').getByText(/Aucune donnée enregistrée/).count() === 1, 'la liste dit quoi faire');
  await page.getByRole('button', { name: /Préparer le téléphone/ }).click(); await page.waitForSelector('text=Préparé le', { timeout: 15000 });
  await page.waitForFunction(() => document.querySelector('[data-testid=ready-dot]')?.getAttribute('data-level') === 'green', null, { timeout: 12000 }).catch(() => undefined);
  ok((await page.getAttribute('[data-testid=ready-dot]', 'data-level')) === 'green', 'pastille VERTE : application, données, voix et voix française prêtes');
  await ctx.route('**/audio/manifest.json', (r) => r.fulfill({ json: { v: 'x', langs: { dyu: ['jamais.ecoute', 'test.voix', 'pas.telechargee'] } } }));
  await page.evaluate(() => window.dispatchEvent(new Event('carnet:prepared'))); await page.waitForTimeout(800);
  ok((await page.getAttribute('[data-testid=ready-dot]', 'data-level')) === 'orange', 'pastille ORANGE : une voix manque');
  ok(errors.length === 0, 'aucune erreur JS ' + errors.join('|'));
} catch (e) { console.log('FAIL exception', e.message); fails++; }
await browser.close(); mock.server.close();
process.exit(fails ? 1 : 0);
