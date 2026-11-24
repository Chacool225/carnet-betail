// Agents de terrain : l'autorité les crée, définit leurs informations, leur confie des boucles ; l'agent les voit et les pose ; tout est tracé avant / après.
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
mock.animals.push({ id: '00000000-0000-4000-8000-00000000b100', code: 'CI-BOV-00001', kind: 'individual', species: 'bovin', breed: null, name: 'Bête 1', sex: null, bornOn: null, qty: null, rfid: null, status: 'actif', ownerId: 'x' });
mock.animals.push({ id: '00000000-0000-4000-8000-00000000b200', code: 'CI-BOV-00002', kind: 'individual', species: 'bovin', breed: null, name: 'Bête 2', sex: null, bornOn: null, qty: null, rfid: null, status: 'actif', ownerId: 'x' });
const btn = (page, n) => page.getByRole('button', { name: n, exact: true });
async function login(ctx, phone, pw = 'Demo1234!') {
  const page = await ctx.newPage(); page.on('pageerror', (e) => { console.log('ERREUR JS', e.message); fails++; }); page.on('dialog', (d) => void d.accept());
  await page.goto(base); await page.waitForURL('**/#/connexion');
  await page.fill('input[autocomplete=username]', phone); await page.fill('input[type=password]', pw); await page.click('button.pri');
  return page;
}
try {
  // ---- autorité : crée l'agent
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 1000 } });
  const adm = await login(ctx, '0505050505'); await adm.waitForSelector('.app');
  await adm.goto(base + '/#/agents'); await adm.getByRole('heading', { name: 'Agents de terrain' }).waitFor();
  await adm.getByText('Agent Soro').first().waitFor(); ok((await adm.getByText('Agent Soro').count()) >= 1, "liste : l'agent existant est là");
  await btn(adm, 'Nouvel agent').click();
  await adm.getByLabel('Nom complet').fill('Agent Nouveau'); await adm.getByLabel('Téléphone').fill('07 08 09 10 11');
  await adm.getByLabel('Zone de travail').selectOption({ label: 'Korhogo' });
  await adm.getByLabel('Organisation (facultatif)').fill('ANADER');
  await adm.getByLabel('Fonction (facultatif)').fill('Technicien');
  await btn(adm, "Créer l'agent").click();
  await adm.getByText('À transmettre à l\'agent maintenant.').waitFor();
  const secretText = await adm.locator('.secret').innerText();
  const code = /AG-[A-Z0-9]{6}/.exec(secretText)?.[0];
  ok(!!code && /Prov0Tmp12/.test(secretText), `agent créé : code ${code} et mot de passe provisoire montrés`);
  ok(mock.stats.agentCreated.organisation === 'ANADER' && mock.stats.agentCreated.zoneId, 'informations envoyées (organisation, zone)');
  await btn(adm, "C'est noté").click();
  await adm.getByRole('heading', { name: 'Agent Nouveau' }).waitFor();
  ok((await adm.locator('.codebox .mono').first().innerText()) === code, "fiche de l'agent : son code");

  // boucles confiées
  await adm.getByLabel('Lui confier combien de boucles ?').fill('3');
  await btn(adm, 'Confier les boucles').click();
  await adm.getByText('3 à poser', { exact: false }).first().waitFor();
  ok(mock.tags.filter((t) => t.assignedTo).length === 3 && mock.stats.assigned.count === 3, '3 boucles confiées à cet agent');

  // modification : avant / après visible dans la fiche
  await adm.getByLabel('Zone de travail').last().selectOption({ label: 'Bouaké' });
  await adm.getByLabel('Fonction', { exact: true }).fill('Chef de zone');
  await btn(adm, 'Enregistrer').click();
  await adm.getByText('Modifications enregistrées').waitFor();
  const hist = adm.locator('.journal').last();
  await hist.getByText('Informations de l\'agent Agent Nouveau', { exact: false }).waitFor();
  const tr = await hist.innerText();
  ok(/Zone\s*:\s*Korhogo\s*→\s*Bouaké/.test(tr) && /Fonction\s*:\s*Technicien\s*→\s*Chef de zone/.test(tr), `historique de l'agent : avant → après (${tr.replace(/\s+/g, ' ').slice(0, 140)})`);
  ok(/3 boucle\(s\) attribuée\(s\)/.test(tr), 'historique : attribution des boucles');

  // ---- l'agent : voit ses boucles, les pose
  const ctx2 = await browser.newContext({ viewport: { width: 390, height: 850 } });
  const ag = await login(ctx2, '0708091011', 'Prov0Tmp12'); await ag.waitForSelector('.app');
  await ag.goto(base + '/#/boucles'); await ag.getByRole('heading', { name: 'Associer une boucle' }).waitFor();
  await ag.getByText('Mes boucles à poser').waitFor();
  ok((await ag.locator('.chip').count()) === 3, "l'agent voit ses 3 boucles, sans autre source");
  ok((await ag.getByText(code).count()) >= 1, "l'agent voit son propre code");
  const first = await ag.locator('.chip').first().innerText();
  await ag.locator('.chip').first().click();
  await ag.getByText(`1. L'animal pour la boucle ${first}`).waitFor();
  await ag.getByLabel("Code de l'animal").fill('CI-BOV-00001'); await btn(ag, 'Chercher').click();
  await ag.getByText('Bête 1').waitFor();
  ok((await ag.getByLabel('Numéro de la boucle').inputValue()) === first, 'la boucle touchée est déjà dans le champ');
  await btn(ag, 'Associer la boucle').click();
  await ag.getByText(`✔ Boucle ${first} associée à CI-BOV-00001.`).waitFor();
  ok(mock.animals.find((a) => a.code === 'CI-BOV-00001').rfid === first, 'boucle associée à l\'animal');
  await btn(ag, 'Animal suivant').click();
  await ag.getByText('Mes boucles à poser').waitFor();
  for (let i = 0; i < 30 && (await ag.locator('.chip').count()) !== 2; i++) await ag.waitForTimeout(150);
  ok((await ag.locator('.chip').count()) === 2, 'la liste se met à jour : 2 boucles restantes');

  // profil : le code, et la zone n'est plus modifiable par l'agent
  await ag.goto(base + '/#/profil'); await ag.getByRole('heading', { name: 'Mon profil' }).waitFor();
  ok((await ag.getByTestId('my-code').innerText()) === code, 'profil : code de l\'agent affiché');
  ok(await ag.getByLabel('Zone').isDisabled(), "profil : l'agent ne change pas sa zone lui-même");
  // historique de l'agent : voit ce que l'autorité a changé sur son compte
  await ag.goto(base + '/#/historique'); await ag.getByRole('heading', { name: 'Historique' }).first().waitFor();
  await ag.getByText('Informations de l\'agent Agent Nouveau', { exact: false }).first().waitFor();
  const aj = await ag.locator('.journal').innerText();
  ok(/Zone\s*:\s*Korhogo\s*→\s*Bouaké/.test(aj), "historique de l'agent : la modification faite par l'autorité apparaît avec avant → après");

  // un autre agent ne peut pas poser une boucle confiée à son collègue
  const ctx3 = await browser.newContext({ viewport: { width: 390, height: 850 } });
  const soro = await login(ctx3, '0103040506'); await soro.waitForSelector('.app');
  await soro.goto(base + '/#/boucles'); await soro.getByRole('heading', { name: 'Associer une boucle' }).waitFor();
  const taken = mock.tags.find((t) => t.assignedTo && !t.animalId).rfid;
  await soro.getByLabel("Code de l'animal").fill('CI-BOV-00002'); await btn(soro, 'Chercher').click();
  await soro.getByText('Bête 2').waitFor();
  await soro.getByLabel('Numéro de la boucle').fill(taken); await btn(soro, 'Associer la boucle').click();
  await soro.getByText('attribuée à un autre agent', { exact: false }).waitFor(); ok(true, "boucle d'un collègue : refusée avec un message clair");
  ok(mock.animals.find((a) => a.code === 'CI-BOV-00002').rfid === null, 'et rien n\'est écrit sur la fiche');

  // désactivation
  await btn(adm, 'Désactiver').click();
  await adm.getByText('Agent désactivé').first().waitFor();
  const ctx4 = await browser.newContext(); const p4 = await ctx4.newPage();
  await p4.goto(base); await p4.waitForURL('**/#/connexion');
  await p4.fill('input[autocomplete=username]', '0708091011'); await p4.fill('input[type=password]', 'Prov0Tmp12'); await p4.click('button.pri');
  await p4.getByText('Ce compte est désactivé', { exact: false }).waitFor(); ok(true, 'agent désactivé : connexion refusée avec un message clair');
} catch (e) { console.log('ERREUR', e.message); fails++; }
await browser.close(); mock.server.close();
console.log(fails ? `\n${fails} ÉCHEC(S)` : '\nTOUT PASSE'); process.exit(fails ? 1 : 0);
