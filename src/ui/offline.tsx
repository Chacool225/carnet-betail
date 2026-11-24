// « Travailler sans réseau » : préparer le téléphone (téléchargement à l'avance) et dire clairement ce qui est enregistré.
import { useEffect, useState } from 'react';
import fr from '../i18n/fr.json';
import { useLang } from '../i18n';
import { lastPrepared, prepareOffline, type Prepared } from '../api/prefetch';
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
