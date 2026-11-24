import { randomInt } from 'node:crypto';
import type { Db, Queryable } from '../../db/index.js';
import { conflict, forbidden, invalid, notFound } from '../../lib/errors.js';
import { iso, writeAudit } from '../../lib/audit.js';
import { toCsv } from '../../lib/csv.js';
import type { AuthContext } from '../../plugins/auth.js';
import { loadVisible } from '../animals/service.js';
import { MAX_FREE_STOCK, MAX_IMPORT, RFID_RE, normalizeRfid, MAX_ASSIGN, type AssignBody, type AttachBody, type ReleaseBody, type TagsQuery } from './schemas.js';

/** Numéros générés : 999 (code « essais » de la norme ISO 11784) + 12 chiffres au hasard. Ils ne risquent donc pas d'entrer en collision avec de vraies boucles. */
const randomTag = (): string => `999${String(randomInt(0, 1_000_000_000_000)).padStart(12, '0')}`;
const defaultBatch = (prefix: string): string => `${prefix}-${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')}`;

async function freeCount(db: Pick<Db, 'query'>): Promise<number> {
  return Number((await db.query('SELECT count(*)::int AS n FROM rfid_tags WHERE animal_id IS NULL'))[0]!.n);
}

/** L'autorité génère un stock de boucles « en attente d'être attribuées ». */
export async function generate(db: Db, auth: AuthContext, b: { count: number; batch?: string }) {
  const batch = b.batch ?? defaultBatch('GEN');
  return db.tx(async (q) => {
    if ((await freeCount(q)) + b.count > MAX_FREE_STOCK) {
      throw invalid(`Le stock libre ne peut pas dépasser ${MAX_FREE_STOCK} boucles : attribuez ou utilisez celles qui existent d'abord.`, undefined, 'stock_limit');
    }
    let made = 0;
    for (let round = 0; round < 6 && made < b.count; round++) {
      const want = b.count - made;
      const candidates = Array.from({ length: want }, randomTag);
      const rows = await q.query(
        `INSERT INTO rfid_tags (rfid, source, batch, created_by)
         SELECT DISTINCT r, 'genere', $2::text, $3::uuid FROM unnest($1::text[]) AS r
         WHERE NOT EXISTS (SELECT 1 FROM animals a WHERE a.rfid = r)
         ON CONFLICT DO NOTHING RETURNING rfid`,
        [candidates, batch, auth.userId],
      );
      made += rows.length;
    }
    if (made < b.count) throw invalid('Impossible de générer assez de numéros distincts, réessayez.', undefined, 'generation_failed');
    await writeAudit(q, { actorId: auth.userId, action: 'tags.generated', detail: { batch, count: made } });
    return { batch, count: made };
  });
}

/** L'autorité importe la liste des boucles (par exemple celle fournie par Vet'Tronic). Tout ou rien : une ligne fausse bloque l'import. */
export async function importTags(db: Db, auth: AuthContext, b: { rfids: string[]; batch?: string }) {
  const batch = b.batch ?? defaultBatch('IMP');
  const errors: Array<{ line: number; message: string }> = [];
  const seen = new Set<string>();
  const clean: string[] = [];
  b.rfids.forEach((raw, i) => {
    const v = normalizeRfid(raw);
    if (!v) return;
    if (!RFID_RE.test(v)) { errors.push({ line: i + 1, message: `« ${raw.slice(0, 30)} » n'est pas un numéro de boucle valide (15 chiffres).` }); return; }
    if (seen.has(v)) { errors.push({ line: i + 1, message: `Numéro en double dans le fichier : ${v}.` }); return; }
    seen.add(v); clean.push(v);
  });
  if (errors.length) throw invalid(`${errors.length} ligne(s) à corriger, aucune boucle importée.`, errors.slice(0, 50), 'import_invalid');
  if (!clean.length) throw invalid('Le fichier ne contient aucun numéro.', undefined, 'import_empty');
  if (clean.length > MAX_IMPORT) throw invalid(`Au plus ${MAX_IMPORT} boucles par import.`);
  return db.tx(async (q) => {
    const added = await q.query(
      `INSERT INTO rfid_tags (rfid, source, batch, created_by)
       SELECT r, 'importe', $2::text, $3::uuid FROM unnest($1::text[]) AS r
       WHERE NOT EXISTS (SELECT 1 FROM animals a WHERE a.rfid = r)
       ON CONFLICT DO NOTHING RETURNING rfid`,
      [clean, batch, auth.userId],
    );
    const result = { batch, added: added.length, skipped: clean.length - added.length };
    await writeAudit(q, { actorId: auth.userId, action: 'tags.imported', detail: result });
    return result;
  });
}

