import type { Db, Queryable, Row } from '../../db/index.js';
import { AppError, forbidden, notFound } from '../../lib/errors.js';
import { iso, writeAudit } from '../../lib/audit.js';
import { notify } from '../../lib/notify.js';
import type { AuthContext } from '../../plugins/auth.js';
import { userZone } from '../animals/service.js';
import type { CreateCampaignBody } from './schemas.js';

export interface Coverage { eligible: number; done: number; rate: number }
export interface CampaignDto {
  id: string; title: string; vaccine: string; species: string | null; zone: { id: string; name: string } | null;
  startsOn: string; endsOn: string; note: string | null; status: 'active' | 'close'; createdAt: string; closedAt: string | null;
  inProgress: boolean; coverage: Coverage;
}

/** Libellé comparé sans accents ni majuscules : « Charbon » et « charbon symptomatique » ne sont PAS confondus (égalité stricte après nettoyage). */
const NORM = (col: string) => `lower(translate(btrim(${col}), 'àâäéèêëîïôöùûüçÀÂÄÉÈÊËÎÏÔÖÙÛÜÇ', 'aaaeeeeiioouuucAAAEEEEIIOOUUUC'))`;

/** Animaux concernés : actifs, de l'espèce et de la zone visées. Un lot compte pour sa quantité ; la quantité est lue au jour de la requête. */
const ELIGIBLE = `a.status = 'actif' AND ($2::text IS NULL OR a.species = $2) AND ($3::uuid IS NULL OR a.zone_id = $3)`;
const HEADS = `CASE WHEN a.kind = 'lot' THEN COALESCE(a.qty, 0) ELSE 1 END`;
/** Vacciné = au moins un vaccin du bon libellé enregistré pendant la campagne, et pas annulé par une correction. */
const DONE_EXISTS = `EXISTS (SELECT 1 FROM health_events h WHERE h.animal_id = a.id AND h.type = 'vaccin'
    AND ${NORM('h.label')} = ${NORM('$1::text')} AND h.done_on BETWEEN $4::date AND $5::date
    AND NOT EXISTS (SELECT 1 FROM health_events c WHERE c.corrects_event_id = h.id))`;

const rate = (done: number, eligible: number): number => (eligible ? Math.round((done / eligible) * 1000) / 10 : 0);

async function coverageOf(q: Queryable, c: Row): Promise<Coverage> {
  const r = (await q.query(
    `SELECT COALESCE(SUM(${HEADS}),0)::int AS eligible, COALESCE(SUM(CASE WHEN ${DONE_EXISTS} THEN ${HEADS} ELSE 0 END),0)::int AS done
     FROM animals a WHERE ${ELIGIBLE}`,
    [c.vaccine, c.species, c.zone_id, c.starts_on, c.ends_on],
  ))[0]!;
  return { eligible: r.eligible, done: r.done, rate: rate(r.done, r.eligible) };
}

async function toDto(q: Queryable, r: Row): Promise<CampaignDto> {
  const today = new Date().toISOString().slice(0, 10);
  return {
    id: r.id, title: r.title, vaccine: r.vaccine, species: r.species ?? null,
    zone: r.zone_id ? { id: r.zone_id, name: r.zone_name } : null,
    startsOn: r.starts_on, endsOn: r.ends_on, note: r.note ?? null, status: r.status,
    createdAt: iso(r.created_at)!, closedAt: iso(r.closed_at),
    inProgress: r.status === 'active' && r.starts_on <= today && r.ends_on >= today,
    coverage: await coverageOf(q, r),
  };
}

const SELECT = `SELECT c.*, z.name AS zone_name FROM campaigns c LEFT JOIN zones z ON z.id = c.zone_id`;

