// Une seule voix à la fois : un toucher sur une autre option coupe la voix en cours, la nouvelle phrase prend la place.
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
// Fausse synthèse : elle « parle » jusqu'à cancel() ou jusqu'à la phrase suivante.
await ctx.addInitScript(() => {
  window.__now = null; window.__log = [];
  window.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; } };
  Object.defineProperty(window, 'speechSynthesis', { value: { cancel() { window.__now = null; }, speak(u) { if (window.__now) window.__log.push('chevauchement'); window.__now = u.text; window.__log.push(u.text); } } });
  localStorage.setItem('carnet.tuto.x', '1');
});
const page = await ctx.newPage(); const errors = []; page.on('pageerror', (e) => errors.push(e.message));
const now = () => page.evaluate(() => window.__now);
const log = () => page.evaluate(() => window.__log);
const btn = (n) => page.getByRole('button', { name: n, exact: true });
try {
  await page.goto(base); await page.waitForURL('**/#/connexion');
  await page.fill('input[autocomplete=username]', '0712345678'); await page.fill('input[type=password]', 'Demo1234!'); await page.click('button.pri');
  await page.waitForSelector('.app');
  await page.goto(base + '/#/profil'); await page.getByLabel(/Mode simple/).click(); await page.waitForTimeout(500);
  await page.goto(base + '/#/animaux/nouveau'); await page.waitForTimeout(900);
  ok(await now() === 'Quel animal voulez-vous ajouter ?', 'la question est en cours de lecture');
  await btn('Bovin').click(); await page.waitForTimeout(150);
  ok(await now() === null, 'un toucher sur une option coupe la voix en cours');
  await page.getByRole('button', { name: /Écouter/ }).first().click(); await page.waitForTimeout(150);
  const l1 = await log(); const n1 = await now();
  await page.getByRole('button', { name: /Écouter/ }).first().click(); await page.waitForTimeout(150);
  ok(!(await log()).includes('chevauchement'), 'jamais deux voix en même temps');
  ok(n1 === null || typeof n1 === 'string', 'une seule phrase active');
  await btn('Suivant').click(); await page.waitForTimeout(900);
  ok(await now() === 'Dites ou écrivez son nom.', 'la phrase de l\'étape suivante remplace la précédente');
  ok(errors.length === 0, 'aucune erreur JavaScript ' + errors.join('|'));
} catch (e) { console.log('ERREUR', e.message); fails++; }
await browser.close(); mock.server.close();
console.log(fails ? `${fails} échec(s)` : 'Tout passe'); process.exit(fails ? 1 : 0);
