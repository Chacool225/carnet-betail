import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './studio.css';

interface Lang { code: string; label: string }
interface Word { key: string; fr: string; spoken: boolean; group: string }
interface State { role: 'admin' | 'contrib'; you: string; langs: Lang[]; words: Word[]; tr: Record<string, Record<string, string>>; audio: Record<string, string[]>; ffmpeg: boolean }
interface Access { id: string; label: string; lang: string; langLabel: string; createdAt: string; lastUsed: string | null; revokedAt: string | null; count: number }

const store = {
  get: () => { try { return localStorage.getItem('atelier-code') ?? ''; } catch { return ''; } },
  set: (v: string) => { try { if (v) localStorage.setItem('atelier-code', v); else localStorage.removeItem('atelier-code'); } catch { /* navigation privée */ } },
};
let token = store.get();
let onUnauthorized: () => void = () => {};

async function api(method: string, path: string, body?: BodyInit | object, raw = false): Promise<any> {
  const r = await fetch(path, { method, headers: { Authorization: `Bearer ${token}`, ...(body && !raw ? { 'Content-Type': 'application/json' } : {}) }, body: body ? (raw ? (body as BodyInit) : JSON.stringify(body)) : undefined });
  if (r.status === 401) onUnauthorized();
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.message ?? `Erreur ${r.status}`);
  return j;
}
const holders = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join(',');
const speakFr = (text: string) => { try { speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(text.replace(/\{\w+\}/g, '')); u.lang = 'fr-FR'; speechSynthesis.speak(u); } catch { /* pas de voix */ } };
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : 'jamais');
const copy = async (t: string) => { try { await navigator.clipboard.writeText(t); return true; } catch { return false; } };

interface AskOpts { title: string; lines: string[]; yes: string; danger?: boolean; type?: string }
type Ask = (o: AskOpts) => Promise<boolean>;

/** Fenêtre de confirmation : rien d'important ne se modifie ou ne se supprime sans elle. `type` : il faut retaper ce mot pour valider. */
function useConfirm(): [Ask, React.ReactNode] {
  const [cur, setCur] = useState<(AskOpts & { done: (b: boolean) => void }) | null>(null);
  const [typed, setTyped] = useState('');
  const ask: Ask = (o) => new Promise((done) => { setTyped(''); setCur({ ...o, done }); });
  const close = (b: boolean) => { cur?.done(b); setCur(null); };
  const node = cur && (
    <div className="overlay" role="dialog" aria-modal="true" aria-label={cur.title} onKeyDown={(e) => e.key === 'Escape' && close(false)}>
      <div className="dialog">
        <h3>{cur.title}</h3>
        {cur.lines.map((l, i) => <p key={i}>{l}</p>)}
        {cur.type && <label>Pour confirmer, tapez « {cur.type} » :<input autoFocus value={typed} onChange={(e) => setTyped(e.target.value)} /></label>}
        <div className="row">
          <button autoFocus={!cur.type} onClick={() => close(false)}>Annuler</button>
          <button className={cur.danger ? 'danger solid' : 'pri'} disabled={!!cur.type && typed.trim().toLowerCase() !== cur.type.toLowerCase()} onClick={() => close(true)}>{cur.yes}</button>
        </div>
      </div>
    </div>
  );
  return [ask, node];
}

/** Lecteur audio : le fichier est demandé avec le code d'accès, puis lu depuis la mémoire du navigateur. */
function Player({ path, bust }: { path: string; bust: number }) {
  const [url, setUrl] = useState(''); const [err, setErr] = useState('');
  useEffect(() => {
    let dead = false, made = '';
    setUrl(''); setErr('');
    fetch(path, { headers: { Authorization: `Bearer ${token}` } })
      .then(async (r) => { if (!r.ok) throw new Error('Audio introuvable'); return r.blob(); })
      .then((b) => { if (!dead) { made = URL.createObjectURL(b); setUrl(made); } })
      .catch((e: Error) => { if (!dead) setErr(e.message); });
    return () => { dead = true; if (made) URL.revokeObjectURL(made); };
  }, [path, bust]);
  if (err) return <span className="err">{err}</span>;
  return url ? <audio controls src={url} /> : <span className="mute">Chargement de l'audio…</span>;
}

