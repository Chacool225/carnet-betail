// Mode simple, partie 4 : fiche d'un animal, soin, mise en vente, détail d'annonce + achat, demandes (accepter / refuser).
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
const btn = (n) => page.getByRole('button', { name: n, exact: true });
try {
  await page.goto(base); await page.waitForURL('**/#/connexion');
  await page.fill('input[autocomplete=username]', '0712345678'); await page.fill('input[type=password]', 'Demo1234!'); await page.click('button.pri');
  await page.waitForSelector('.app');
  await page.goto(base + '/#/profil'); await page.getByLabel(/Mode simple/).click(); await page.waitForTimeout(500);
  // un animal à moi
  await page.goto(base + '/#/animaux/nouveau'); await btn('Bovin').click(); await btn('Suivant').click(); await page.getByRole('textbox', { name: 'Bovin' }).fill('Bayard'); await btn('Suivant').click(); await btn('Envoyer').click(); await page.waitForTimeout(900);
  const an = mock.animals.find((a) => a.name === 'Bayard');
  await page.goto(base + '/#/animaux/' + an.id); await page.waitForSelector('.scards'); await page.waitForTimeout(500);
  ok(await page.locator('.scard.green').count() >= 1, 'fiche animal en grosses cartes');
  ok(await page.locator('.tiles .tile').count() === 6, 'six gros boutons d\'action');
  ok(await page.locator('.animal-head').count() === 0, 'plus de détails techniques à l\'écran');
  const nav = await page.locator('nav.bar').boundingBox();
  ok(nav && nav.height >= 48, 'barre de navigation du bas bien visible (hauteur ' + Math.round(nav?.height ?? 0) + ' px)');
  // soin : vaccin
  await page.getByRole('button', { name: /Soin ou vaccin/ }).first().click(); await page.waitForTimeout(500);
  await btn('Un vaccin').click(); await btn('Suivant').click(); await btn('Envoyer').click(); await page.waitForTimeout(900);
  ok(mock.events.some((e) => e.animalId === an.id && e.type === 'vaccin'), 'vaccin enregistré en 3 touches');
  // mise en vente
  await page.getByRole('button', { name: /Mettre en vente/ }).first().click(); await page.waitForTimeout(400);
  await btn('+').click(); await btn('+').click(); await btn('Suivant').click(); await btn('Envoyer').click(); await page.waitForTimeout(900);
  ok(mock.animals.find((a) => a.id === an.id).listing?.price === 6000, 'mise en vente à 6 000 FCFA (5 000 + 2 × 500 : 6 000)');
  ok(await page.getByText('Il est en vente').count() >= 1, 'carte « en vente » affichée');
  // détails complets
  await page.getByRole('button', { name: 'Voir tous les détails' }).click(); await page.waitForTimeout(400);
  ok(await page.locator('.animal-head').count() === 1, 'bouton « tous les détails » : fiche complète');
  // marché : détail + achat (un autre profil acheterait ; ici on vérifie l'écran de l'annonce)
  await page.goto(base + '/#/marche/00000000-0000-4000-8000-0000000000bb'); await page.waitForTimeout(900);
  ok(await page.locator('.scard').count() >= 1, 'détail de l\'annonce en cartes');
  // un acheteur (Koffi) fait une demande par l'API ; Awa la voit et l'accepte en un ✔
  const tok = (await (await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ identifier: '0700000099', password: 'Demo1234!' }) })).json()).accessToken;
  const rq = await fetch(`${base}/api/market/00000000-0000-4000-8000-0000000000bb/requests`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${tok}` }, body: JSON.stringify({ qty: 10 }) });
  ok(rq.status === 201, 'demande d\'achat de Koffi créée');
  // demandes
  await page.goto(base + '/#/demandes'); await page.waitForTimeout(700);
  ok(await page.locator('.schips .chip').count() === 2, 'demandes : deux grosses pastilles');
  ok(await page.locator('.scard').count() === 1 && await page.getByText('Koffi Yao').count() >= 1, 'demande reçue en carte');
  await page.getByRole('button', { name: /J'accepte/ }).click(); await page.waitForTimeout(900);
  ok(mock.stats.reqs[0].status === 'acceptee', 'accepter = un seul bouton, accord conclu');
  ok(await page.getByRole('link', { name: /0700000099/ }).count() === 1, 'téléphone de l\'acheteur en gros bouton');
  await page.getByRole('button', { name: /Les animaux sont remis/ }).click(); await page.waitForTimeout(300);
  ok(mock.stats.reqs[0].status === 'acceptee', 'conclure demande d\'abord une confirmation');
  await page.getByRole('button', { name: 'Envoyer', exact: true }).click(); await page.waitForTimeout(900);
  ok(mock.stats.reqs[0].status === 'conclue', 'vente conclue après ✔');
  ok(errors.length === 0, 'aucune erreur JS ' + errors.join('|'));
} catch (e) { console.log('FAIL exception', e.message); fails++; }
await browser.close(); mock.server.close();
process.exit(fails ? 1 : 0);
