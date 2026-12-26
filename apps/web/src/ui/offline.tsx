// « Travailler sans réseau » : préparer le téléphone (téléchargement à l'avance) et dire clairement ce qui est enregistré.
import { useEffect, useState } from 'react';
import fr from '../i18n/fr.json';
import { useLang } from '../i18n';
import { audioStatus, lastPrepared, prepareOffline, type Prepared } from '../api/prefetch';
import { PICTO } from '../lib/picto';
import { useAuth } from './auth';
import { Card, Speak, useToast } from './kit';

const AUDIO_KEYS = Object.keys(fr).filter((k) => /^(say|sym|toast)\./.test(k));
let running: Promise<Prepared> | null = null;
const EVT = 'carnet:prepared';

/** Lance la préparation (une seule à la fois) et prévient les écrans ouverts. */
export function runPrepare(uid: string, lang: string, onProgress?: (d: number, t: number) => void): Promise<Prepared> {
  running ??= prepareOffline(uid, { lang, audioKeys: AUDIO_KEYS, onProgress }).finally(() => { running = null; window.dispatchEvent(new Event(EVT)); });
  return running;
}

/** Au démarrage, si la dernière préparation date de plus de 6 h et que le réseau est là, on prépare sans rien demander. */
export function useAutoPrepare(enabled: boolean, online: boolean): void {
  const { user } = useAuth();
  const { lang } = useLang();
  useEffect(() => {
    if (!enabled || !online || !user) return;
    const p = lastPrepared(user.id);
    if (p && Date.now() - new Date(p.at).getTime() < 6 * 3_600_000) return;
    const id = setTimeout(() => { void runPrepare(user.id, lang).catch(() => undefined); }, 4000);
    return () => clearTimeout(id);
  }, [enabled, online, user?.id, lang]); // eslint-disable-line react-hooks/exhaustive-deps
}

export function OfflineCard({ simple = false }: { simple?: boolean }) {
  const { user } = useAuth();
  const { t, lang } = useLang();
  const toast = useToast();
  const [prep, setPrep] = useState<Prepared | null>(() => lastPrepared(user!.id));
  const [prog, setProg] = useState<[number, number] | null>(null);
  useEffect(() => { const f = () => setPrep(lastPrepared(user!.id)); window.addEventListener(EVT, f); return () => window.removeEventListener(EVT, f); }, [user]);
  const go = async () => {
    setProg([0, 1]);
    try {
      const r = await runPrepare(user!.id, lang, (d, tt) => setProg([d, tt]));
      toast(t('offline.ready', { n: r.animals }), 'ok');
    } catch { toast(t('offline.failed'), 'err'); } finally { setProg(null); }
  };
  const when = prep ? new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }).format(new Date(prep.at)) : '';
  const body = (
    <>
      <p>{prep ? t('offline.last', { d: when }) : t('offline.never')}</p>
      {prep && <p className="mute">{t('offline.counts', { n: prep.animals, a: prep.audios })}</p>}
      {prog && <div className="bar-progress" role="progressbar" aria-valuenow={prog[0]} aria-valuemax={prog[1]}><i style={{ width: `${Math.min(100, (prog[0] * 100) / Math.max(prog[1], 1))}%` }} /></div>}
      <button type="button" className={`btn pri${simple ? ' sread' : ''}`} disabled={!!prog || !navigator.onLine} onClick={() => void go()}>{PICTO.next} {t('offline.prepare')}</button>
      {!navigator.onLine && <p className="mute">{t('offline.needNet')}</p>}
    </>
  );
  return simple
    ? <div className="sdone offline-simple"><span className="big" aria-hidden="true">📥</span><b>{t('offline.title')}</b><Speak k="offline.title" text="" />{body}</div>
    : <Card title={t('offline.title')}>{body}</Card>;
}

// ---------- Pastille « tout est bien installé ? » : rouge, orange ou vert, pour l'agent de terrain ----------
type Level = 'red' | 'orange' | 'green';
interface Check { id: string; level: Level; text: string }
const WORST: Record<Level, number> = { green: 0, orange: 1, red: 2 };