function Recorder({ onBlob }: { onBlob: (b: Blob) => void }) {
  const [rec, setRec] = useState<MediaRecorder | null>(null); const [err, setErr] = useState(''); const [secs, setSecs] = useState(0);
  useEffect(() => { if (!rec) return; const t = setInterval(() => setSecs((s) => s + 1), 1000); return () => clearInterval(t); }, [rec]);
  const start = async () => {
    setErr(''); setSecs(0);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream); const chunks: Blob[] = [];
      mr.ondataavailable = (e) => chunks.push(e.data);
      mr.onstop = () => { stream.getTracks().forEach((t) => t.stop()); onBlob(new Blob(chunks, { type: mr.mimeType })); setRec(null); };
      mr.start(); setRec(mr);
    } catch { setErr('Micro inaccessible : autorisez-le dans le navigateur (le site doit être en https).'); }
  };
  return (
    <div className="recorder">
      {rec ? <button className="rec on" onClick={() => rec.stop()}>⏹ Arrêter ({secs} s)</button> : <button className="rec" onClick={start}>🎤 Enregistrer</button>}
      {err && <span className="err">{err}</span>}
    </div>
  );
}

function Detail({ s, word, code, onChange, onNext, ask }: { s: State; word: Word; code: string; onChange: () => void; onNext: () => void; ask: Ask }) {
  const saved = s.tr[code]?.[word.key] ?? '';
  const [text, setText] = useState(saved); const [msg, setMsg] = useState(''); const [pending, setPending] = useState<Blob | null>(null); const [url, setUrl] = useState(''); const [bust, setBust] = useState(0);
  const hasAudio = s.audio[code]?.includes(word.key);
  const lang = s.langs.find((l) => l.code === code)!;
  useEffect(() => { setText(saved); setMsg(''); setPending(null); }, [word.key, code]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!pending) { setUrl(''); return; } const u = URL.createObjectURL(pending); setUrl(u); return () => URL.revokeObjectURL(u); }, [pending]);
  const saveText = async (): Promise<boolean> => {
    const old = saved.trim(), now = text.trim();
    if (old && old !== now && !(await ask({ title: now ? 'Remplacer cette traduction ?' : 'Effacer cette traduction ?', danger: !now, yes: now ? 'Oui, remplacer' : 'Oui, effacer', lines: [`Avant : ${old}`, now ? `Après : ${now}` : 'Après : (vide)'] }))) return false;
    try { await api('PUT', '/api/tr', { code, key: word.key, text }); setMsg('Texte enregistré ✔'); onChange(); return true; } catch (e) { setMsg((e as Error).message); return false; }
  };
  const saveAudio = async () => {
    if (!pending) return;
    if (hasAudio && !(await ask({ title: "Remplacer l'enregistrement ?", yes: 'Oui, remplacer', lines: ["L'enregistrement actuel de cette phrase sera remplacé par le nouveau (l'ancien est gardé de côté)."] }))) return;
    try { await api('PUT', `/api/audio/${code}/${encodeURIComponent(word.key)}`, pending, true); setPending(null); setBust(Date.now()); setMsg('Voix enregistrée ✔'); onChange(); } catch (e) { setMsg((e as Error).message); }
  };
  const delAudio = async () => {
    if (!(await ask({ title: 'Supprimer cet enregistrement ?', danger: true, yes: 'Oui, supprimer', lines: [`« ${word.fr} » n'aura plus de voix en ${lang.label.toLowerCase()}.`] }))) return;
    try { await api('DELETE', `/api/audio/${code}/${encodeURIComponent(word.key)}`); setMsg('Voix supprimée'); onChange(); } catch (e) { setMsg((e as Error).message); }
  };
  const warn = text.trim() && holders(text) !== holders(word.fr);
  // Le même français apparaît ailleurs (ex. la voix « Mes animaux » et la carte « Mes animaux » à l'écran) : on propose de reprendre la traduction.
  const sameFr = word.fr.trim().toLowerCase();
  const twins = s.words.filter((w) => w.key !== word.key && w.fr.trim().toLowerCase() === sameFr && (s.tr[code]?.[w.key] ?? '').trim() !== saved.trim());
  const copyToTwins = async () => {
    if (!saved.trim() || !twins.length) return;
    const over = twins.filter((w) => (s.tr[code]?.[w.key] ?? '').trim());
    if (!(await ask({ title: 'Reprendre cette traduction ailleurs ?', yes: 'Oui, appliquer', lines: [`« ${saved} » sera écrit pour : ${twins.map((w) => w.key).join(', ')}.`, ...(over.length ? [`Attention : ${over.length} de ces textes ont déjà une traduction, elle sera remplacée (${over.map((w) => w.key).join(', ')}).`] : [])] }))) return;
    try { for (const w of twins) await api('PUT', '/api/tr', { code, key: w.key, text: saved }); setMsg(`Traduction reprise pour ${twins.length} texte(s) ✔`); onChange(); } catch (e) { setMsg((e as Error).message); }
  };
  return (
    <section className="detail">
      <div className="frbig"><small className="mono">{word.key}</small><p>{word.fr}</p><button className="listen" onClick={() => speakFr(word.fr)}>🔊 Écouter en français</button></div>
      <h3>En {lang.label.toLowerCase()}</h3>
      <textarea value={text} onChange={(e) => { setText(e.target.value); setMsg(''); }} rows={3} placeholder={`Traduction en ${lang.label.toLowerCase()}…`} />
      {warn && <p className="err">⚠ Gardez les mots entre accolades comme dans le français : {holders(word.fr) || '(aucun)'}</p>}
      <p className="mute hint">{word.spoken ? "Ce texte est lu par la voix ; il n'est pas affiché à l'écran." : "Ce texte est affiché à l'écran de l'application."}</p>
      {saved.trim() && twins.length > 0 && (
        <p className="twins" data-testid="twins">Le même français apparaît aussi ici : <span className="mono">{twins.map((w) => w.key).join(', ')}</span>. <button onClick={() => void copyToTwins()}>Reprendre cette traduction pour {twins.length === 1 ? 'ce texte' : `ces ${twins.length} textes`}</button></p>
      )}
      <div className="row"><button className="pri" onClick={() => void saveText()} disabled={text.trim() === saved}>Enregistrer le texte</button><button onClick={() => { void saveText().then((ok) => ok && onNext()); }} disabled={text.trim() === saved}>Enregistrer et suivant →</button></div>
      <h3>Voix</h3>
      {word.spoken ? null : <p className="mute">Cette phrase est surtout écrite à l'écran ; la voix est facultative.</p>}
      {hasAudio && !pending && (<div className="row"><Player path={`/audio/${code}/${encodeURIComponent(word.key)}.mp3`} bust={bust} /><button className="danger" onClick={delAudio}>Supprimer</button></div>)}
      {!hasAudio && !pending && <p className="mute">Pas encore de voix en {lang.label.toLowerCase()}.</p>}
      {pending && (<div className="row"><audio controls src={url} /><button className="pri" onClick={saveAudio}>Valider cet enregistrement</button><button onClick={() => setPending(null)}>Refaire</button></div>)}
      {!pending && (
        <div className="row">
          <Recorder onBlob={setPending} />
          <label className="filebtn">📁 Choisir un fichier<input type="file" accept="audio/*" onChange={(e) => { const f = e.target.files?.[0]; if (f) setPending(f); e.target.value = ''; }} /></label>
        </div>
      )}
      {msg && <p className="ok" role="status">{msg}</p>}
    </section>
  );
}