export async function createCampaign(db: Db, auth: AuthContext, b: CreateCampaignBody): Promise<CampaignDto> {
  if (b.zoneId && !(await db.query('SELECT 1 FROM zones WHERE id = $1', [b.zoneId]))[0]) throw new AppError(422, 'validation_error', 'Zone inconnue.');
  return db.tx(async (q) => {
    const id = (await q.query<{ id: string }>(
      `INSERT INTO campaigns (title, vaccine, species, zone_id, starts_on, ends_on, note, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [b.title, b.vaccine, b.species ?? null, b.zoneId ?? null, b.startsOn, b.endsOn, b.note ?? null, auth.userId],
    ))[0]!.id;
    await writeAudit(q, { actorId: auth.userId, action: 'campaign.created', detail: { title: b.title, vaccine: b.vaccine, species: b.species ?? null, zoneId: b.zoneId ?? null } });
    // Prévient les éleveurs concernés (qui ont au moins un animal actif visé) : une notification par éleveur.
    const owners = await q.query<{ owner_id: string }>(
      `SELECT DISTINCT a.owner_id FROM animals a WHERE a.status = 'actif' AND ($1::text IS NULL OR a.species = $1) AND ($2::uuid IS NULL OR a.zone_id = $2)`,
      [b.species ?? null, b.zoneId ?? null],
    );
    for (const o of owners) {
      await notify(q, { userId: o.owner_id, kind: 'campagne', title: `Campagne de vaccination : ${b.title}`, body: `Vaccin « ${b.vaccine} » du ${b.startsOn} au ${b.endsOn}.`, link: `/campagnes/${id}`, dedupeKey: `campagne:${id}` });
    }
    const row = (await q.query(`${SELECT} WHERE c.id = $1`, [id]))[0]!;
    return toDto(q, row);
  });
}

/** Autorité : toutes. Autres rôles : les campagnes nationales, celles de leur zone, et celles qui visent un de leurs animaux. */
export async function listCampaigns(db: Db, auth: AuthContext, status?: 'active' | 'close'): Promise<{ items: CampaignDto[] }> {
  const where: string[] = []; const p: unknown[] = [];
  if (status) { p.push(status); where.push(`c.status = $${p.length}`); }
  if (auth.role !== 'autorite') {
    const zone = await userZone(db, auth.userId);
    p.push(zone); const zi = p.length; p.push(auth.userId); const ui = p.length;
    where.push(`(c.zone_id IS NULL OR c.zone_id = $${zi}::uuid OR EXISTS (SELECT 1 FROM animals a WHERE a.owner_id = $${ui} AND a.status = 'actif' AND a.zone_id = c.zone_id))`);
  }
  const rows = await db.query(`${SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY (c.status = 'active') DESC, c.ends_on DESC, c.id LIMIT 100`, p);
  return { items: await Promise.all(rows.map((r) => toDto(db, r))) };
}

export interface CampaignDetail extends CampaignDto {
  byZone: { zone: string; eligible: number; done: number; rate: number }[];
  /** Pour un éleveur : ses animaux concernés et lesquels restent à vacciner. */
  mine: { eligible: number; done: number; pending: { id: string; code: string; name: string; qty: number | null }[] } | null;
}

export async function getCampaign(db: Db, auth: AuthContext, id: string): Promise<CampaignDetail> {
  const row = (await db.query(`${SELECT} WHERE c.id = $1`, [id]))[0];
  if (!row) throw notFound('Campagne introuvable.');
  if (auth.role !== 'autorite' && row.zone_id) {
    const zone = await userZone(db, auth.userId);
    const mine = (await db.query('SELECT 1 FROM animals WHERE owner_id = $1 AND zone_id = $2 LIMIT 1', [auth.userId, row.zone_id]))[0];
    if (zone !== row.zone_id && !mine) throw forbidden("Cette campagne ne concerne pas votre zone.");
  }
  const dto = await toDto(db, row);
  const zones = await db.query(
    `SELECT z.name AS zone, COALESCE(SUM(${HEADS}),0)::int AS eligible, COALESCE(SUM(CASE WHEN ${DONE_EXISTS} THEN ${HEADS} ELSE 0 END),0)::int AS done
     FROM animals a JOIN zones z ON z.id = a.zone_id WHERE ${ELIGIBLE} GROUP BY z.name ORDER BY z.name`,
    [row.vaccine, row.species, row.zone_id, row.starts_on, row.ends_on],
  );
  let mine: CampaignDetail['mine'] = null;
  if (auth.role === 'eleveur' || auth.role === 'particulier') {
    const list = await db.query(
      `SELECT a.id, a.public_code, a.name, a.qty, a.kind, ${DONE_EXISTS} AS done FROM animals a WHERE ${ELIGIBLE} AND a.owner_id = $6 ORDER BY a.name`,
      [row.vaccine, row.species, row.zone_id, row.starts_on, row.ends_on, auth.userId],
    );
    mine = {
      eligible: list.length, done: list.filter((a) => a.done).length,
      pending: list.filter((a) => !a.done).map((a) => ({ id: a.id, code: a.public_code, name: a.name, qty: a.kind === 'lot' ? a.qty : null })),
    };
  }
  return { ...dto, byZone: zones.map((z) => ({ zone: z.zone, eligible: z.eligible, done: z.done, rate: rate(z.done, z.eligible) })), mine };
}

export async function closeCampaign(db: Db, auth: AuthContext, id: string): Promise<CampaignDto> {
  return db.tx(async (q) => {
    const cur = (await q.query(`${SELECT} WHERE c.id = $1 FOR UPDATE OF c`, [id]))[0];
    if (!cur) throw notFound('Campagne introuvable.');
    if (cur.status === 'close') return toDto(q, cur);
    await q.query(`UPDATE campaigns SET status = 'close', closed_at = now() WHERE id = $1`, [id]);
    await writeAudit(q, { actorId: auth.userId, action: 'campaign.closed', detail: { title: cur.title } });
    return toDto(q, (await q.query(`${SELECT} WHERE c.id = $1`, [id]))[0]!);
  });
}
