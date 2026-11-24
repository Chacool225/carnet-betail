import { randomInt } from 'node:crypto';
import type { Db, Queryable, Row } from '../../db/index.js';
import { conflict, invalid, notFound } from '../../lib/errors.js';
import { iso, writeAudit } from '../../lib/audit.js';
import { diffFields, type Change } from '../../lib/changes.js';
import { describeAction } from '../../lib/history.js';
import { escapeLike } from '../../lib/filters.js';
import { hashSecret } from '../../lib/passwords.js';
import type { AuthContext } from '../../plugins/auth.js';
import type { AgentsQuery, CreateAgentBody, UpdateAgentBody } from './schemas.js';

const PW_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
const tempPassword = (): string => Array.from({ length: 10 }, () => PW_ALPHABET[randomInt(PW_ALPHABET.length)]).join('');

const LABELS: Record<string, string> = {
  name: 'Nom', phone: 'Téléphone', email: 'E-mail', zone: 'Zone',
  organisation: 'Organisation', title: 'Fonction', notes: 'Notes', status: 'Compte',
};

const SELECT = `
  SELECT u.id, u.code, u.name, u.phone, u.email, u.active, u.zone_id, u.created_at, z.name AS zone_name,
         ag.organisation, ag.title, ag.notes,
         (SELECT count(*)::int FROM rfid_tags t WHERE t.assigned_to = u.id AND t.animal_id IS NULL) AS tags_pending,
         (SELECT count(*)::int FROM rfid_tags t WHERE t.attached_by = u.id) AS tags_attached
  FROM users u
  LEFT JOIN zones z ON z.id = u.zone_id
  LEFT JOIN agents ag ON ag.user_id = u.id
  WHERE u.role = 'agent'`;

export function toAgent(r: Row) {
  return {
    id: r.id as string,
    code: r.code as string,
    name: r.name as string,
    phone: r.phone as string,
    email: (r.email as string | null) ?? null,
    zone: r.zone_id ? { id: r.zone_id as string, name: r.zone_name as string } : null,
    organisation: (r.organisation as string | null) ?? null,
    title: (r.title as string | null) ?? null,
    notes: (r.notes as string | null) ?? null,
    active: !!r.active,
    createdAt: iso(r.created_at),
    tagsPending: Number(r.tags_pending ?? 0),
    tagsAttached: Number(r.tags_attached ?? 0),
  };
}

async function agentRow(q: Queryable, id: string, lock = false): Promise<Row> {
  if (lock) await q.query(`SELECT 1 FROM users WHERE id = $1 AND role = 'agent' FOR UPDATE`, [id]);
  const r = (await q.query(`${SELECT} AND u.id = $1`, [id]))[0];
  if (!r) throw notFound('Agent introuvable.', 'agent_not_found');
  return r;
}

async function assertZone(q: Queryable, zoneId: string): Promise<string> {
  const z = (await q.query('SELECT name FROM zones WHERE id = $1', [zoneId]))[0];
  if (!z) throw invalid('Zone inconnue.', [{ path: ['zoneId'], message: 'Zone inconnue.' }]);
  return z.name as string;
}

async function assertFree(q: Queryable, phone?: string, email?: string | null, exceptId?: string): Promise<void> {
  if (phone) {
    const d = await q.query('SELECT 1 FROM users WHERE phone = $1 AND ($2::uuid IS NULL OR id <> $2)', [phone, exceptId ?? null]);
    if (d.length) throw conflict('phone_taken', 'Ce numéro de téléphone a déjà un compte.');
  }
  if (email) {
    const d = await q.query('SELECT 1 FROM users WHERE email = $1 AND ($2::uuid IS NULL OR id <> $2)', [email, exceptId ?? null]);
    if (d.length) throw conflict('email_taken', 'Cette adresse e-mail a déjà un compte.');
  }
}

/** L'autorité crée un agent de terrain. Le code AG-XXXXXX est donné par la base. */
export async function createAgent(db: Db, auth: AuthContext, b: CreateAgentBody) {
  return db.tx(async (q) => {
    const zoneName = await assertZone(q, b.zoneId);
    await assertFree(q, b.phone, b.email);
    const password = b.password ?? tempPassword();
    const created = await q.query<{ id: string; code: string }>(
      `INSERT INTO users (role, name, phone, email, password_hash, zone_id) VALUES ('agent', $1, $2, $3, $4, $5) RETURNING id, code`,
      [b.name, b.phone, b.email ?? null, await hashSecret(password), b.zoneId],
    );
    const { id, code } = created[0]!;
    await q.query('INSERT INTO agents (user_id, organisation, title, notes, created_by) VALUES ($1, $2, $3, $4, $5)', [
      id, b.organisation || null, b.title || null, b.notes || null, auth.userId,
    ]);
    await writeAudit(q, { actorId: auth.userId, action: 'agent.created', detail: { targetUserId: id, code, name: b.name, zone: zoneName } });
    return { agent: toAgent(await agentRow(q, id)), tempPassword: b.password ? null : password };
  });
}