function ManageLang({ s, lang, ask, onState, onDeleted }: { s: State; lang: Lang; ask: Ask; onState: (n: State, newCode?: string) => void; onDeleted: () => void }) {
  const [edit, setEdit] = useState(false); const [name, setName] = useState(lang.label); const [code, setCode] = useState(lang.code); const [err, setErr] = useState(''); const [info, setInfo] = useState('');
  useEffect(() => { setEdit(false); setName(lang.label); setCode(lang.code); setErr(''); }, [lang.code, lang.label]);
  const nText = Object.keys(s.tr[lang.code] ?? {}).length, nAudio = s.audio[lang.code]?.length ?? 0;
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setErr('');
    const lines = [name.trim() !== lang.label ? `Nom : « ${lang.label} » → « ${name.trim()} »` : '', code !== lang.code ? `Abréviation : ${lang.code} → ${code}` : ''].filter(Boolean);
    if (!lines.length) { setEdit(false); return; }
    if (code !== lang.code) lines.push(`Les textes (${nText}) et les voix (${nAudio}) suivent le changement, et les codes d'accès de cette langue continuent de marcher.`);
    if (!(await ask({ title: 'Modifier cette langue ?', lines, yes: 'Oui, modifier' }))) return;
    try { onState(await api('PUT', `/api/langs/${lang.code}`, { name, code }), code); setInfo(`${code}|Langue modifiée ✔`); setEdit(false); } catch (x) { setErr((x as Error).message); }
  };
  const del = async () => {
    setErr('');
    const ok = await ask({ title: `Supprimer « ${lang.label} » ?`, danger: true, yes: 'Supprimer', type: lang.label, lines: [
      `Cette langue sera retirée de l'atelier, avec ses ${nText} traduction(s) et ses ${nAudio} voix. Tous ses codes d'accès seront révoqués.`,
      "Tout est d'abord déplacé dans le dossier _corbeille du serveur (récupérable à la main, pas depuis l'atelier). Pensez à exporter avant." ] });
    if (!ok) return;
    try { const r = await api('DELETE', `/api/langs/${lang.code}`, { confirm: lang.label }); onState(r); onDeleted(); } catch (x) { setErr((x as Error).message); }
  };
  return (
    <div className="manage">
      <h3>{lang.label} <span className="mono mute">{lang.code}</span></h3>
      {edit ? (
        <form onSubmit={save} className="newlang">
          <label>Nom<input value={name} onChange={(e) => setName(e.target.value)} /></label>
          <label>Abréviation<input className="mono" maxLength={3} value={code} onChange={(e) => setCode(e.target.value.toLowerCase().replace(/[^a-z]/g, ''))} /></label>
          <div className="row"><button className="pri" disabled={!name.trim() || code.length < 2}>Enregistrer…</button><button type="button" onClick={() => { setEdit(false); setName(lang.label); setCode(lang.code); }}>Annuler</button></div>
        </form>
      ) : <div className="row"><button onClick={() => setEdit(true)}>✏ Modifier</button><button className="danger" onClick={() => void del()}>🗑 Supprimer</button></div>}
      {err && <p className="err">{err}</p>}{info.startsWith(`${lang.code}|`) && <p className="ok" role="status">{info.split('|')[1]}</p>}
    </div>
  );
}