const FROM = `FROM rfid_tags t LEFT JOIN animals a ON a.id = t.animal_id LEFT JOIN users u ON u.id = t.attached_by LEFT JOIN users ag ON ag.id = t.assigned_to`;
function filters(f: { status?: string; batch?: string; q?: string; agentId?: string }): { where: string; params: unknown[] } {
  const w: string[] = []; const p: unknown[] = [];
  if (f.status === 'libre') w.push('t.animal_id IS NULL');
  if (f.status === 'attribuee') w.push('t.animal_id IS NOT NULL');
  if (f.batch) { p.push(f.batch); w.push(`t.batch = $${p.length}`); }
  if (f.agentId) { p.push(f.agentId); w.push(`t.assigned_to = $${p.length}`); }
  if (f.q) { p.push(`%${f.q}%`); w.push(`(t.rfid ILIKE $${p.length} OR a.public_code ILIKE $${p.length} OR a.name ILIKE $${p.length} OR ag.name ILIKE $${p.length} OR ag.code ILIKE $${p.length})`); }
  return { where: w.length ? `WHERE ${w.join(' AND ')}` : '', params: p };
}

export async function list(db: Db, _auth: AuthContext, f: TagsQuery) {
  const { where, params } = filters(f);
  const total = Number((await db.query(`SELECT count(*)::int AS n ${FROM} ${where}`, params))[0]!.n);
  const rows = await db.query(
    `SELECT t.rfid, t.batch, t.source, t.created_at, t.attached_at, a.id AS animal_id, a.public_code, a.name AS animal_name, u.name AS attached_by_name, ag.id AS agent_id, ag.name AS agent_name, ag.code AS agent_code, t.assigned_at
     ${FROM} ${where} ORDER BY t.created_at DESC, t.rfid LIMIT ${f.limit} OFFSET ${f.offset}`, params);
  return {
    total,
    items: rows.map((r) => ({
      rfid: r.rfid as string, batch: r.batch as string, source: r.source as string, createdAt: iso(r.created_at),
      status: r.animal_id ? 'attribuee' : 'libre',
      animal: r.animal_id ? { id: r.animal_id as string, code: r.public_code as string, name: r.animal_name as string | null } : null,
      attachedAt: iso(r.attached_at), attachedBy: (r.attached_by_name as string | null) ?? null,
      assignedTo: r.agent_id ? { id: r.agent_id as string, name: r.agent_name as string, code: r.agent_code as string } : null,
      assignedAt: iso(r.assigned_at),
    })),
  };
}

export async function summary(db: Db) {
  const t = (await db.query(`SELECT count(*)::int AS total, count(*) FILTER (WHERE animal_id IS NULL)::int AS free,
            count(*) FILTER (WHERE animal_id IS NULL AND assigned_to IS NULL)::int AS unassigned FROM rfid_tags`))[0]!;
  const batches = await db.query(
    `SELECT batch, min(source) AS source, min(created_at) AS created_at, count(*)::int AS total, count(*) FILTER (WHERE animal_id IS NULL)::int AS free
     FROM rfid_tags GROUP BY batch ORDER BY min(created_at) DESC LIMIT 50`);
  return {
    total: Number(t.total), free: Number(t.free), attached: Number(t.total) - Number(t.free),
    /** Boucles libres qui n'ont encore été confiées à aucun agent. */
    unassigned: Number(t.unassigned), withAgents: Number(t.free) - Number(t.unassigned),
    batches: batches.map((r) => ({ batch: r.batch as string, source: r.source as string, createdAt: iso(r.created_at), total: Number(r.total), free: Number(r.free) })),
  };
}

