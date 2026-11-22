import { randomInt } from 'node:crypto';
import type { Db } from '../../db/index.js';
import { conflict, invalid, notFound } from '../../lib/errors.js';
import { iso, writeAudit } from '../../lib/audit.js';
import { toCsv } from '../../lib/csv.js';
import type { AuthContext } from '../../plugins/auth.js';
import { loadVisible } from '../animals/service.js';
import { MAX_FREE_STOCK, MAX_IMPORT, RFID_RE, normalizeRfid, type AttachBody, type TagsQuery } from './schemas.js';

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

const FROM = `FROM rfid_tags t LEFT JOIN animals a ON a.id = t.animal_id LEFT JOIN users u ON u.id = t.attached_by`;
function filters(f: { status?: string; batch?: string; q?: string }): { where: string; params: unknown[] } {
  const w: string[] = []; const p: unknown[] = [];
  if (f.status === 'libre') w.push('t.animal_id IS NULL');
  if (f.status === 'attribuee') w.push('t.animal_id IS NOT NULL');
  if (f.batch) { p.push(f.batch); w.push(`t.batch = $${p.length}`); }
  if (f.q) { p.push(`%${f.q}%`); w.push(`(t.rfid ILIKE $${p.length} OR a.public_code ILIKE $${p.length} OR a.name ILIKE $${p.length})`); }
  return { where: w.length ? `WHERE ${w.join(' AND ')}` : '', params: p };
}

export async function list(db: Db, _auth: AuthContext, f: TagsQuery) {
  const { where, params } = filters(f);
  const total = Number((await db.query(`SELECT count(*)::int AS n ${FROM} ${where}`, params))[0]!.n);
  const rows = await db.query(
    `SELECT t.rfid, t.batch, t.source, t.created_at, t.attached_at, a.id AS animal_id, a.public_code, a.name AS animal_name, u.name AS attached_by_name
     ${FROM} ${where} ORDER BY t.created_at DESC, t.rfid LIMIT ${f.limit} OFFSET ${f.offset}`, params);
  return {
    total,
    items: rows.map((r) => ({
      rfid: r.rfid as string, batch: r.batch as string, source: r.source as string, createdAt: iso(r.created_at),
      status: r.animal_id ? 'attribuee' : 'libre',
      animal: r.animal_id ? { id: r.animal_id as string, code: r.public_code as string, name: r.animal_name as string | null } : null,
      attachedAt: iso(r.attached_at), attachedBy: (r.attached_by_name as string | null) ?? null,
    })),
  };
}

export async function summary(db: Db) {
  const t = (await db.query(`SELECT count(*)::int AS total, count(*) FILTER (WHERE animal_id IS NULL)::int AS free FROM rfid_tags`))[0]!;
  const batches = await db.query(
    `SELECT batch, min(source) AS source, min(created_at) AS created_at, count(*)::int AS total, count(*) FILTER (WHERE animal_id IS NULL)::int AS free
     FROM rfid_tags GROUP BY batch ORDER BY min(created_at) DESC LIMIT 50`);
  return {
    total: Number(t.total), free: Number(t.free), attached: Number(t.total) - Number(t.free),
    batches: batches.map((r) => ({ batch: r.batch as string, source: r.source as string, createdAt: iso(r.created_at), total: Number(r.total), free: Number(r.free) })),
  };
}

export async function exportCsv(db: Db, f: { status?: string; batch?: string }): Promise<string> {
  const { where, params } = filters(f);
  const rows = await db.query(
    `SELECT t.rfid, t.batch, t.source, t.created_at, t.attached_at, a.public_code ${FROM} ${where} ORDER BY t.created_at, t.rfid LIMIT 50000`, params);
  return toCsv(['rfid', 'lot', 'origine', 'statut', 'code_animal', 'cree_le', 'attribuee_le'],
    rows.map((r) => [r.rfid, r.batch, r.source, r.public_code ? 'attribuée' : 'libre', r.public_code ?? '', iso(r.created_at)?.slice(0, 10) ?? '', iso(r.attached_at)?.slice(0, 10) ?? '']));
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
    const tag = (await q.query('SELECT rfid, animal_id FROM rfid_tags WHERE rfid = $1 FOR UPDATE', [b.rfid]))[0];
    if (!tag) throw notFound("Cette boucle n'est pas dans le stock. Demandez à l'autorité de l'ajouter.", 'tag_unknown');
    if (tag.animal_id) throw conflict('tag_used', 'Cette boucle est déjà associée à un autre animal.');
    await q.query('UPDATE rfid_tags SET animal_id = $2, attached_by = $3, attached_at = now() WHERE rfid = $1', [b.rfid, row.id, auth.userId]);
    await q.query('UPDATE animals SET rfid = $2, updated_at = now() WHERE id = $1', [row.id, b.rfid]);
    await q.query(`INSERT INTO flows (animal_id, type, recorded_by, note) VALUES ($1,'identification',$2,$3)`, [row.id, auth.userId, `Boucle ${b.rfid}`]);
    await writeAudit(q, { actorId: auth.userId, animalId: row.id as string, action: 'tag.attached', detail: { rfid: b.rfid } });
    return { animalId: row.id as string, code: b.code, rfid: b.rfid };
  });
}