function NewLang({ taken, onDone }: { taken: State; onDone: (s: State, code: string) => void }) {
  const [name, setName] = useState(''); const [code, setCode] = useState(''); const [alts, setAlts] = useState<string[]>([]); const [src, setSrc] = useState(''); const [err, setErr] = useState(''); const touched = useRef(false);
  useEffect(() => {
    if (!name.trim()) { setCode(''); setAlts([]); return; }
    const id = setTimeout(async () => { try { const r = await api('GET', `/api/suggest?name=${encodeURIComponent(name)}`); setAlts(r.alternatives); setSrc(r.source); if (!touched.current) setCode(r.code); } catch { /* ignoré */ } }, 200);
    return () => clearTimeout(id);
  }, [name, taken.langs.length]);
  const create = async (e: React.FormEvent) => {
    e.preventDefault(); setErr('');
    try { const s = await api('POST', '/api/langs', { name, code }); setName(''); setCode(''); touched.current = false; onDone(s, code.toLowerCase()); } catch (x) { setErr((x as Error).message); }
  };
  return (
    <form className="newlang" onSubmit={create}>
      <h3>Nouvelle langue</h3>
      <label>Nom<input value={name} onChange={(e) => setName(e.target.value)} placeholder="Sénoufo" /></label>
      <label>Abréviation <span className="mute">{code && (src === 'table' ? '(langue connue)' : '(tirée du nom : à vérifier)')}</span>
        <input value={code} maxLength={3} onChange={(e) => { touched.current = true; setCode(e.target.value.toLowerCase().replace(/[^a-z]/g, '')); }} className="mono" placeholder="sef" /></label>
      {alts.length > 0 && <div className="alts">Autres : {alts.map((a) => <button type="button" key={a} onClick={() => { touched.current = true; setCode(a); }}>{a}</button>)}</div>}
      {err && <p className="err">{err}</p>}
      <button className="pri" disabled={!name.trim() || code.length < 2}>Créer la langue</button>
    </form>
  );
}