export async function exportCsv(db: Db, f: { status?: string; batch?: string; agentId?: string }): Promise<string> {
  const { where, params } = filters(f);
  const rows = await db.query(
    `SELECT t.rfid, t.batch, t.source, t.created_at, t.attached_at, a.public_code, ag.code AS agent_code ${FROM} ${where} ORDER BY t.created_at, t.rfid LIMIT 50000`, params);
  return toCsv(['rfid', 'lot', 'origine', 'statut', 'code_animal', 'code_agent', 'cree_le', 'attribuee_le'],
    rows.map((r) => [r.rfid, r.batch, r.source, r.public_code ? 'attribuée' : 'libre', r.public_code ?? '', r.agent_code ?? '', iso(r.created_at)?.slice(0, 10) ?? '', iso(r.attached_at)?.slice(0, 10) ?? '']));
}

/**
 * L'agent de terrain associe une boucle du stock à un animal de sa zone.
 * Jamais de dissociation ni de remplacement : un animal déjà équipé renvoie « animal_already_tagged » (l'agent consulte sa fiche).
 */
export async function attach(db: Db, auth: AuthContext, b: AttachBody) {
  return db.tx(async (q) => {
    const found = (await q.query('SELECT id FROM animals WHERE public_code = $1', [b.code]))[0];
    if (!found) throw notFound('Aucun animal ne porte ce code.', 'animal_not_found');
    const { row } = await loadVisible(q, auth, found.id as string, true);
    if (row.kind === 'lot') throw invalid("Un lot n'a pas de boucle RFID.", undefined, 'lot_no_tag');
    if (row.status !== 'actif') throw invalid("Cet animal n'est plus actif : on ne lui pose pas de boucle.", undefined, 'animal_inactive');
    if (row.rfid) throw conflict('animal_already_tagged', 'Cet animal a déjà une boucle.', { animalId: row.id, rfid: row.rfid });
    const tag = (await q.query('SELECT rfid, animal_id, assigned_to FROM rfid_tags WHERE rfid = $1 FOR UPDATE', [b.rfid]))[0];
    if (!tag) throw notFound("Cette boucle n'est pas dans le stock. Demandez à l'autorité de l'ajouter.", 'tag_unknown');
    if (tag.animal_id) throw conflict('tag_used', 'Cette boucle est déjà associée à un autre animal.');
    if (tag.assigned_to && tag.assigned_to !== auth.userId) throw forbidden('Cette boucle est attribuée à un autre agent.', 'tag_other_agent');
    await q.query('UPDATE rfid_tags SET animal_id = $2, attached_by = $3, attached_at = now() WHERE rfid = $1', [b.rfid, row.id, auth.userId]);
    await q.query('UPDATE animals SET rfid = $2, updated_at = now() WHERE id = $1', [row.id, b.rfid]);
    await q.query(`INSERT INTO flows (animal_id, type, recorded_by, note) VALUES ($1,'identification',$2,$3)`, [row.id, auth.userId, `Boucle ${b.rfid}`]);
    await writeAudit(q, { actorId: auth.userId, animalId: row.id as string, action: 'tag.attached', detail: { rfid: b.rfid, fromAssigned: tag.assigned_to === auth.userId } });
    return { animalId: row.id as string, code: b.code, rfid: b.rfid };
  });
}

async function agentOf(q: Queryable, agentId: string) {
  const a = (await q.query(`SELECT id, name, code, active FROM users WHERE id = $1 AND role = 'agent'`, [agentId]))[0];
  if (!a) throw notFound('Agent introuvable.', 'agent_not_found');
  return a;
}

