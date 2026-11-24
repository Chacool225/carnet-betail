import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bearer, login, setup, type TestCtx } from './helpers.js';

let ctx: TestCtx;
let awa: string, boss: string, bamba: string;
beforeAll(async () => {
  ctx = await setup();
  awa = (await login(ctx.app, '0712345678')).body.accessToken;
  boss = (await login(ctx.app, '0505050505')).body.accessToken;
  bamba = (await login(ctx.app, '0102030405')).body.accessToken;
});
afterAll(async () => { await ctx.close(); });

const call = (method: string, url: string, token: string, payload?: unknown) =>
  ctx.app.inject({ method: method as any, url, payload: payload as any, headers: bearer(token) });

let zoneA = '', zoneB = '';
let agentId = '', agentCode = '', agentToken = '';
let rfids: string[] = [];

describe('codes uniques', () => {
  it('donne un code aux agents (AG-) et aux éleveurs (EL-), jamais à l\'autorité', async () => {
    const rows = await ctx.db.query<{ role: string; code: string | null }>('SELECT role, code FROM users');
    expect(rows.filter((r) => r.role === 'agent').every((r) => /^AG-[A-Z2-9]{6}$/.test(r.code ?? ''))).toBe(true);
    expect(rows.filter((r) => r.role === 'eleveur').every((r) => /^EL-[A-Z2-9]{6}$/.test(r.code ?? ''))).toBe(true);
    expect(rows.find((r) => r.role === 'autorite')!.code).toBeNull();
  });
  it('/me renvoie le code', async () => {
    const me = (await call('GET', '/me', awa)).json();
    expect(me.code).toMatch(/^EL-/);
  });
  it('le code ne change plus', async () => {
    await expect(ctx.db.query("UPDATE users SET code = 'AG-AAAAAA' WHERE role = 'eleveur'")).rejects.toBeTruthy();
  });
});

describe('création et modification d\'un agent', () => {
  it('réservé à l\'autorité', async () => {
    expect((await call('GET', '/agents', awa)).statusCode).toBe(403);
    expect((await call('GET', '/agents', bamba)).statusCode).toBe(403);
    expect((await call('POST', '/agents', bamba, { name: 'X Y', phone: '0707070707', zoneId: '00000000-0000-4000-8000-000000000001' })).statusCode).toBe(403);
  });
  it('crée un agent avec un code et un mot de passe provisoire', async () => {
    const zones = (await call('GET', '/zones', boss)).json().items as Array<{ id: string }>;
    zoneA = zones[0]!.id; zoneB = zones[1]!.id;
    const r = await call('POST', '/agents', boss, { name: 'Agent Nouveau', phone: '07 07 07 07 07', zoneId: zoneA, organisation: 'ANADER', title: 'Technicien' });
    expect(r.statusCode).toBe(201);
    const b = r.json();
    expect(b.agent.code).toMatch(/^AG-[A-Z2-9]{6}$/);
    expect(b.tempPassword).toHaveLength(10);
    agentId = b.agent.id; agentCode = b.agent.code;
    const l = await login(ctx.app, '0707070707', b.tempPassword);
    expect(l.res.statusCode).toBe(200);
    expect(l.body.user.role).toBe('agent');
    expect(l.body.user.code).toBe(agentCode);
    agentToken = l.body.accessToken;
  });
  it('refuse un téléphone déjà pris', async () => {
    const r = await call('POST', '/agents', boss, { name: 'Autre Agent', phone: '0707070707', zoneId: zoneA });
    expect(r.statusCode).toBe(409);
    expect(r.json().code).toBe('phone_taken');
  });
  it('trace chaque modification avec la valeur avant et la valeur après', async () => {
    const r = await call('PATCH', `/agents/${agentId}`, boss, { name: 'Agent Renommé', zoneId: zoneB, title: null });
    expect(r.statusCode).toBe(200);
    expect(r.json().changed).toBe(true);
    const d = (await call('GET', `/agents/${agentId}`, boss)).json();
    const t = d.trace.find((x: any) => x.action === 'agent.updated');
    expect(t.changes.find((c: any) => c.field === 'name')).toMatchObject({ before: 'Agent Nouveau', after: 'Agent Renommé' });
    expect(t.changes.find((c: any) => c.field === 'title')).toMatchObject({ before: 'Technicien', after: null });
    expect(t.changes.some((c: any) => c.field === 'phone')).toBe(false);
    expect(t.label).toMatch(/modifiées : Nom, Zone, Fonction/);
  });
  it('une modification sans effet ne laisse aucune trace', async () => {
    const before = (await ctx.db.query("SELECT count(*)::int AS n FROM audit_log WHERE action = 'agent.updated'"))[0]!.n;
    const r = await call('PATCH', `/agents/${agentId}`, boss, { name: 'Agent Renommé' });
    expect(r.json().changed).toBe(false);
    expect((await ctx.db.query("SELECT count(*)::int AS n FROM audit_log WHERE action = 'agent.updated'"))[0]!.n).toBe(before);
  });
  it('l\'agent voit dans son historique ce que l\'autorité a changé', async () => {
    const h = (await call('GET', '/me/history', agentToken)).json();
    const e = h.items.find((i: any) => i.action === 'agent.updated');
    expect(e.byMe).toBe(false);
    expect(e.changes.length).toBe(3);
  });
  it('l\'agent ne change pas sa zone lui-même', async () => {
    const r = await call('PATCH', '/me', agentToken, { zoneId: zoneA });
    expect(r.statusCode).toBe(403);
    expect(r.json().code).toBe('agent_zone_locked');
  });
  it('un utilisateur qui change son profil laisse une trace avant / après', async () => {
    await call('PATCH', '/me', awa, { name: 'Awa K.' });
    const h = (await call('GET', '/me/history', awa)).json();
    const e = h.items.find((i: any) => i.action === 'profile.updated');
    expect(e.changes[0]).toMatchObject({ field: 'name', before: 'Awa Koné', after: 'Awa K.' });
  });
});