/** Liste des phrases + fiche de la phrase choisie, pour UNE langue. Sur téléphone : liste puis fiche, avec un bouton retour. */
function Translate({ s, code, load, ask }: { s: State; code: string; load: () => Promise<void>; ask: Ask }) {
  const [sel, setSel] = useState(''); const [q, setQ] = useState(''); const [scope, setScope] = useState<'voix' | 'tout'>('tout'); const [show, setShow] = useState<'tous' | 'afaire' | 'faits' | 'sansaudio'>('tous');
  useEffect(() => { setSel(''); }, [code]);
  const list = useMemo(() => {
    const ql = q.trim().toLowerCase();
    return s.words.filter((w) => {
      if (scope === 'voix' && !w.spoken) return false;
      if (ql && !w.fr.toLowerCase().includes(ql) && !w.key.toLowerCase().includes(ql) && !(s.tr[code]?.[w.key] ?? '').toLowerCase().includes(ql)) return false;
      const done = !!s.tr[code]?.[w.key], au = s.audio[code]?.includes(w.key);
      return show === 'tous' || (show === 'afaire' && !done) || (show === 'faits' && done) || (show === 'sansaudio' && !au);
    });
  }, [s, q, scope, show, code]);
  const word = s.words.find((w) => w.key === sel);
  const nextWord = () => { const i = list.findIndex((w) => w.key === sel); const n = list[i + 1]; if (n) setSel(n.key); };
  return (
    <>
      <div className="filters">
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Chercher une phrase…" />
        <select value={scope} onChange={(e) => setScope(e.target.value as 'voix' | 'tout')} aria-label="Quelles phrases">
          <option value="voix">Ce qui se dit à voix haute</option><option value="tout">Tous les textes de l'app</option></select>
        <select value={show} onChange={(e) => setShow(e.target.value as typeof show)} aria-label="Filtre">
          <option value="tous">Toutes</option><option value="afaire">À traduire</option><option value="faits">Déjà traduites</option><option value="sansaudio">Sans voix</option></select>
        <span className="mute">{list.length} phrase(s)</span>
      </div>
      <div className={`cols${word ? ' has-sel' : ''}`}>
        <ul className="words">
          {list.map((w) => (
            <li key={w.key}><button className={w.key === sel ? 'on' : ''} onClick={() => setSel(w.key)}>
              <span className="fr">{w.fr}<small className="mono key">{w.key}</small></span>
              <span className="flags"><i title="Texte" className={s.tr[code]?.[w.key] ? 'y' : ''}>Aa</i><i title="Voix" className={s.audio[code]?.includes(w.key) ? 'y' : ''}>🎤</i></span>
            </button></li>))}
        </ul>
        {word ? <div><button className="back" onClick={() => setSel('')}>← Retour à la liste</button><Detail s={s} word={word} code={code} onChange={load} onNext={nextWord} ask={ask} /></div> : <p className="pad mute">Choisissez une phrase dans la liste.</p>}
      </div>
    </>
  );
}

const stats = (s: State, c: string) => { const sp = s.words.filter((w) => w.spoken); return { t: s.words.filter((w) => s.tr[c]?.[w.key]).length, a: sp.filter((w) => s.audio[c]?.includes(w.key)).length, ta: sp.length }; };

function Progress({ s, code }: { s: State; code: string }) {
  const st = stats(s, code);
  return <div className="progress"><span>{st.t}/{s.words.length} textes</span><span className="bar"><i style={{ width: `${(st.t * 100) / Math.max(1, s.words.length)}%` }} /></span><span>{st.a}/{st.ta} voix</span></div>;
}