/** L'autorité confie des boucles du stock à un agent : par nombre (les plus anciennes libres) ou par numéros. */
export async function assign(db: Db, auth: AuthContext, b: AssignBody) {
  return db.tx(async (q) => {
    const agent = await agentOf(q, b.agentId);
    if (!agent.active) throw invalid("Cet agent est désactivé : on ne lui confie pas de boucles.", undefined, 'agent_inactive');
    let rfids: string[];
    if (b.rfids) {
      const want = [...new Set(b.rfids.map(normalizeRfid).filter(Boolean))];
      const bad = want.filter((r) => !RFID_RE.test(r));
      if (bad.length) throw invalid(`« ${bad[0]} » n'est pas un numéro de boucle valide.`, undefined, 'tag_invalid');
      const ok = await q.query(
        'SELECT rfid FROM rfid_tags WHERE rfid = ANY($1::text[]) AND animal_id IS NULL AND (assigned_to IS NULL OR assigned_to = $2::uuid) FOR UPDATE',
        [want, b.agentId]);
      if (ok.length !== want.length) {
        const have = new Set(ok.map((r) => r.rfid as string));
        throw invalid(`${want.length - ok.length} numéro(s) ne sont pas disponibles (inconnus, déjà posés ou confiés à un autre agent), par exemple ${want.find((r) => !have.has(r))}.`, undefined, 'tags_unavailable');
      }
      rfids = want;
    } else {
      const rows = await q.query(
        `SELECT rfid FROM rfid_tags WHERE animal_id IS NULL AND assigned_to IS NULL AND ($2::text IS NULL OR batch = $2)
         ORDER BY created_at, rfid LIMIT $1 FOR UPDATE SKIP LOCKED`, [b.count, b.batch ?? null]);
      if (rows.length < b.count!) {
        throw invalid(`Il ne reste que ${rows.length} boucle(s) libre(s) non attribuée(s)${b.batch ? ` dans le lot ${b.batch}` : ''} : générez ou importez-en d'abord.`, { available: rows.length }, 'not_enough_tags');
      }
      rfids = rows.map((r) => r.rfid as string);
    }
    await q.query('UPDATE rfid_tags SET assigned_to = $2, assigned_at = now() WHERE rfid = ANY($1::text[]) AND animal_id IS NULL', [rfids, b.agentId]);
    await writeAudit(q, {
      actorId: auth.userId, action: 'tag.assigned',
      detail: { targetUserId: b.agentId, agentName: agent.name, agentCode: agent.code, count: rfids.length, batch: b.batch ?? null, rfids: rfids.length <= 50 ? rfids : undefined },
    });
    return { agentId: b.agentId, count: rfids.length };
  });
}

/** L'autorité retire à un agent des boucles qu'il n'a pas encore posées (toutes, ou celles indiquées). */
export async function release(db: Db, auth: AuthContext, b: ReleaseBody) {
  return db.tx(async (q) => {
    const agent = await agentOf(q, b.agentId);
    const want = b.rfids ? [...new Set(b.rfids.map(normalizeRfid))] : null;
    const rows = await q.query(
      `UPDATE rfid_tags SET assigned_to = NULL, assigned_at = NULL
       WHERE assigned_to = $1 AND animal_id IS NULL AND ($2::text[] IS NULL OR rfid = ANY($2::text[])) RETURNING rfid`,
      [b.agentId, want]);
    if (!rows.length) return { agentId: b.agentId, count: 0 };
    await writeAudit(q, {
      actorId: auth.userId, action: 'tag.released',
      detail: { targetUserId: b.agentId, agentName: agent.name, agentCode: agent.code, count: rows.length, rfids: rows.length <= 50 ? rows.map((r) => r.rfid) : undefined },
    });
    return { agentId: b.agentId, count: rows.length };
  });
}

/** Ce que voit l'agent : ses boucles à poser et celles qu'il a déjà posées, sans passer par une autre source. */
export async function mine(db: Db, auth: AuthContext) {
  const pending = await db.query(
    `SELECT rfid, batch, assigned_at FROM rfid_tags WHERE assigned_to = $1 AND animal_id IS NULL ORDER BY assigned_at, rfid LIMIT ${MAX_ASSIGN}`, [auth.userId]);
  const done = await db.query(
    `SELECT t.rfid, t.attached_at, a.id AS animal_id, a.public_code, a.name AS animal_name
     FROM rfid_tags t JOIN animals a ON a.id = t.animal_id WHERE t.attached_by = $1 ORDER BY t.attached_at DESC LIMIT 20`, [auth.userId]);
  const total = (await db.query(`SELECT count(*)::int AS n FROM rfid_tags WHERE attached_by = $1`, [auth.userId]))[0]!;
  const me = (await db.query('SELECT code FROM users WHERE id = $1', [auth.userId]))[0];
  return {
    code: (me?.code as string | null) ?? null,
    pending: pending.map((r) => ({ rfid: r.rfid as string, batch: r.batch as string, assignedAt: iso(r.assigned_at) })),
    attached: done.map((r) => ({ rfid: r.rfid as string, attachedAt: iso(r.attached_at), animal: { id: r.animal_id as string, code: r.public_code as string, name: r.animal_name as string | null } })),
    attachedTotal: Number(total.n),
  };
}
