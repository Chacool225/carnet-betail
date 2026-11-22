import { z } from 'zod';
import type { Db } from '../../db/index.js';
import { invalid } from '../../lib/errors.js';
import type { AuthContext } from '../../plugins/auth.js';
import { INDIVIDUAL_ONLY, LOT_ONLY, createAnimalBody, type CreateAnimalBody, type Species } from './schemas.js';
import { createAnimalIn, userZone } from './service.js';

/** Colonnes du modèle : espece;nom;race;sexe;naissance;effectif;poids;boucle;zone (type facultatif : individuel ou lot). */
export const IMPORT_MAX_ROWS = 200;
export const importBody = z.object({
  rows: z.array(z.record(z.string().max(200).nullable().optional())).min(1, 'Le fichier est vide.').max(IMPORT_MAX_ROWS, `Maximum ${IMPORT_MAX_ROWS} lignes par import.`),
  dryRun: z.boolean().default(false),
});
export type ImportBody = z.infer<typeof importBody>;

export interface ImportError { line: number; message: string }
export interface ImportResult { total: number; valid: number; created: number; errors: ImportError[]; animals: { code: string; name: string }[] }

const plain = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const KEY_ALIASES: Record<string, string> = {
  espece: 'espece', species: 'espece', type: 'type', nom: 'nom', name: 'nom', race: 'race', breed: 'race', sexe: 'sexe', sex: 'sexe',
  naissance: 'naissance', 'date de naissance': 'naissance', 'ne le': 'naissance', effectif: 'effectif', quantite: 'effectif', qte: 'effectif', nombre: 'effectif',
  poids: 'poids', 'poids moyen': 'poids', boucle: 'boucle', rfid: 'boucle', zone: 'zone',
};
const SPECIES_ALIASES: Record<string, Species> = {
  bovin: 'bovin', boeuf: 'bovin', vache: 'bovin', taureau: 'bovin', ovin: 'ovin', mouton: 'ovin', brebis: 'ovin', caprin: 'caprin', chevre: 'caprin', equide: 'equide', cheval: 'equide', ane: 'equide', chien: 'chien', chat: 'chat',
  porcin: 'porcin', porc: 'porcin', cochon: 'porcin', volaille: 'volaille', poulet: 'volaille', poule: 'volaille', lapin: 'lapin', poisson: 'poisson',
};

function toDate(v: string): string | undefined {
  const t = v.trim();
  const fr = /^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/.exec(t);
  if (fr) return `${fr[3]}-${fr[2]!.padStart(2, '0')}-${fr[1]!.padStart(2, '0')}`;
  return t;
}
const toNum = (v: string): number => Number(v.trim().replace(/\s/g, '').replace(',', '.'));

