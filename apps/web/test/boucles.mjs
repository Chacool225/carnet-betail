// Boucles RFID : l'autorité génère et importe un stock ; l'agent associe une boucle à un animal, y compris sans réseau.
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
const mkAnimal = (n, code, extra = {}) => mock.animals.push({ id: `00000000-0000-4000-8000-00000000b${n}00`, code, kind: 'individual', species: 'bovin', breed: null, name: `Bête ${n}`, sex: null, bornOn: null, qty: null, rfid: null, status: 'actif', ownerId: 'x', ...extra });
mkAnimal(1, 'CI-BOV-00001'); mkAnimal(2, 'CI-BOV-00002', { rfid: '384000000000431' }); mkAnimal(3, 'CI-BOV-00003'); mkAnimal(4, 'CI-BOV-00004');
mock.animals.push({ id: '00000000-0000-4000-8000-00000000b500', code: 'CI-VOL-00005', kind: 'lot', species: 'volaille', name: 'Lot 5', qty: 10, rfid: null, status: 'actif', ownerId: 'x' });

async function login(ctx, phone) {
  const page = await ctx.newPage(); page.on('pageerror', (e) => { console.log('ERREUR JS', e.message); fails++; });
  await page.goto(base); await page.waitForURL('**/#/connexion');
  await page.fill('input[autocomplete=username]', phone); await page.fill('input[type=password]', 'Demo1234!'); await page.click('button.pri');
  await page.waitForSelector('.app'); return page;
}
const btn = (page, n) => page.getByRole('button', { name: n, exact: true });
try {
  // ---- agent
  const ctx = await browser.newContext({ viewport: { width: 390, height: 850 } });
  const page = await login(ctx, '0103040506');
  await page.goto(base + '/#/boucles'); await page.getByRole('heading', { name: 'Associer une boucle' }).waitFor();
  const code = page.getByLabel("Code de l'animal");
  await code.fill('CI-BOV-00001'); await btn(page, 'Chercher').click();
  await page.getByText('Bête 1').waitFor();
  const tag = page.getByLabel('Numéro de la boucle');
  await tag.fill('99900000000010');
  ok(await btn(page, 'Associer la boucle').isDisabled() && (await page.getByText('Une boucle a 15 chiffres : il y en a 14.').count()) === 1, 'numéro de 14 chiffres : refusé avec un message clair');
  await tag.fill('999 000000000101');
  await btn(page, 'Associer la boucle').click();
  await page.getByText('✔ Boucle 999000000000101 associée à CI-BOV-00001.').waitFor();
  ok(mock.animals.find((a) => a.code === 'CI-BOV-00001').rfid === '999000000000101', 'boucle associée côté serveur (espaces ignorés)');
  // animal déjà équipé : on ne peut rien changer, on peut ouvrir la fiche
  await btn(page, 'Animal suivant').click();
  await page.getByLabel("Code de l'animal").fill('CI-BOV-00002'); await btn(page, 'Chercher').click();
  await page.getByText('Cet animal a déjà une boucle', { exact: false }).waitFor();
  ok((await page.getByLabel('Numéro de la boucle').count()) === 0, 'animal déjà équipé : aucun champ pour changer la boucle');
  ok((await page.getByRole('link', { name: 'Voir son carnet de santé' }).count()) === 1, 'animal déjà équipé : lien vers son carnet de santé');
  // un lot n'a pas de boucle
  await btn(page, "Changer d'animal").click();
  await page.getByLabel("Code de l'animal").fill('CI-VOL-00005'); await btn(page, 'Chercher').click();
  await page.getByText("Un lot n'a pas de boucle.").waitFor(); ok(true, 'lot : pas de boucle');
  // boucle déjà prise par un autre animal
  await btn(page, "Changer d'animal").click();
  await page.getByLabel("Code de l'animal").fill('CI-BOV-00003'); await btn(page, 'Chercher').click();
  await page.getByLabel('Numéro de la boucle').fill('999000000000101'); await btn(page, 'Associer la boucle').click();
  await page.getByText('déjà associée à un autre animal').waitFor(); ok(true, 'boucle déjà utilisée : refusée');
  ok(mock.animals.find((a) => a.code === 'CI-BOV-00003').rfid === null, 'et rien n\'est écrit sur la fiche');
  // hors-ligne
  await btn(page, "Changer d'animal").click();
  await ctx.setOffline(true);
  await page.getByLabel("Code de l'animal").fill('CI-BOV-00004'); await btn(page, 'Chercher').click();
  await page.getByText('Pas de réseau', { exact: false }).waitFor();
  await page.getByLabel('Numéro de la boucle').fill('999000000000102'); await btn(page, 'Associer la boucle').click();
  await page.getByText('Enregistré sur le téléphone', { exact: false }).waitFor();
  ok(mock.animals.find((a) => a.code === 'CI-BOV-00004').rfid === null, 'hors-ligne : rien envoyé, tout est gardé sur le téléphone');
  await ctx.setOffline(false);
  for (let i = 0; i < 40 && !mock.animals.find((a) => a.code === 'CI-BOV-00004').rfid; i++) await page.waitForTimeout(150);
  ok(mock.animals.find((a) => a.code === 'CI-BOV-00004').rfid === '999000000000102', 'retour du réseau : la boucle est associée automatiquement');
  await ctx.close();

  // ---- autorité
  const ctx2 = await browser.newContext({ viewport: { width: 1100, height: 900 } });
  const adm = await login(ctx2, '0505050505');
  await adm.goto(base + '/#/boucles'); await adm.getByRole('heading', { name: 'Boucles RFID' }).waitFor();
  await adm.getByText('Boucles en stock').waitFor();
  await adm.getByLabel('Combien ?').fill('20'); await adm.getByRole('button', { name: 'Générer', exact: true }).click();
  await adm.getByText('20 boucles ajoutées au stock').waitFor();
  ok(mock.stats.generated.count === 20, 'génération de 20 boucles demandée');
  await adm.getByLabel('Combien ?').fill('1001');
  ok(await adm.getByRole('button', { name: 'Générer', exact: true }).isDisabled(), 'au-delà de 1 000 : bouton bloqué');
  await adm.getByLabel('Ou collez les numéros').fill('384000000000901\n12345\n');
  await adm.getByRole('button', { name: /Importer/ }).click();
  await adm.getByText('Ligne 2 :', { exact: false }).waitFor(); ok(true, 'import : la ligne fausse est indiquée');
  await adm.getByLabel('Ou collez les numéros').fill('rfid\n384000000000901\n384000000000902\n');
  await adm.getByRole('button', { name: /Importer/ }).click();
  await adm.getByText('2 boucle(s) ajoutée(s)').waitFor();
  ok(mock.tags.some((t) => t.rfid === '384000000000902'), 'import : les deux numéros sont en stock (en-tête ignoré)');
  await ctx2.close();
} catch (e) { console.log('ERREUR', e.message); fails++; }
await browser.close(); mock.server.close();
console.log(fails ? `${fails} échec(s)` : 'Tout passe'); process.exit(fails ? 1 : 0);
