import { useEffect, useState } from 'react';
import { api } from '../api/client';
// Numéro de boucle : 15 chiffres (ISO 11784/11785). Les anciennes boucles hexadécimales restent acceptées (10 à 24 caractères dont une lettre A à F).
export const normalizeRfid = (raw: string): string => raw.replace(/[\s.-]/g, '').toUpperCase();
export const isRfid = (v: string): boolean => /^(?:\d{15}|(?=[0-9A-F]*[A-F])[0-9A-F]{10,24})$/.test(v);
/** Message clair pour la saisie, ou null si le numéro est bon ou vide (la boucle est facultative). */
export function rfidError(raw: string): string | null {
  const v = normalizeRfid(raw);
  if (!v || isRfid(v)) return null;
  if (/^\d+$/.test(v)) return `Une boucle a 15 chiffres : il y en a ${v.length}.`;
  return 'Numéro de boucle non reconnu : 15 chiffres attendus.';
}

export type RfidState = 'idle' | 'checking' | 'free' | 'taken' | 'unknown';
/** Vérifie auprès du serveur, pendant la saisie, qu'un numéro de boucle valide n'est pas déjà utilisé. Hors-ligne : « unknown », le serveur tranchera à l'envoi. */
export function useRfidFree(raw: string): RfidState {
  const v = normalizeRfid(raw);
  const [st, setSt] = useState<{ v: string; s: RfidState }>({ v: '', s: 'idle' });
  useEffect(() => {
    if (!v || !isRfid(v)) return;
    let live = true;
    const id = setTimeout(() => {
      api.get<{ available: boolean }>(`/animals/rfid-check?rfid=${encodeURIComponent(v)}`)
        .then((r) => { if (live) setSt({ v, s: r.available ? 'free' : 'taken' }); })
        .catch(() => { if (live) setSt({ v, s: 'unknown' }); });
    }, 400);
    return () => { live = false; clearTimeout(id); };
  }, [v]);
  if (!v || !isRfid(v)) return 'idle';
  return st.v === v ? st.s : 'checking';
}
export const RFID_MSG: Record<RfidState, string> = { idle: '', checking: 'Vérification…', free: '✔ Numéro libre', taken: '✖ Cette boucle est déjà enregistrée sur une autre fiche.', unknown: '' };
