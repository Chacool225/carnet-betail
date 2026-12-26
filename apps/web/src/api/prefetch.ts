// Travail sans réseau : « préparer le téléphone » télécharge à l'avance ce dont un éleveur a besoin sur le terrain
// (liste et fiches des animaux, rappels, alertes, marché, messages, demandes, historique) et les voix de la langue choisie.
// Tout est rangé dans les mêmes copies locales que celles lues par les écrans (cachedGet) : un écran hors-ligne affiche ces copies.
import type { Animal, AnimalCard, Page } from './types';
import { cachedGet, qs, store } from './client';

export interface Prepared { at: string; animals: number; audios: number; failed: number }
const KEY = (uid: string) => `carnet.prepared.${uid}`;
const MAX_ANIMALS = 60; // limite le volume stocké sur le téléphone

/** Télécharge TOUTES les voix enregistrées (toutes les langues, celle en cours d'abord) dans le cache du téléphone, sans attendre qu'on les écoute. Reprend là où elle s'est arrêtée. */
let warming = false;
export async function warmAudio(first = ''): Promise<number> {
  if (warming || typeof caches === 'undefined' || navigator.onLine === false) return 0;
  warming = true; let n = 0;
  try {
    const r = await fetch('/audio/manifest.json', { cache: 'no-store' });
    if (!r.ok) return 0;
    const m = (await r.json()) as { langs: Record<string, string[]> };
    const cache = await caches.open('carnet-audio-v1');
    const langs = Object.keys(m.langs).sort((a, b) => Number(b === first) - Number(a === first));
    for (const lang of langs) {
      for (let i = 0; i < m.langs[lang].length; i += 3) {
        await Promise.all(m.langs[lang].slice(i, i + 3).map(async (k) => {
          const url = `/audio/${lang}/${encodeURIComponent(k)}.mp3`;
          try {
            if (await cache.match(url)) return;
            const res = await fetch(url);
            if (res.ok) { await cache.put(url, res.clone()); n++; }
          } catch { /* réseau coupé : on reprendra au prochain démarrage */ }
        }));
      }
    }
  } catch { /* pas de liste de voix */ } finally { warming = false; try { window.dispatchEvent(new Event('carnet:prepared')); } catch { /* pas de fenêtre */ } }
  return n;
}

/** Combien de voix enregistrées existent, et combien sont déjà dans le cache du téléphone. */
export async function audioStatus(): Promise<{ total: number; cached: number }> {
  try {
    const m = (await (await fetch('/audio/manifest.json')).json()) as { langs: Record<string, string[]> };
    const cache = await caches.open('carnet-audio-v1');
    const have = new Set((await cache.keys()).map((r) => new URL(r.url).pathname));
    let total = 0, cached = 0;
    for (const [lang, keys] of Object.entries(m.langs)) for (const k of keys) { total++; if (have.has(`/audio/${lang}/${encodeURIComponent(k)}.mp3`)) cached++; }
    return { total, cached };
  } catch { return { total: -1, cached: 0 }; }
}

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
    let keys = opts.audioKeys;
    try { const m = await (await fetch('/audio/manifest.json', { cache: 'no-store' })).json(); keys = m.langs?.[opts.lang] ?? keys; } catch { /* liste indisponible : on essaie les clés connues */ }
    total = total0 + items.length * 5 + keys.length;
    for (const k of keys) {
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