export async function listAgents(db: Db, f: AgentsQuery) {
  const params: unknown[] = [];
  let sql = SELECT;
  if (f.zoneId) { params.push(f.zoneId); sql += ` AND u.zone_id = $${params.length}`; }
  if (f.active) { params.push(f.active === 'true'); sql += ` AND u.active = $${params.length}`; }
  if (f.q) { params.push(`%${escapeLike(f.q)}%`); sql += ` AND (u.name ILIKE $${params.length} OR u.code ILIKE $${params.length} OR u.phone ILIKE $${params.length})`; }
  const rows = await db.query(`${sql} ORDER BY u.active DESC, u.name LIMIT ${f.limit}`, params);
  return { items: rows.map(toAgent) };
}

const parse = (d: unknown): Record<string, any> | null => {
  if (d == null) return null;
  if (typeof d === 'string') { try { return JSON.parse(d); } catch { return null; } }
  return d as Record<string, any>;
};

/** Fiche d'un agent : ses informations, ses boucles en attente et la trace de ce qui a été modifié (avant / après). */
export async function getAgent(db: Db, id: string) {
  const row = await agentRow(db, id);
  const tags = await db.query(
    `SELECT rfid, batch, assigned_at FROM rfid_tags WHERE assigned_to = $1 AND animal_id IS NULL ORDER BY assigned_at, rfid LIMIT 200`, [id]);
  const log = await db.query(
    `SELECT l.id, l.at, l.action, l.detail, u.name AS actor_name
     FROM audit_log l LEFT JOIN users u ON u.id = l.actor_id
     WHERE l.detail->>'targetUserId' = $1::text ORDER BY l.at DESC, l.id DESC LIMIT 30`, [id]);
  return {
    agent: toAgent(row),
    pendingTags: tags.map((t) => ({ rfid: t.rfid as string, batch: t.batch as string, assignedAt: iso(t.assigned_at) })),
    trace: log.map((l) => {
      const d = parse(l.detail);
      return {
        id: Number(l.id), at: iso(l.at)!, action: l.action as string,
        label: describeAction(l.action as string, d, { byMe: false, actorName: l.actor_name as string | null }),
        actor: (l.actor_name as string | null) ?? null,
        changes: (d?.changes as Change[] | undefined) ?? null,
      };
    }),
  };
}

/** Modifie les informations d'un agent. Chaque changement est tracé avec la valeur avant et la valeur après. */
export async function updateAgent(db: Db, auth: AuthContext, id: string, b: UpdateAgentBody) {
  return db.tx(async (q) => {
    const row = await agentRow(q, id, true);
    let zoneName: string | undefined;
    if (b.zoneId) zoneName = await assertZone(q, b.zoneId);
    await assertFree(q, b.phone, b.email ?? undefined, id);
    const before = {
      name: row.name, phone: row.phone, email: row.email, zone: row.zone_name,
      organisation: row.organisation, title: row.title, notes: row.notes, status: row.active ? 'actif' : 'désactivé',
    };
    const after = {
      name: b.name, phone: b.phone, email: b.email, zone: zoneName,
      organisation: b.organisation, title: b.title, notes: b.notes,
      status: b.active === undefined ? undefined : b.active ? 'actif' : 'désactivé',
    };
    const changes = diffFields(before, after, LABELS);
    if (!changes.length) return { agent: toAgent(row), changed: false };
    if (b.name !== undefined || b.phone !== undefined || b.email !== undefined || b.zoneId !== undefined || b.active !== undefined) {
      await q.query(
        `UPDATE users SET name = COALESCE($2, name), phone = COALESCE($3, phone),
           email = CASE WHEN $4::boolean THEN $5 ELSE email END, zone_id = COALESCE($6::uuid, zone_id),
           active = COALESCE($7::boolean, active), updated_at = now() WHERE id = $1`,
        [id, b.name ?? null, b.phone ?? null, b.email !== undefined, b.email ?? null, b.zoneId ?? null, b.active ?? null],
      );
    }
    if (b.organisation !== undefined || b.title !== undefined || b.notes !== undefined) {
      await q.query(
        `INSERT INTO agents (user_id, organisation, title, notes) VALUES ($1, $2, $3, $4)
         ON CONFLICT (user_id) DO UPDATE SET
           organisation = CASE WHEN $5::boolean THEN EXCLUDED.organisation ELSE agents.organisation END,
           title = CASE WHEN $6::boolean THEN EXCLUDED.title ELSE agents.title END,
           notes = CASE WHEN $7::boolean THEN EXCLUDED.notes ELSE agents.notes END`,
        [id, b.organisation || null, b.title || null, b.notes || null,
          b.organisation !== undefined, b.title !== undefined, b.notes !== undefined],
      );
    }
    if (b.active === false) await q.query('UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [id]);
    await writeAudit(q, {
      actorId: auth.userId, action: 'agent.updated',
      detail: { targetUserId: id, code: row.code, name: (b.name ?? row.name) as string, changes },
    });
    return { agent: toAgent(await agentRow(q, id)), changed: true };
  });
}

/** Nouveau mot de passe provisoire (montré une seule fois). Les sessions de l'agent sont fermées. */
export async function resetAgentPassword(db: Db, auth: AuthContext, id: string) {
  return db.tx(async (q) => {
    const row = await agentRow(q, id, true);
    const password = tempPassword();
    await q.query('UPDATE users SET password_hash = $2, failed_attempts = 0, locked_until = NULL, updated_at = now() WHERE id = $1', [id, await hashSecret(password)]);
    await q.query('UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [id]);
    await writeAudit(q, { actorId: auth.userId, action: 'agent.password_reset', detail: { targetUserId: id, code: row.code, name: row.name } });
    return { tempPassword: password };
  });
}