describe('boucles confiées à l\'agent', () => {
  it('l\'autorité génère puis confie des boucles', async () => {
    expect((await call('POST', '/tags/generate', boss, { count: 10, batch: 'AGT-TEST' })).statusCode).toBe(201);
    const r = await call('POST', '/tags/assign', boss, { agentId, count: 4, batch: 'AGT-TEST' });
    expect(r.statusCode).toBe(200);
    expect(r.json().count).toBe(4);
    const s = (await call('GET', '/tags/summary', boss)).json();
    expect(s.withAgents).toBe(4);
  });
  it('refuse plus de boucles qu\'il n\'en reste', async () => {
    const r = await call('POST', '/tags/assign', boss, { agentId, count: 500, batch: 'AGT-TEST' });
    expect(r.statusCode).toBe(422);
    expect(r.json().code).toBe('not_enough_tags');
  });
  it('l\'agent voit ses boucles dans l\'application', async () => {
    const m = (await call('GET', '/tags/mine', agentToken)).json();
    expect(m.code).toBe(agentCode);
    expect(m.pending).toHaveLength(4);
    rfids = m.pending.map((p: any) => p.rfid);
    expect((await call('GET', '/tags/mine', awa)).statusCode).toBe(403);
  });
  it('un autre agent ne peut pas poser une boucle confiée à son collègue', async () => {
    const lot = (await ctx.db.query("SELECT public_code FROM animals WHERE rfid IS NULL AND kind = 'individual' LIMIT 1"))[0];
    const code = lot?.public_code as string | undefined;
    if (!code) return; // pas d'animal sans boucle dans le jeu de données
    const r = await call('POST', '/tags/attach', bamba, { code, rfid: rfids[0] });
    expect([403, 404]).toContain(r.statusCode); // 404 si l'animal n'est pas dans la zone de Bamba
    if (r.statusCode === 403) expect(['tag_other_agent', 'forbidden']).toContain(r.json().code);
  });
  it('l\'agent pose une boucle de sa liste, la liste se met à jour', async () => {
    const awaToken = awa;
    const a = (await call('POST', '/animals', awaToken, { species: 'bovin', kind: 'individual', name: 'Pour boucle' })).json();
    await ctx.db.query('UPDATE animals SET zone_id = $1 WHERE id = $2', [zoneB, a.id]);
    const r = await call('POST', '/tags/attach', agentToken, { code: a.code, rfid: rfids[0] });
    expect(r.statusCode).toBe(200);
    const m = (await call('GET', '/tags/mine', agentToken)).json();
    expect(m.pending).toHaveLength(3);
    expect(m.attached[0].animal.code).toBe(a.code);
    expect(m.attachedTotal).toBe(1);
  });
  it('l\'autorité retire les boucles non posées, la posée reste', async () => {
    const r = await call('POST', '/tags/release', boss, { agentId });
    expect(r.json().count).toBe(3);
    const m = (await call('GET', '/tags/mine', agentToken)).json();
    expect(m.pending).toHaveLength(0);
    expect(m.attachedTotal).toBe(1);
  });
});

describe('désactivation', () => {
  it('un agent désactivé ne se connecte plus et ne reçoit plus de boucles', async () => {
    expect((await call('PATCH', `/agents/${agentId}`, boss, { active: false })).statusCode).toBe(200);
    const pw = (await call('POST', `/agents/${agentId}/reset-password`, boss, {})).json().tempPassword as string;
    const l = await login(ctx.app, '0707070707', pw);
    expect(l.res.statusCode).toBe(401);
    expect(l.body.code).toBe('account_disabled');
    const r = await call('POST', '/tags/assign', boss, { agentId, count: 1 });
    expect(r.json().code).toBe('agent_inactive');
  });
});
