import { useState } from 'react';
import { useLang } from '../i18n';
import { Modal, Speak, useAutoSpeak } from './kit';

const STEPS = [{ icon: '👋', k: 'say.tuto.1' }, { icon: '👆', k: 'say.tuto.2' }, { icon: '🔊', k: 'say.tuto.3' }, { icon: '🤒', k: 'say.tuto.4' }] as const;
const flag = (uid: string) => `carnet.tuto.${uid}`;
export const tutoSeen = (uid: string): boolean => { try { return localStorage.getItem(flag(uid)) === '1'; } catch { return false; } };

/** Aide parlée, sans texte à lire : s'ouvre une fois à la première utilisation du mode simple. Chaque écran se dit tout seul. */
export function Tutorial({ uid, onClose }: { uid: string; onClose: () => void }) {
  const [i, setI] = useState(0);
  const { t } = useLang();
  const s = STEPS[i]!;
  useAutoSpeak(true, s.k);
  const end = () => { try { localStorage.setItem(flag(uid), '1'); } catch { /* stockage indisponible : l'aide pourra revenir */ } onClose(); };
  return (
    <Modal title="👋" onClose={end}>
      <div className="tuto">
        <div className="sdots" aria-hidden="true">{STEPS.map((_, n) => <span key={n} className={n <= i ? 'on' : ''} />)}</div>
        <span className="big" aria-hidden="true">{s.icon}</span>
        <p className="sask"><Speak k={s.k} text="" /> {t(s.k)}</p>
        <div className="sact">
          <button type="button" className="sbtn no" aria-label={t('tuto.skip')} onClick={end}>✖</button>
          <button type="button" className="sbtn yes" aria-label={i < STEPS.length - 1 ? t('simple.next') : 'OK'} onClick={() => (i < STEPS.length - 1 ? setI(i + 1) : end())}>{i < STEPS.length - 1 ? '➡' : '✔'}</button>
        </div>
      </div>
    </Modal>
  );
}
