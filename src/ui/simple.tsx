import { useEffect, useRef, useState, type ReactNode } from 'react';
import { playPhrase, useLang, type Lang } from '../i18n';
import { comfort, haptic } from '../lib/voice';
import { PICTO } from '../lib/picto';
import { Modal, Speak, useAutoSpeak } from './kit';

/** Assistant en grosses images : points de progression, consigne dite à voix haute, 2 gros boutons (retour/annuler et suivant/valider). */
export function Wizard({ title, phrases, step, setStep, onClose, onSubmit, canNext = true, busy, danger, children }: {
  title: string; phrases: string[]; step: number; setStep: (n: number) => void; onClose: () => void; onSubmit: () => void;
  canNext?: boolean; busy?: boolean; danger?: boolean; children: ReactNode;
}) {
  const { t } = useLang();
  const last = step === phrases.length - 1;
  useAutoSpeak(comfort().autoVoice, phrases[step]!);
  const go = (fn: () => void) => () => { haptic(); fn(); };
  return (
    <Modal title={title} onClose={onClose} wide>
      <div className="sstep">
        <div className="sdots" aria-hidden="true">{phrases.map((_, i) => <span key={i} className={i <= step ? 'on' : ''} />)}</div>
        <p className="sask"><Speak k={phrases[step]!} text="" /> {t(phrases[step]!)}</p>
        {children}
        <div className="sact">
          <button type="button" className="sbtn no" aria-label={t('simple.cancel')} onClick={go(() => (step === 0 ? onClose() : setStep(step - 1)))}>{step === 0 ? PICTO.no : PICTO.back}</button>
          {last
            ? <button type="button" className={`sbtn ${danger ? 'warn' : 'yes'}`} aria-label={t('simple.send')} disabled={busy || !canNext} onClick={go(onSubmit)}>{PICTO.yes}</button>
            : <button type="button" className="sbtn yes" aria-label={t('simple.next')} disabled={!canNext} onClick={go(() => setStep(step + 1))}>{PICTO.next}</button>}
        </div>
      </div>
    </Modal>
  );
}

/** Choix d'un nombre : gros ➖ ➕ ou saisie directe au clavier numérique, grand chiffre et rangée d'icônes pour « voir » la quantité. */
export function Counter({ value, onChange, min = 1, max = 100000, icon = PICTO.animals, step = 1, unit }: { value: number; onChange: (n: number) => void; min?: number; max?: number; icon?: string; step?: number; unit?: string }) {
  const [text, setText] = useState<string | null>(null); // texte en cours de frappe ; null = on affiche la valeur
  const clamp = (n: number) => Math.min(max, Math.max(min, n));
  const cur = useRef(value); cur.current = value; // dernière valeur connue : deux touchers très rapprochés comptent tous les deux
  const set = (n: number) => { cur.current = n; onChange(n); };
  const type = (raw: string) => {
    const digits = raw.replace(/\D/g, '').slice(0, 7);
    setText(digits); // on laisse le champ vide le temps de taper
    if (digits) set(clamp(Number(digits)));
  };
  const shown = unit ? 0 : Math.min(value, 10);
  return (
    <div className="counter">
      <div className="scount">
        <button type="button" className="sbtn" aria-label="−" onClick={() => { haptic(); setText(null); set(clamp(cur.current - step)); }}>➖</button>
        <input className="cnum" inputMode="numeric" pattern="[0-9]*" aria-label="Nombre" value={text ?? String(value)} onChange={(e) => type(e.target.value)}
          onFocus={(e) => e.target.select()} onBlur={() => setText(null)} />
        <button type="button" className="sbtn" aria-label="+" onClick={() => { haptic(); setText(null); set(clamp(cur.current + step)); }}>➕</button>
      </div>
      <div className="crow" aria-hidden="true">{unit ? <b>{unit}</b> : <>{Array.from({ length: shown }, (_, i) => <span key={i}>{icon}</span>)}{value > 10 && <b>+{value - 10}</b>}</>}</div>
    </div>
  );
}

type SR = { lang: string; start(): void; stop(): void; onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null; onend: (() => void) | null; onerror: (() => void) | null };
const recognition = (): (new () => SR) | undefined => {
  if (typeof window === 'undefined') return undefined;
  const w = window as unknown as { SpeechRecognition?: new () => SR; webkitSpeechRecognition?: new () => SR };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
};

/** Champ de texte avec un gros bouton 🎤 : on dit le nom au lieu de l'écrire. Seulement en français (pas de bonne reconnaissance du dioula ou du baoulé) et si le navigateur sait le faire. */
export function VoiceInput({ value, onChange, label, maxLength = 60 }: { value: string; onChange: (v: string) => void; label: string; maxLength?: number }) {
  const { lang, t } = useLang();
  const [on, setOn] = useState(false);
  const rec = useRef<SR | null>(null);
  useEffect(() => () => rec.current?.stop(), []);
  const SRC = lang === 'fr' ? recognition() : undefined;
  const listen = () => {
    if (!SRC) return;
    if (on) { rec.current?.stop(); return; }
    const r = new SRC(); r.lang = 'fr-FR'; rec.current = r; setOn(true); haptic();
    r.onresult = (e) => { const x = e.results[0]?.[0]?.transcript?.trim(); if (x) onChange((x.charAt(0).toUpperCase() + x.slice(1)).slice(0, maxLength)); };
    r.onend = () => setOn(false); r.onerror = () => setOn(false);
    try { r.start(); } catch { setOn(false); }
  };
  return (
    <div className="vinput">
      <input aria-label={label} value={value} maxLength={maxLength} onChange={(e) => onChange(e.target.value)} autoComplete="off" />
      {SRC && <button type="button" className={`sbtn ${on ? 'on' : ''}`} aria-label={t('simple.speak')} aria-pressed={on} onClick={listen}>{PICTO.mic}</button>}
    </div>
  );
}

/** Dit « c'est fait » dans les langues enregistrées. En français, le message de la barre d'état est déjà lu : on ne le répète pas. */
export function sayDone(lang: Lang, key: string, text: string): void { if (lang !== 'fr') playPhrase(lang, key, text); }