function AccessPanel({ s, ask, defaultLang }: { s: State; ask: Ask; defaultLang: string }) {
  const [list, setList] = useState<Access[]>([]); const [label, setLabel] = useState(''); const [lang, setLang] = useState(defaultLang || s.langs[0]?.code || ''); const [err, setErr] = useState('');
  const [made, setMade] = useState<{ code: string; label: string; lang: string } | null>(null); const [copied, setCopied] = useState('');
  const load = useCallback(async () => { try { setList(await api('GET', '/api/access')); } catch (e) { setErr((e as Error).message); } }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (!lang && s.langs[0]) setLang(s.langs[0].code); }, [s.langs, lang]);
  const create = async (e: React.FormEvent) => {
    e.preventDefault(); setErr('');
    try { const r = await api('POST', '/api/access', { lang, label }); setMade(r); setLabel(''); setCopied(''); void load(); } catch (x) { setErr((x as Error).message); }
  };
  const revoke = async (a: Access) => {
    if (!(await ask({ title: "Révoquer cet accès ?", danger: true, yes: 'Révoquer', lines: [`${a.label} ne pourra plus se connecter (${a.langLabel}). Son travail déjà enregistré est conservé.`] }))) return;
    try { await api('DELETE', `/api/access/${a.id}`); void load(); } catch (x) { setErr((x as Error).message); }
  };
  const langLabel = (c: string) => s.langs.find((l) => l.code === c)?.label ?? c;
  const message = made ? `Bonjour ${made.label},\n\nVoici votre accès à l'Atelier des langues de Carnet Bétail pour traduire et enregistrer en ${langLabel(made.lang).toLowerCase()} :\n\nLien : ${location.origin}\nCode d'accès : ${made.code}\n\nVous voyez les phrases en français : écrivez la traduction, puis enregistrez votre voix (micro du téléphone ou de l'ordinateur). Tout est sauvegardé au fur et à mesure.\n\nMerci beaucoup !` : '';
  return (
    <div className="panel">
      <h2>Accès par langue</h2>
      <p className="mute">Chaque personne reçoit son propre code. Elle ne voit que la langue qui lui est attribuée.</p>
      <form className="newlang" onSubmit={create}>
        <label>Nom de la personne<input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Awa, traductrice dioula" maxLength={60} /></label>
        <label>Langue<select value={lang} onChange={(e) => setLang(e.target.value)}>{s.langs.map((l) => <option key={l.code} value={l.code}>{l.label} ({l.code})</option>)}</select></label>
        <button className="pri" disabled={!label.trim() || !lang}>Créer l'accès</button>
      </form>
      {err && <p className="err">{err}</p>}
      {made && (
        <div className="overlay" role="dialog" aria-modal="true" aria-label="Code d'accès créé">
          <div className="dialog">
            <h3>Accès créé pour {made.label}</h3>
            <p><b>Ce code ne sera plus affiché.</b> Copiez-le maintenant et envoyez-le à la personne.</p>
            <div className="codebox" data-testid="code">{made.code}</div>
            <div className="row">
              <button className="pri" onClick={async () => setCopied((await copy(message)) ? 'message' : 'erreur')}>Copier le message à envoyer</button>
              <button onClick={async () => setCopied((await copy(made.code)) ? 'code' : 'erreur')}>Copier le code seul</button>
            </div>
            {copied && copied !== 'erreur' && <p className="ok" role="status">Copié ✔ ({copied === 'message' ? 'message complet' : 'code'})</p>}
            {copied === 'erreur' && <p className="err">Copie impossible : sélectionnez le code et copiez-le à la main.</p>}
            <div className="row"><button onClick={() => setMade(null)}>J'ai noté le code, fermer</button></div>
          </div>
        </div>
      )}
      <table className="acc">
        <thead><tr><th>Personne</th><th>Langue</th><th>Dernière visite</th><th>Actions faites</th><th /></tr></thead>
        <tbody>
          {list.length === 0 && <tr><td colSpan={5} className="mute">Aucun accès pour l'instant.</td></tr>}
          {list.map((a) => (
            <tr key={a.id}><td>{a.label}</td><td>{a.langLabel}</td><td>{when(a.lastUsed)}</td><td>{a.count}</td>
              <td>{a.revokedAt ? <span className="pill rev">révoqué</span> : <button className="danger" onClick={() => void revoke(a)}>Révoquer</button>}</td></tr>))}
        </tbody>
      </table>
    </div>
  );
}

