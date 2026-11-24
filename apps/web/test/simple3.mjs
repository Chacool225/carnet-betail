// Mode simple, partie 3 : alertes, historique, marché, scanner, messages, envois en grosses cartes avec voix.
import { createRequire } from 'node:module';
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
await ctx.addInitScript(() => { window.__said = []; window.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; } }; Object.defineProperty(window, 'speechSynthesis', { value: { cancel() {}, speak(u) { window.__said.push(u.text); } } }); localStorage.setItem('carnet.tuto.x', '1'); });
const page = await ctx.newPage(); const errors = []; page.on('pageerror', (e) => errors.push(e.message));
await page.route('**/api/alerts?**', (r) => r.fulfill({ json: { items: [{ id: 'a1', kind: 'vol', severity: 'haute', zone: { id: 'z', name: 'Korhogo' }, animal: null, title: 'Vol de bovins signalé', why: '', createdOn: new Date().toISOString(), handled: false }], total: 1, page: 1, limit: 20 } }));
const said = () => page.evaluate(() => window.__said);
try {
  await page.goto(base); await page.waitForURL('**/#/connexion');
  await page.fill('input[autocomplete=username]', '0712345678'); await page.fill('input[type=password]', 'Demo1234!'); await page.click('button.pri');
  await page.waitForSelector('.app');
  await page.goto(base + '/#/profil'); await page.getByLabel(/Mode simple/).click(); await page.waitForTimeout(500);
  // alertes
  await page.goto(base + '/#/alertes'); await page.waitForSelector('.scard'); await page.waitForTimeout(700);
  ok(await page.locator('.scard.red').count() === 1, 'alerte vol en carte rouge');
  ok((await said()).includes('Les alertes'), 'titre des alertes dit');
  await page.locator('.scard .sspeak').first().click(); await page.waitForTimeout(200);
  ok((await said()).some((s) => s.includes('Vol de bovins signalé')), 'titre de l\'alerte lu à voix haute');
  // historique
  await page.goto(base + '/#/historique'); await page.waitForSelector('.schips');
  ok(await page.locator('.schips .chip').count() === 4, 'filtres historique en grosses pastilles');
  // marché
  await page.goto(base + '/#/marche'); await page.waitForSelector('.tiles');
  ok(await page.locator('.tiles .tile').count() === 2, 'marché : deux grosses entrées');
  // scanner
  await page.goto(base + '/#/scan'); await page.waitForSelector('.scan-big');
  mock.animals.push({ id: 'an1', code: 'CI-BOV-00001', species: 'bovin', kind: 'individual', name: 'Bayard', status: 'actif', ownerId: 'x' });
  const code = 'CI-BOV-00001';
  await page.fill('.scan-big input', code); await page.click('.scan-big .btn.pri'); await page.waitForSelector('.scard');
  ok(await page.locator('.scard').count() === 1, 'scanner : fiche trouvée en carte');
  // messages
  await page.goto(base + '/#/notifications'); await page.waitForTimeout(700);
  ok(await page.locator('.scards, .sdone').count() >= 1, 'messages en grosses cartes ou état vide');
  // envois
  await page.goto(base + '/#/envoi'); await page.waitForTimeout(500);
  ok(await page.getByText('Tout est envoyé').count() >= 1, 'envois : tout est envoyé');
  ok(errors.length === 0, 'aucune erreur JS ' + errors.join('|'));
} catch (e) { console.log('FAIL exception', e.message); fails++; }
await browser.close(); mock.server.close();
process.exit(fails ? 1 : 0);