/** Traduit une ligne du tableur (colonnes en français, valeurs libres) vers le corps d'une création de fiche. */
export function rowToBody(raw: Record<string, string | null | undefined>, zones: Map<string, string>, defaultZone: string | null): { body?: CreateAnimalBody; zoneId?: string; errors: string[] } {
  const r: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    const key = KEY_ALIASES[plain(k)];
    if (key && v != null && String(v).trim() !== '') r[key] = String(v).trim();
  }
  const errors: string[] = [];
  const species = r.espece ? SPECIES_ALIASES[plain(r.espece)] : undefined;
  if (!r.nom) errors.push('nom manquant');
  if (!r.espece) errors.push('espèce manquante');
  else if (!species) errors.push(`espèce inconnue « ${r.espece} » (bovin, ovin, caprin, porcin, volaille, lapin, poisson)`);
  let kind: 'individual' | 'lot' | undefined;
  if (species) {
    const asked = r.type ? (plain(r.type).startsWith('lot') ? 'lot' : plain(r.type).startsWith('ind') ? 'individual' : undefined) : undefined;
    if (r.type && !asked) errors.push(`type inconnu « ${r.type} » (individuel ou lot)`);
    kind = LOT_ONLY.includes(species) ? 'lot' : INDIVIDUAL_ONLY.includes(species) ? 'individual' : asked ?? (r.effectif ? 'lot' : 'individual');
  }
  let sex: 'M' | 'F' | undefined;
  if (r.sexe) {
    const x = plain(r.sexe);
    sex = x === 'm' || x === 'male' || x === 'mâle' ? 'M' : x === 'f' || x === 'femelle' ? 'F' : undefined;
    if (!sex) errors.push(`sexe inconnu « ${r.sexe} » (M ou F)`);
  }
  let zoneId = defaultZone ?? undefined;
  if (r.zone) {
    zoneId = zones.get(plain(r.zone));
    if (!zoneId) errors.push(`zone inconnue « ${r.zone} »`);
  }
  if (!zoneId && !errors.some((e) => e.startsWith('zone'))) errors.push("zone manquante (colonne « zone » ou zone de votre profil)");
  if (errors.length || !species || !kind) return { errors };
  const cand: Record<string, unknown> = { species, kind, name: r.nom ?? '' };
  if (r.race) cand.breed = r.race;
  if (sex) cand.sex = sex;
  if (r.naissance) cand.bornOn = toDate(r.naissance);
  if (r.effectif) cand.qty = toNum(r.effectif);
  if (r.poids) cand.avgWeightKg = toNum(r.poids);
  if (r.boucle) cand.rfid = r.boucle.replace(/\s/g, '');
  const p = createAnimalBody.safeParse(cand);
  if (!p.success) {
    const label: Record<string, string> = { name: 'nom', qty: 'effectif', avgWeightKg: 'poids', bornOn: 'naissance', rfid: 'boucle', breed: 'race', kind: 'type', sex: 'sexe' };
    return { errors: p.error.issues.map((i) => `${label[String(i.path[0])] ?? i.path[0]} : ${i.message}`) };
  }
  return { body: p.data, zoneId, errors: [] };
}

/**
 * Importe jusqu'à 200 fiches d'un coup. Tout ou rien : si une seule ligne est refusée, rien n'est créé et chaque erreur est
 * renvoyée avec son numéro de ligne (la ligne 1 du tableur est l'en-tête). `dryRun` vérifie sans rien écrire.
 */
export async function importAnimals(db: Db, auth: AuthContext, b: ImportBody): Promise<ImportResult> {
  const zoneRows = await db.query<{ id: string; name: string }>('SELECT id, name FROM zones');
  const zones = new Map(zoneRows.map((z) => [plain(z.name), z.id]));
  const defaultZone = await userZone(db, auth.userId);
  const errors: ImportError[] = [];
  const parsed: { body: CreateAnimalBody; zoneId: string; line: number }[] = [];
  const seenRfid = new Map<string, number>();
  b.rows.forEach((raw, i) => {
    const line = i + 2;
    const r = rowToBody(raw, zones, defaultZone);
    if (r.errors.length) { for (const m of r.errors) errors.push({ line, message: m }); return; }
    const rfid = r.body!.rfid;
    if (rfid) {
      const first = seenRfid.get(rfid);
      if (first) { errors.push({ line, message: `boucle ${rfid} déjà utilisée à la ligne ${first}` }); return; }
      seenRfid.set(rfid, line);
    }
    parsed.push({ body: r.body!, zoneId: r.zoneId!, line });
  });
  const rfids = parsed.map((p) => p.body.rfid).filter((x): x is string => !!x);
  if (rfids.length) {
    const taken = new Set((await db.query<{ rfid: string }>('SELECT rfid FROM animals WHERE rfid = ANY($1::text[])', [rfids])).map((r) => r.rfid));
    for (let k = parsed.length - 1; k >= 0; k--) {
      const p = parsed[k]!;
      if (p.body.rfid && taken.has(p.body.rfid)) { errors.push({ line: p.line, message: `boucle ${p.body.rfid} déjà enregistrée sur une autre fiche` }); parsed.splice(k, 1); }
    }
  }
  errors.sort((x, y) => x.line - y.line);
  const out: ImportResult = { total: b.rows.length, valid: parsed.length, created: 0, errors, animals: [] };
  if (b.dryRun || errors.length) return out;
  if (!parsed.length) throw invalid('Aucune ligne à importer.', []);
  await db.tx(async (q) => {
    for (const p of parsed) {
      const a = await createAnimalIn(q, auth, p.body, p.zoneId, 'animal.imported', { line: p.line });
      out.animals.push({ code: a.code, name: a.name });
    }
  });
  out.created = out.animals.length;
  return out;
}
