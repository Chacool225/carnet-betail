// Travail sans réseau : « préparer le téléphone » télécharge à l'avance ce dont un éleveur a besoin sur le terrain
// (liste et fiches des animaux, rappels, alertes, marché, messages, demandes, historique) et les voix de la langue choisie.
// Tout est rangé dans les mêmes copies locales que celles lues par les écrans (cachedGet) : un écran hors-ligne affiche ces copies.
import type { Animal, AnimalCard, Page } from './types';
import { cachedGet, qs, store } from './client';

export interface Prepared { at: string; animals: number; audios: number; failed: number }
const KEY = (uid: string) => `carnet.prepared.${uid}`;
const MAX_ANIMALS = 60; // limite le volume stocké sur le téléphone

export const lastPrepared = (uid: string): Prepared | null => { try { return JSON.parse(store.get(KEY(uid)) ?? 'null'); } catch { return null; } };

/** Chemins des écrans : identiques à ceux de chaque page, sinon la copie préparée ne serait pas retrouvée. */
export const PATHS = {
  animalsHome: `/animals${qs({ status: 'actif', limit: 100 })}`,
  animalsPage: `/animals${qs({ status: 'actif', sort: 'created', order: 'desc', page: 1, limit: 20 })}`,
  events: (id: string) => `/animals/${id}/health-events${qs({ order: 'desc' })}`,
  casesAll: (id: string) => `/animals/${id}/cases`,
  cases: (id: string) => `/animals/${id}/cases${qs({ order: 'desc' })}`,
  alertsHome: '/alerts?handled=false&limit=3',
  alertsSimple: `/alerts${qs({ handled: 'false', limit: 20 })}`,
  history: `/me/history${qs({ limit: 30 })}`,
  market: `/market${qs({ limit: 20 })}`,
  notifications: `/me/notifications${qs({ limit: 20 })}`,
  received: `/purchase-requests${qs({ limit: 20 })}`,
  sent: `/me/purchase-requests${qs({ limit: 20 })}`,
};

/** Télécharge, ligne après ligne, ce qui sert hors-ligne. `audioKeys` : clés des phrases dites ; `lang` : langue dont on garde les voix. */
export async function prepareOffline(uid: string, opts: { lang: string; audioKeys: string[]; onProgress?: (done: number, total: number) => void }): Promise<Prepared> {
  const fixed = [PATHS.animalsHome, PATHS.animalsPage, '/reminders?days=7', '/reminders?days=30', PATHS.alertsHome, PATHS.alertsSimple, PATHS.history, PATHS.market, PATHS.notifications, PATHS.received, PATHS.sent, '/tags/mine', '/zones'];
  let failed = 0, animals = 0, audios = 0, done = 0;
  const total0 = fixed.length;
  const tick = (total: number) => { done++; opts.onProgress?.(done, total); };
  let total = total0;
  const get = async (path: string, scope = uid) => { try { return (await cachedGet<any>(path, path === '/zones' ? 'public' : scope)).data; } catch { failed++; return null; } finally { tick(total); } };
  let list: Page<Animal> | null = null;
  for (const p of fixed) { const r = await get(p); if (p === PATHS.animalsHome) list = r; }
  const items = (list?.items ?? []).slice(0, MAX_ANIMALS);
  total = total0 + items.length * 5 + (opts.lang === 'fr' ? 0 : opts.audioKeys.length);
  for (const a of items) {
    const ok = await Promise.all([get(`/animals/${a.id}`), get(`/animals/${a.id}/health-summary`), get(PATHS.cases(a.id)), get(PATHS.events(a.id)), get(PATHS.casesAll(a.id))]);
    if (ok[0]) animals++;
  }
  if (opts.lang !== 'fr') {
    for (const k of opts.audioKeys) {
      try { const r = await fetch(`/audio/${opts.lang}/${encodeURIComponent(k)}.mp3`); if (r.ok) { await r.arrayBuffer(); audios++; } } catch { /* pas d'enregistrement ou réseau coupé */ }
      tick(total);
    }
  }
  const out: Prepared = { at: new Date().toISOString(), animals, audios, failed };
  store.set(KEY(uid), JSON.stringify(out));
  return out;
}

/** Hors-ligne : retrouve une fiche dans la liste préparée, par code ou par boucle RFID. */
export function findCachedAnimal(uid: string, p: { code?: string; rfid?: string }): AnimalCard | null {
  for (const path of [PATHS.animalsHome, PATHS.animalsPage]) {
    try {
      const raw = store.get(`carnet.cache.${uid}.${path}`);
      if (!raw) continue;
      const a = (JSON.parse(raw).data as Page<Animal>).items.find((x) => (p.code && x.code === p.code) || (p.rfid && x.rfid === p.rfid));
      if (a) return { id: a.id, code: a.code, species: a.species, kind: a.kind, name: a.name, status: a.status, zone: a.zone.name, ownerName: a.owner.name, stolen: a.status === 'vole', hasRfid: !!a.rfid, access: a.access ?? 'owner' };
    } catch { /* copie illisible */ }
  }
  return null;
}
