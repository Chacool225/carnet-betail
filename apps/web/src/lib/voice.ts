// Réglages de confort du mode simple (voix, vitesse, vibration, sons). Module sans dépendance : lu par la synthèse vocale et les retours d'action.
export interface Comfort { simple: boolean; autoVoice: boolean; rate: number; vibrate: boolean; sounds: boolean; lite: boolean }
let c: Comfort = { simple: false, autoVoice: true, rate: 1, vibrate: true, sounds: true, lite: false };
export const comfort = (): Comfort => c;
export function setComfort(prefs: Record<string, unknown>): void {
  c = { simple: !!prefs.simple, autoVoice: prefs.autoVoice !== false, rate: prefs.voiceRate === 'slow' ? 0.75 : 1, vibrate: prefs.vibrate !== false, sounds: prefs.sounds !== false, lite: !!prefs.lite };
}
/** Petite vibration : confirme un geste sans regarder l'écran. */
export function haptic(pattern: number | number[] = 30): void {
  try { if (c.vibrate && typeof navigator !== 'undefined' && 'vibrate' in navigator) navigator.vibrate(pattern); } catch { /* non pris en charge */ }
}
let ac: AudioContext | undefined;
/** Son court : aigu pour « réussi », grave et plus long pour « erreur ». */
export function beep(ok: boolean): void {
  if (!c.sounds) return;
  try {
    ac ??= new AudioContext();
    const o = ac.createOscillator(), g = ac.createGain();
    o.frequency.value = ok ? 880 : 220; g.gain.value = 0.15; o.connect(g); g.connect(ac.destination);
    o.start(); o.stop(ac.currentTime + (ok ? 0.18 : 0.4));
  } catch { /* pas de son disponible */ }
}
// ---------- une seule voix à la fois ----------
let playing: HTMLAudioElement | undefined;
/** Coupe tout ce qui se dit : la voix du téléphone ET l'enregistrement en cours. */
export function stopSpeech(): void {
  try { if (typeof window !== 'undefined' && 'speechSynthesis' in window) window.speechSynthesis.cancel(); } catch { /* rien à couper */ }
  if (playing) { try { playing.pause(); } catch { /* déjà arrêté */ } playing = undefined; }
}
/** Joue un enregistrement (public/audio/<langue>/<clé>.mp3) en coupant d'abord la voix en cours. */
export function playRecording(src: string): void {
  stopSpeech();
  if (typeof Audio === 'undefined') return;
  const a = new Audio(src); a.playbackRate = c.rate; playing = a;
  a.addEventListener('ended', () => { if (playing === a) playing = undefined; });
  a.play().catch(() => { if (playing === a) playing = undefined; /* pas d'enregistrement pour cette phrase */ });
}
/** Lit un texte avec la voix française du téléphone, en coupant d'abord la voix en cours. Ne fait rien hors du français. */
export function speakFrench(text: string): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  stopSpeech();
  const u = new SpeechSynthesisUtterance(text); u.lang = 'fr-FR'; u.rate = c.rate;
  // Sans réseau, les voix « en ligne » du téléphone (par exemple Google) restent muettes : on choisit une voix installée sur l'appareil.
  const fr = (window.speechSynthesis.getVoices?.() ?? []).filter((v) => v.lang.toLowerCase().replace('_', '-').startsWith('fr'));
  if (fr.length && navigator.onLine === false) {
    const local = fr.find((v) => v.localService);
    if (local) u.voice = local;
    else { try { window.dispatchEvent(new Event('carnet:novoice')); } catch { /* pas de fenêtre */ } return; }
  }
  window.speechSynthesis.speak(u);
}
// Les voix du téléphone se chargent un peu après le démarrage : on les demande tôt pour qu'elles soient prêtes hors-ligne.
if (typeof window !== 'undefined' && 'speechSynthesis' in window) { try { window.speechSynthesis.getVoices(); window.speechSynthesis.addEventListener?.('voiceschanged', () => window.speechSynthesis.getVoices()); } catch { /* sans voix */ } }
/** Lit un texte libre avec la voix française du téléphone (messages d'erreur ou de succès). Silencieux dans les autres langues : sans enregistrement, on ne lit pas du français avec un accent de synthèse. */
export function speakText(text: string): void {
  if (typeof document === 'undefined' || document.documentElement.lang !== 'fr') return;
  speakFrench(text);
}
// Un toucher sur n'importe quelle option coupe la voix en cours (la nouvelle voix, si elle existe, démarre ensuite).
if (typeof document !== 'undefined') {
  const SEL = 'button, a, select, summary, label, [role="button"], [role="tab"], [role="option"]';
  const guard = (e: Event) => { const t = e.target; if (t instanceof Element && t.closest(SEL)) stopSpeech(); };
  document.addEventListener('pointerdown', guard, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') guard(e); }, true);
}
