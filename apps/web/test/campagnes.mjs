// Import d'un tableur (aperçu, erreurs par ligne, import) et campagnes de vaccination (création, liste, détail, clôture).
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
const errors = [];
const login = async (phone) => {
  const ctx = await browser.newContext({ viewport: { width: 1000, height: 900 } }); const page = await ctx.newPage(); page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(base); await page.waitForURL('**/#/connexion');
  await page.fill('input[autocomplete=username]', phone); await page.fill('input[type=password]', 'Demo1234!'); await page.click('button.pri'); await page.waitForSelector('.app');
  return page;
};
try {
  const aut = await login('0505050505');
  await aut.goto(base + '/#/campagnes'); await aut.getByRole('heading', { name: 'Campagnes de vaccination' }).waitFor();
  await aut.getByRole('button', { name: /Lancer une campagne/ }).click();
  await aut.getByLabel('Titre').fill('Charbon 2026'); await aut.getByLabel('Vaccin').fill('Charbon symptomatique');
  await aut.getByLabel('Espèce').selectOption('bovin'); await aut.getByLabel('Fin').fill('2026-12-31');
  await aut.getByRole('button', { name: 'Lancer la campagne' }).click(); await aut.waitForTimeout(700);
  ok(mock.stats.campaignBodies[0]?.species === 'bovin' && mock.stats.campaignBodies[0]?.title === 'Charbon 2026', 'campagne créée avec espèce et titre');
  ok(await aut.getByText('Charbon 2026').count() >= 1 && await aut.getByText(/40 %/).count() >= 1, 'campagne listée avec son taux de couverture');
  await aut.getByText('Charbon 2026').first().click(); await aut.getByRole('heading', { name: 'Charbon 2026' }).waitFor();
  ok(await aut.getByText('Par zone').count() === 1 && await aut.getByText('Bouaké').count() >= 1, 'détail : couverture par zone');
  aut.once('dialog', (d) => d.accept()); await aut.getByRole('button', { name: 'Clôturer' }).click(); await aut.waitForTimeout(700);
  ok(await aut.getByRole('button', { name: 'Clôturer' }).count() === 0, 'campagne clôturée');

  const awa = await login('0712345678');
  await awa.goto(base + '/#/'); await awa.waitForTimeout(800);
  await awa.goto(base + '/#/campagnes'); await awa.waitForTimeout(500);
  ok(await awa.getByRole('button', { name: /Lancer une campagne/ }).count() === 0, 'éleveur : pas de bouton « Lancer »');

  // import
  await awa.goto(base + '/#/animaux'); await awa.getByRole('link', { name: /Importer un tableur/ }).click(); await awa.getByRole('heading', { name: 'Importer un tableur' }).waitFor();
  const [dl] = await Promise.all([awa.waitForEvent('download'), awa.getByRole('button', { name: /Télécharger le modèle/ }).click()]);
  ok(dl.suggestedFilename() === 'modele-import-animaux.csv', 'modèle téléchargeable');
  const bad = 'espece;nom;race\r\nbovin;Rosalie;Zébu\r\nchat;;Siamois\r\n;"Sans, espèce";\r\n';
  await awa.locator('input[type=file]').setInputFiles({ name: 'cheptel.csv', mimeType: 'text/csv', buffer: Buffer.from('﻿' + bad) });
  ok((await awa.getByText(/ligne\(s\) lue/).textContent()).includes('3 ligne'), '3 lignes lues (séparateur « ; », BOM, guillemets)');
  await awa.getByRole('button', { name: 'Vérifier sans importer' }).click(); await awa.waitForTimeout(600);
  ok(await awa.getByText(/Ligne 3/).count() === 1 && await awa.getByText(/Ligne 4/).count() >= 1 && await awa.getByRole('button', { name: /^Importer/ }).count() === 0, 'erreurs avec numéro de ligne, pas de bouton Importer');
  const good = 'espece,nom\nbovin,Rosalie\nvolaille,Bande 1\n';
  await awa.locator('input[type=file]').setInputFiles({ name: 'ok.csv', mimeType: 'text/csv', buffer: Buffer.from(good) });
  await awa.getByRole('button', { name: 'Vérifier sans importer' }).click(); await awa.waitForTimeout(600);
  ok(await awa.getByRole('button', { name: 'Importer 2 fiche(s)' }).count() === 1, 'séparateur « , » aussi lu ; 2 fiches prêtes');
  ok(mock.stats.imported === undefined, 'la vérification n\'a rien créé');
  await awa.getByRole('button', { name: 'Importer 2 fiche(s)' }).click(); await awa.waitForTimeout(800);
  ok(mock.stats.imported === 2, 'import confirmé : 2 lignes envoyées');
  ok(errors.length === 0, 'aucune erreur JavaScript ' + errors.join('|'));
} catch (e) { console.log('FAIL', e.message); fails++; }
await browser.close(); mock.server.close();
console.log(fails ? `${fails} échec(s)` : 'Tout passe'); process.exit(fails ? 1 : 0);
