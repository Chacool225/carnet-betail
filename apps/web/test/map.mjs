// Carte des alertes : bulles par zone, clic = filtre.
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
const page = await (await browser.newContext({ viewport: { width: 1000, height: 900 } })).newPage();
const errors = []; page.on('pageerror', (e) => errors.push(e.message));
const Z = [{ id: 'z1', name: 'Korhogo', lat: 9.46, lng: -5.63 }, { id: 'z2', name: 'Abidjan', lat: 5.35, lng: -4.0 }, { id: 'z3', name: 'Sans-coord', lat: null, lng: null }];
const al = (i, z, sev) => ({ id: 'a' + i, kind: 'sanitaire', severity: sev, zone: z, animal: null, title: `Alerte ${i} ${z.name}`, why: null, createdOn: '2026-11-01', handled: false, handledBy: null, handledAt: null });
const seen = [];
await page.route('**/zones', (r) => r.fulfill({ json: { items: Z } }));
await page.route('**/alerts?*', (r) => {
  const u = new URL(r.request().url()); seen.push(u.search);
  const q = u.searchParams.get('q');
  const all = [al(1, Z[0], 'haute'), al(2, Z[0], 'basse'), al(3, Z[1], 'moyenne')].filter((a) => !q || a.zone.name === q);
  r.fulfill({ json: { items: all, total: all.length, page: 1, limit: 20 } });
});
try {
  await page.goto(base); await page.waitForURL('**/#/connexion');
  await page.fill('input[autocomplete=username]', '0712345678'); await page.fill('input[type=password]', 'Demo1234!'); await page.click('button.pri');
  await page.waitForSelector('.app'); await page.goto(base + '/#/alertes');
  await page.locator('.cimap').waitFor();
  ok(await page.locator('.ci-pt').count() === 2, 'une bulle par zone avec coordonnées (la zone sans coordonnées est ignorée)');
  ok((await page.locator('.ci-pt.red .ci-n').textContent()) === '2', 'Korhogo : 2 alertes, rouge (gravité haute)');
  ok(await page.locator('.ci-pt.amber').count() === 1, 'Abidjan en orange');
  ok(await page.getByText('Alerte 3 Abidjan').count() === 1, 'liste complète au départ');
  await page.getByRole('button', { name: /Korhogo/ }).click(); await page.waitForTimeout(500);
  ok(await page.getByText('Alerte 3 Abidjan').count() === 0 && await page.getByText('Alerte 1 Korhogo').count() === 1, 'clic sur Korhogo : filtre la liste');
  await page.getByRole('button', { name: /Korhogo/ }).click(); await page.waitForTimeout(500);
  ok(await page.getByText('Alerte 3 Abidjan').count() === 1, 'second clic : retour à toutes les alertes');
  ok(errors.length === 0, 'aucune erreur JavaScript ' + errors.join('|'));
  await page.screenshot({ path: join(tmpdir(), 'map.png') });
} catch (e) { console.log('FAIL', e.message); fails++; await page.screenshot({ path: join(tmpdir(), 'fail.png') }); }
await browser.close(); mock.server.close();
console.log(fails ? `${fails} échec(s)` : 'Tout passe'); process.exit(fails ? 1 : 0);
