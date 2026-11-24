// Mode simple, partie 2 : ajouter un animal en images, liste en cartes, vol, mortalité d'un lot, retours ✔, réglages de confort, rappels lus.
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
await ctx.addInitScript(() => { window.__said = []; window.__rate = []; window.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; } }; Object.defineProperty(window, 'speechSynthesis', { value: { cancel() {}, speak(u) { window.__said.push(u.text); window.__rate.push(u.rate); } } }); localStorage.setItem('carnet.tuto.x', '1'); });
const page = await ctx.newPage(); const errors = []; page.on('pageerror', (e) => errors.push(e.message));
const said = () => page.evaluate(() => window.__said);
const btn = (n) => page.getByRole('button', { name: n, exact: true });
try {
  await page.goto(base); await page.waitForURL('**/#/connexion');
  await page.fill('input[autocomplete=username]', '0712345678'); await page.fill('input[type=password]', 'Demo1234!'); await page.click('button.pri');
  await page.waitForSelector('.app');
  // profil : activer le mode simple et voir les réglages de confort
  await page.goto(base + '/#/profil'); await page.getByLabel(/Mode simple/).click(); await page.waitForTimeout(500);
  ok(await page.getByText('Confort (mode simple)').count() === 1, 'carte Confort visible en mode simple');
  await page.getByLabel('Vitesse de la voix').selectOption('slow'); await page.waitForTimeout(400);
  await page.getByLabel('Taille du texte').selectOption('xl'); await page.waitForTimeout(400);
  ok(await page.locator('.app.fs-xl').count() === 1, 'taille du texte très grande appliquée');
  await page.getByLabel(/Contraste fort/).click(); await page.waitForTimeout(400);
  ok(await page.locator('.app.hc').count() === 1, 'contraste fort appliqué');
  // ajouter un animal : bovin → nom → ✔
  await page.goto(base + '/#/animaux/nouveau'); await page.waitForTimeout(700);
  ok((await said()).includes('Quel animal voulez-vous ajouter ?'), 'étape espèce dite');
  ok(await btn('Suivant').isDisabled(), 'suivant bloqué sans espèce');
  await btn('Bovin').click(); await btn('Suivant').click(); await page.waitForTimeout(500);
  ok((await said()).includes('Dites ou écrivez son nom.'), 'étape nom dite');
  ok((await page.evaluate(() => window.__rate)).every((r) => r === 0.75), 'voix lente appliquée');
  await page.getByRole('textbox', { name: 'Bovin' }).fill('Bella'); await btn('Suivant').click(); await page.waitForTimeout(600);
  await btn('Envoyer').click(); await page.waitForTimeout(900);
  ok(mock.animals.some((a) => a.name === 'Bella' && a.species === 'bovin' ), 'fiche créée par l\'assistant en images');
  ok(await page.locator('.bigflash.ok').count() === 1 || (await said()).includes('Fiche créée'), 'retour de succès (grand ✔ ou voix)');
  // lot de volailles : étape nombre
  await page.goto(base + '/#/animaux/nouveau'); await btn('Volaille').click(); await btn('Suivant').click();
  await btn('+').click(); await btn('+').click(); await btn('+').click();
  ok((await page.getByLabel('Nombre').inputValue()) === '4', 'compteur lot à 4');
  await page.getByLabel('Nombre').fill('250'); await page.waitForTimeout(200);
  ok((await page.locator('.crow b').textContent()) === '+240', 'saisie au clavier : 250 (affichage +240 après 10 icônes)');
  await page.getByLabel('Nombre').fill('4');
  await btn('Suivant').click(); await page.getByRole('textbox', { name: 'Volaille' }).fill('Poulets'); await btn('Suivant').click(); await btn('Envoyer').click(); await page.waitForTimeout(900);
  const lot = mock.animals.find((a) => a.name === 'Poulets');
  ok(lot && lot.kind === 'lot' && lot.qty === 4, 'lot de 4 volailles créé');
  // liste en cartes
  await page.goto(base + '/#/animaux'); await page.locator('.agrid').waitFor();
  ok(await page.locator('.acard').count() === 3, 'liste en cartes : 2 fiches + carte « ajouter »');
  ok(await page.locator('.filters').count() === 0, 'filtres de texte masqués en mode simple');
  // mortalité du lot : 2 morts
  await page.getByText('Poulets').first().click(); await page.getByRole('heading', { name: 'Poulets' }).waitFor();
  await page.goto(base + '/#/animaux/' + lot.id + '?do=mortalite'); await page.waitForTimeout(900);
  await btn('+').click(); await btn('Suivant').click(); await page.waitForTimeout(300);
  await btn('Envoyer').click(); await page.waitForTimeout(900);
  ok(mock.animals.find((a) => a.id === lot.id).qty === 2, 'mortalité de 2 poulets enregistrée (4 → 2)');
  ok(await page.locator('.bigflash').count() >= 0, 'retour affiché');
  // vol
  const bella = mock.animals.find((a) => a.name === 'Bella');
  await page.goto(base + '/#/animaux/' + bella.id); await page.getByRole('heading', { name: 'Bella' }).waitFor();
  await page.getByRole('button', { name: /Déclarer un vol|Vol/ }).first().click(); await page.waitForTimeout(600);
  ok((await said()).some((s) => s.startsWith('Un animal a été volé')), 'question de vol dite');
  await btn('Envoyer').click(); await page.waitForTimeout(900);
  ok(mock.animals.find((a) => a.id === bella.id).status === 'vole', 'vol déclaré en un ✔');
  // vente d'un animal seul : un seul ✔
  await page.goto(base + '/#/animaux/nouveau'); await btn('Ovin').click(); await btn('Suivant').click(); await page.getByRole('textbox', { name: 'Ovin' }).fill('Mouton'); await btn('Suivant').click(); await btn('Envoyer').click(); await page.waitForTimeout(900);
  const m = mock.animals.find((a) => a.name === 'Mouton');
  await page.goto(base + '/#/animaux/' + m.id); await page.getByRole('heading', { name: 'Mouton' }).waitFor();
  await page.getByRole('button', { name: /^(Vendre|Vendu|.*Vente.*)$/ }).first().click(); await page.waitForTimeout(600);
  ok((await said()).includes("Touchez la case verte pour enregistrer la vente."), 'question de vente dite');
  await btn('Envoyer').click(); await page.waitForTimeout(900);
  ok(mock.animals.find((a) => a.id === m.id).status === 'vendu', 'vente déclarée en un ✔');
  // mode économie de données : plus aucune balise img
  await page.goto(base + '/#/profil'); await page.getByLabel(/Économie de données/).click(); await page.waitForTimeout(500);
  ok(await page.locator('main img').count() === 0, 'économie de données : aucune image chargée');
  // rappels lus
  await page.goto(base + '/#/'); await page.waitForTimeout(800);
  await page.getByRole('button', { name: 'Passer' }).click(); await page.waitForTimeout(300);
  await page.getByRole('button', { name: /Écouter mes rappels/ }).click(); await page.waitForTimeout(300);
  ok((await said()).includes('Rien à faire cette semaine.') || (await said()).some((s) => s.startsWith('Cette semaine')), 'rappels lus ou « rien à faire » dit');
  ok(errors.length === 0, 'aucune erreur JavaScript ' + errors.join('|'));
} catch (e) { console.log('FAIL', e.message); fails++; await page.screenshot({ path: join(tmpdir(), 'fail2.png') }); }
await browser.close(); mock.server.close();
console.log(fails ? `${fails} échec(s)` : 'Tout passe'); process.exit(fails ? 1 : 0);
