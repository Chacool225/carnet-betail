// Mode hors ligne : préparer le téléphone, couper le réseau, retrouver fiches / listes / scanner, agir sans réseau, renvoi au retour du réseau.
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';

import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMock } from './mock-server.mjs';
const { chromium } = createRequire(import.meta.url)('playwright');
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const mock = createMock({ staticDir: join(root, 'dist') });
await new Promise((r) => mock.server.listen(0, r));
const base = `http://localhost:${mock.server.address().port}`;
const browser = await chromium.launch();
let fails = 0; const ok = (c, m) => { console.log(`${c ? 'OK  ' : 'FAIL'} ${m}`); if (!c) fails++; };
const ctx = await browser.newContext({ viewport: { width: 390, height: 850 } });
await ctx.addInitScript(() => { window.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; } }; Object.defineProperty(window, 'speechSynthesis', { value: { cancel() {}, speak() {} } }); localStorage.setItem('carnet.tuto.x', '1'); });
const page = await ctx.newPage(); const errors = []; page.on('pageerror', (e) => errors.push(e.message));
const btn = (n) => page.getByRole('button', { name: n, exact: true });
const go = (hash) => page.evaluate((h) => { location.hash = h; }, hash);
try {
  await page.goto(base); await page.waitForURL('**/#/connexion');
  await page.fill('input[autocomplete=username]', '0712345678'); await page.fill('input[type=password]', 'Demo1234!'); await page.click('button.pri');
  await page.waitForSelector('.app');
  await page.goto(base + '/#/profil'); await page.getByLabel(/Mode simple/).click(); await page.waitForTimeout(500);
  ok(await page.getByText('Travailler sans réseau').count() >= 1, 'carte « Travailler sans réseau » dans le profil');
  await page.goto(base + '/#/animaux/nouveau'); await btn('Bovin').click(); await btn('Suivant').click(); await page.getByRole('textbox', { name: 'Bovin' }).fill('Bayard'); await btn('Suivant').click(); await btn('Envoyer').click(); await page.waitForTimeout(900);
  const an = mock.animals.find((a) => a.name === 'Bayard');
  // préparer
  await go('#/envoi'); await page.waitForSelector('.offline-simple');
  ok(await page.getByText("Rien n'est encore enregistré").count() === 1, 'avant : « rien n\'est enregistré »');
  await page.getByRole('button', { name: /Préparer le téléphone/ }).click(); await page.waitForSelector('text=Préparé le', { timeout: 15000 });
  const prep = await page.evaluate(() => Object.entries(localStorage).filter(([k]) => k.startsWith('carnet.prepared.')).map(([, v]) => JSON.parse(v))[0]);
  ok(prep && prep.animals >= 1, 'préparation faite : ' + JSON.stringify(prep));
  ok(await page.evaluate((id) => Object.keys(localStorage).some((k) => k.endsWith(`/animals/${id}/health-summary`)), an.id), 'fiche et santé de l\'animal enregistrées sur le téléphone');
  // réseau coupé
  await ctx.setOffline(true); await page.waitForTimeout(300);
  await go('#/animaux/' + an.id); await page.waitForSelector('.scards', { timeout: 8000 });
  ok(await page.locator('.tiles .tile').count() === 6, 'sans réseau : fiche et boutons affichés');
  ok(await page.getByText(/Fiche enregistrée le/).count() === 1, 'sans réseau : « fiche enregistrée le … »');
  await go('#/alertes'); await page.waitForSelector('.sdone, .scards'); await page.waitForTimeout(300);
  ok(await page.getByText(/sans réseau\)/).count() >= 1, 'sans réseau : alertes lues depuis le téléphone');
  await go('#/scan'); await page.waitForSelector('.scan-big');
  await page.fill('.scan-big input', an.code); await page.click('.scan-big .btn.pri'); await page.waitForSelector('.scard', { timeout: 8000 });
  ok(await page.locator('.scard', { hasText: 'Bayard' }).count() === 1, 'sans réseau : le scanner retrouve l\'animal dans la liste préparée');
  // agir sans réseau
  await go('#/animaux/' + an.id); await page.waitForSelector('.tiles');
  await page.getByRole('button', { name: /Soin ou vaccin/ }).first().click(); await page.waitForTimeout(400);
  await btn('Un vaccin').click(); await btn('Suivant').click(); await btn('Envoyer').click(); await page.waitForTimeout(800);
  ok(await page.getByText(/à envoyer/).count() >= 1, 'sans réseau : « 1 à envoyer » bien visible');
  ok(!mock.events.some((e) => e.animalId === an.id), 'le soin n\'est pas encore parti');
  // retour du réseau
  await ctx.setOffline(false); await page.evaluate(() => window.dispatchEvent(new Event('online'))); await page.waitForTimeout(2500);
  ok(mock.events.some((e) => e.animalId === an.id && e.type === 'vaccin'), 'retour du réseau : le soin part tout seul');
  ok(errors.length === 0, 'aucune erreur JS ' + errors.join('|'));
} catch (e) { console.log('FAIL exception', e.message); fails++; await page.screenshot({ path: join(tmpdir(), 'horsligne.png') }); }
await browser.close(); mock.server.close();
process.exit(fails ? 1 : 0);