export function useReadiness(): { level: Level; checks: Check[] } | null {
  const { user } = useAuth();
  const { t, lang } = useLang();
  const [r, setR] = useState<{ level: Level; checks: Check[] } | null>(null);
  useEffect(() => {
    if (!user) return;
    let alive = true;
    const run = async () => {
      const checks: Check[] = [];
      // 1. application installée pour le hors-ligne (service worker actif)
      const sw = 'serviceWorker' in navigator && !!navigator.serviceWorker.controller;
      const secure = location.protocol === 'https:' || location.hostname === 'localhost';
      checks.push({ id: 'sw', level: sw ? 'green' : 'red', text: sw ? t('ready.sw.ok') : secure ? t('ready.sw.no') : t('ready.sw.https') });
      // 2. données enregistrées (animaux, fiches, rappels…)
      const p = lastPrepared(user.id);
      const age = p ? Date.now() - new Date(p.at).getTime() : Infinity;
      checks.push(!p ? { id: 'data', level: 'red', text: t('ready.data.none') }
        : age > 24 * 3_600_000 ? { id: 'data', level: 'orange', text: t('ready.data.old') }
        : { id: 'data', level: 'green', text: t('ready.data.ok', { n: p.animals }) });
      // 3. voix enregistrées téléchargées
      const a = await audioStatus();
      checks.push(a.total <= 0 ? { id: 'voices', level: 'green', text: t('ready.voices.none') }
        : a.cached >= a.total ? { id: 'voices', level: 'green', text: t('ready.voices.ok', { c: a.cached, t: a.total }) }
        : { id: 'voices', level: 'orange', text: t('ready.voices.part', { c: a.cached, t: a.total }) });
      // 4. voix française installée sur le téléphone (utile quand la langue est le français)
      const vs = 'speechSynthesis' in window ? (window.speechSynthesis.getVoices?.() ?? []) : [];
      const frLocal = vs.some((v) => v.lang.toLowerCase().startsWith('fr') && v.localService);
      if (lang === 'fr') checks.push({ id: 'fr', level: frLocal ? 'green' : 'orange', text: frLocal ? t('ready.fr.ok') : t('ready.fr.no') });
      if (alive) setR({ level: checks.reduce<Level>((w, c) => (WORST[c.level] > WORST[w] ? c.level : w), 'green'), checks });
    };
    void run();
    const again = () => void run();
    const id = setInterval(again, 5000);
    for (const e of [EVT, 'online', 'offline']) window.addEventListener(e, again);
    return () => { alive = false; clearInterval(id); for (const e of [EVT, 'online', 'offline']) window.removeEventListener(e, again); };
  }, [user, t, lang]);
  return r;
}

const DOT_TEXT = { red: 'ready.not', orange: 'ready.almost', green: 'ready.ready' } as const;

/** Titre de la carte « Mon code » : la pastille de couleur devant, puis le texte. */
export function ReadyTitle({ children }: { children: string }) {
  const r = useReadiness();
  const { t } = useLang();
  return (
    <>
      {r && <span className={`readydot ${r.level}`} role="img" aria-label={t(DOT_TEXT[r.level])} title={t(DOT_TEXT[r.level])} data-testid="ready-dot" data-level={r.level} />}
      {children}
    </>
  );
}

/** Détail de la pastille : une ligne par vérification, avec une icône (la couleur ne porte pas seule le sens). */
export function ReadyList() {
  const r = useReadiness();
  const { t } = useLang();
  if (!r) return null;
  const icon = { green: '✔', orange: '⚠', red: '✖' } as const;
  return (
    <div className="readybox" data-testid="ready-list">
      <p><b>{t(DOT_TEXT[r.level])}</b></p>
      <ul>{r.checks.map((c) => <li key={c.id} className={c.level}><span aria-hidden="true">{icon[c.level]}</span> {c.text}</li>)}</ul>
    </div>
  );
}
