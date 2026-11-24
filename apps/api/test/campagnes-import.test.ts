import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bearer, login, setup, type TestCtx } from './helpers.js';
import { loadConfig, weakSecret } from '../src/config.js';

let ctx: TestCtx;
let awa: string, autorite: string;
const call = (method: string, url: string, token: string, payload?: unknown) =>
  ctx.app.inject({ method: method as any, url, payload: payload as any, headers: bearer(token) });

beforeAll(async () => {
  ctx = await setup();
  awa = (await login(ctx.app, '0712345678')).body.accessToken;
  autorite = (await login(ctx.app, '0505050505')).body.accessToken;
});
afterAll(async () => { await ctx.close(); });

describe('import de tableur', () => {
  it('aperçu : rien n’est créé', async () => {
    const before = (await call('GET', '/animals?limit=1', awa)).json().total;
    const r = await call('POST', '/animals/import', awa, { dryRun: true, rows: [{ espece: 'bovin', nom: 'Import A' }, { espece: 'volaille', nom: 'Import B', effectif: '40' }] });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ total: 2, valid: 2, created: 0, errors: [] });
    expect((await call('GET', '/animals?limit=1', awa)).json().total).toBe(before);
  });

  it('une erreur : rien n’est créé, la ligne est indiquée', async () => {
    const before = (await call('GET', '/animals?limit=1', awa)).json().total;
    const r = await call('POST', '/animals/import', awa, { rows: [{ espece: 'bovin', nom: 'Bon' }, { espece: 'dragon', nom: 'Mauvais' }] });
    expect(r.statusCode).toBe(200);
    expect(r.json().created).toBe(0);
    expect(r.json().errors[0]).toMatchObject({ line: 3 });
    expect((await call('GET', '/animals?limit=1', awa)).json().total).toBe(before);
  });

  it('import réel, puis refusé pour une autorité', async () => {
    const r = await call('POST', '/animals/import', awa, { rows: [{ espece: 'bovin', nom: 'Importée 1', naissance: '12/03/2023', sexe: 'F' }, { espece: 'volaille', nom: 'Importés 2', effectif: '40' }] });
    expect(r.json()).toMatchObject({ created: 2, errors: [] });
    expect((await call('POST', '/animals/import', autorite, { rows: [{ espece: 'bovin', nom: 'X' }] })).statusCode).toBe(403);
  });
});

describe('campagnes de vaccination', () => {
  const body = { title: 'Charbon test', vaccine: 'Charbon', species: 'bovin', startsOn: '2026-01-01', endsOn: '2099-12-31' };

  it('seule l’autorité lance et clôture', async () => {
    expect((await call('POST', '/campaigns', awa, body)).statusCode).toBe(403);
    const c = await call('POST', '/campaigns', autorite, body);
    expect(c.statusCode).toBe(201);
    expect(c.json()).toMatchObject({ title: 'Charbon test', status: 'active' });
    expect(c.json().coverage.eligible).toBeGreaterThan(0);
    expect((await call('PATCH', `/campaigns/${c.json().id}/close`, awa, {})).statusCode).toBe(403);
    expect((await call('PATCH', `/campaigns/${c.json().id}/close`, autorite, {})).json().status).toBe('close');
  });

  it('fin avant début refusée ; l’éleveur voit ses animaux à vacciner', async () => {
    expect((await call('POST', '/campaigns', autorite, { ...body, endsOn: '2025-01-01' })).statusCode).toBe(422);
    const c = (await call('POST', '/campaigns', autorite, { ...body, title: 'Charbon bis' })).json();
    const d = (await call('GET', `/campaigns/${c.id}`, awa)).json();
    expect(d.mine.eligible).toBeGreaterThan(0);
    expect(d.mine.pending.length).toBeGreaterThan(0);
    expect((await call('GET', '/campaigns', awa)).json().items.some((x: any) => x.id === c.id)).toBe(true);
  });
});

describe('secret de signature', () => {
  it('refusé en production s’il est faible ou ressemble à un modèle', () => {
    expect(weakSecret('change-me-change-me-change-me-change-me')).toBe(true);
    expect(weakSecret('a'.repeat(40))).toBe(true);
    expect(weakSecret('Zx9Qm4TpV7LrKd2WnB8sYf3HcJ6uEaG1oNiP5')).toBe(false);
    const env = { NODE_ENV: 'production', DATABASE_URL: 'postgres://x', JWT_SECRET: 'secret-secret-secret-secret-secret-123' };
    expect(() => loadConfig(env)).toThrow(/JWT_SECRET/);
    expect(() => loadConfig({ ...env, JWT_SECRET: 'Zx9Qm4TpV7LrKd2WnB8sYf3HcJ6uEaG1oNiP5' })).not.toThrow();
  });
});