function ExportPanel({ s, ask }: { s: State; ask: Ask }) {
  const [msg, setMsg] = useState(''); const [err, setErr] = useState(''); const [diff, setDiff] = useState<any>(null); const [data, setData] = useState<unknown>(null);
  const download = async () => {
    setErr(''); setMsg('');
    try {
      const r = await fetch('/api/export', { headers: { Authorization: `Bearer ${token}` } });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).message ?? 'Export impossible');
      const name = /filename="([^"]+)"/.exec(r.headers.get('content-disposition') ?? '')?.[1] ?? 'atelier-export.zip';
      const url = URL.createObjectURL(await r.blob()); const a = document.createElement('a'); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 5000);
      setMsg(`${name} téléchargé ✔`);
    } catch (e) { setErr((e as Error).message); }
  };
  const pick = async (f: File) => {
    setErr(''); setDiff(null);
    try { const d = JSON.parse(await f.text()); setData(d); setDiff(await api('POST', '/api/fr', { data: d, apply: false })); } catch (e) { setErr(e instanceof SyntaxError ? "Ce fichier n'est pas un JSON valide." : (e as Error).message); }
  };
  const apply = async () => {
    if (!(await ask({ title: 'Mettre à jour le français ?', yes: 'Oui, mettre à jour', lines: [`${diff.added} phrase(s) ajoutée(s), ${diff.changed} modifiée(s), ${diff.removed} retirée(s).`, "Les traductions déjà écrites sont conservées ; les nouvelles phrases apparaîtront « à traduire »."] }))) return;
    try { await api('POST', '/api/fr', { data, apply: true }); setDiff(null); setMsg('Français mis à jour ✔ (rechargez la page pour voir les nouvelles phrases)'); } catch (e) { setErr((e as Error).message); }
  };
  return (
    <div className="panel">
      <h2>Récupérer le travail</h2>
      <p>Le zip contient, pour chaque langue, les traductions (<span className="mono">i18n/</span>) et les voix en mp3 (<span className="mono">audio/</span>). Il s'importe dans votre projet avec une commande (voir le guide).</p>
      <table className="acc"><thead><tr><th>Langue</th><th>Textes</th><th>Voix</th></tr></thead><tbody>
        {s.langs.map((l) => { const st = stats(s, l.code); return <tr key={l.code}><td>{l.label}</td><td>{st.t}/{s.words.length}</td><td>{st.a}/{st.ta}</td></tr>; })}
      </tbody></table>
      <div className="row"><button className="pri" onClick={() => void download()}>⬇ Télécharger l'export (zip)</button></div>
      {msg && <p className="ok" role="status">{msg}</p>}{err && <p className="err">{err}</p>}
      <h2>Mettre à jour le français</h2>
      <p className="mute">Quand l'application reçoit de nouvelles phrases, choisissez ici le fichier <span className="mono">apps/web/src/i18n/fr.json</span> de votre projet.</p>
      <label className="filebtn">📁 Choisir fr.json<input type="file" accept=".json,application/json" onChange={(e) => { const f = e.target.files?.[0]; if (f) void pick(f); e.target.value = ''; }} /></label>
      {diff && <div><p>{diff.total} phrases : <b>{diff.added}</b> ajoutée(s), <b>{diff.changed}</b> modifiée(s), <b>{diff.removed}</b> retirée(s).</p><div className="row"><button className="pri" onClick={() => void apply()} disabled={!diff.added && !diff.changed && !diff.removed}>Appliquer</button><button onClick={() => setDiff(null)}>Annuler</button></div></div>}
    </div>
  );
}

function Login({ onDone, error }: { onDone: (c: string) => void; error: string }) {
  const [c, setC] = useState(''); const [busy, setBusy] = useState(false); const [err, setErr] = useState(error);
  useEffect(() => setErr(error), [error]);
  const go = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(''); token = c.trim();
    try { await api('GET', '/api/me'); store.set(token); onDone(token); } catch (x) { token = ''; setErr((x as Error).message); } finally { setBusy(false); }
  };
  return (
    <form className="login" onSubmit={go}>
      <h1>Atelier des langues</h1>
      <p className="mute">Carnet Bétail. Entrez le code d'accès que vous avez reçu.</p>
      <input autoFocus autoComplete="off" autoCapitalize="characters" spellCheck={false} value={c} onChange={(e) => setC(e.target.value)} placeholder="DYU-XXXX-XXXX-XXXX" aria-label="Code d'accès" />
      {err && <p className="err" role="alert">{err}</p>}
      <button className="pri" disabled={!c.trim() || busy}>Entrer</button>
    </form>
  );
}

function Workspace({ onLogout }: { onLogout: () => void }) {
  const [s, setS] = useState<State | null>(null); const [err, setErr] = useState(''); const [ask, dialog] = useConfirm();
  const [code, setCode] = useState(''); const [tab, setTab] = useState<'traduire' | 'acces' | 'export'>('traduire');
  const load = useCallback(async () => { try { const n: State = await api('GET', '/api/state'); setS(n); setCode((c) => (n.langs.some((l) => l.code === c) ? c : n.langs[0]?.code ?? '')); } catch (e) { setErr((e as Error).message); } }, []);
  useEffect(() => { void load(); }, [load]);
  if (err) return <p className="err pad">{err} <button onClick={onLogout}>Se déconnecter</button></p>;
  if (!s) return <p className="pad">Chargement…</p>;
  const admin = s.role === 'admin';
  const cur = s.langs.find((l) => l.code === code);
  const top = (
    <header className="top">
      <h1>{admin ? 'Atelier des langues — administration' : `Atelier des langues — ${s.langs[0]?.label ?? ''}`}</h1>
      {admin && <nav className="tabs">{(['traduire', 'acces', 'export'] as const).map((t) => <button key={t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>{t === 'traduire' ? 'Traduire' : t === 'acces' ? 'Accès' : 'Export'}</button>)}</nav>}
      {!admin && cur && <Progress s={s} code={cur.code} />}
      <span><span className="mute">{s.you} </span><button onClick={onLogout}>Se déconnecter</button></span>
    </header>
  );
  if (!admin) {
    return (
      <div className="solo">{dialog}{top}
        <main>
          {!s.ffmpeg && <p className="err">Le serveur ne peut pas convertir l'audio pour l'instant : prévenez l'administrateur.</p>}
          {cur ? <Translate s={s} code={cur.code} load={load} ask={ask} /> : <p className="pad">Aucune langue ne vous est attribuée.</p>}
        </main>
      </div>
    );
  }
  return (
    <div>{dialog}{top}
      {tab === 'acces' && <AccessPanel s={s} ask={ask} defaultLang={code} />}
      {tab === 'export' && <ExportPanel s={s} ask={ask} />}
      {tab === 'traduire' && (
        <div className="studio">
          <aside>
            {!s.ffmpeg && <p className="err">ffmpeg introuvable sur le serveur : les voix ne pourront pas être converties en mp3.</p>}
            <ul className="langs">
              {s.langs.map((l) => { const st = stats(s, l.code); return (
                <li key={l.code}><button className={l.code === code ? 'on' : ''} onClick={() => setCode(l.code)}>
                  <b>{l.label}</b> <span className="mono mute">{l.code}</span>
                  <span className="bar"><i style={{ width: `${(st.t * 100) / Math.max(1, s.words.length)}%` }} /></span>
                  <small>{st.t}/{s.words.length} textes · {st.a}/{st.ta} voix</small></button></li>); })}
            </ul>
            {cur && <ManageLang s={s} lang={cur} ask={ask} onState={(n, nc) => { setS(n); setCode((c) => nc ?? (n.langs.some((l) => l.code === c) ? c : n.langs[0]?.code ?? '')); }} onDeleted={() => setCode('')} />}
            <NewLang taken={s} onDone={(n, c) => { setS(n); setCode(c); }} />
          </aside>
          <main>{!cur ? <p className="pad">Créez une première langue à gauche.</p> : <Translate s={s} code={cur.code} load={load} ask={ask} />}</main>
        </div>
      )}
    </div>
  );
}

function App() {
  const [ok, setOk] = useState(false); const [checked, setChecked] = useState(!token); const [error, setError] = useState('');
  useEffect(() => { onUnauthorized = () => { token = ''; store.set(''); setOk(false); setError('Votre accès a été révoqué ou le code est incorrect.'); }; }, []);
  useEffect(() => { if (!token) return; api('GET', '/api/me').then(() => { setOk(true); setChecked(true); }).catch(() => { token = ''; store.set(''); setChecked(true); }); }, []);
  if (!checked) return <p className="pad">Chargement…</p>;
  if (!ok) return <Login error={error} onDone={() => { setError(''); setOk(true); }} />;
  return <Workspace onLogout={() => { token = ''; store.set(''); setOk(false); setError(''); }} />;
}
createRoot(document.getElementById('root')!).render(<App />);
