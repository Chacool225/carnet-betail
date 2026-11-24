import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './studio.css';

interface Lang { code: string; label: string }
interface Word { key: string; fr: string; spoken: boolean; group: string }
interface State { langs: Lang[]; words: Word[]; tr: Record<string, Record<string, string>>; audio: Record<string, string[]>; ffmpeg: boolean }

const call = async (method: string, path: string, body?: BodyInit | object, raw = false) => {
  const r = await fetch(path, { method, headers: { 'X-Studio': '1', ...(body && !raw ? { 'Content-Type': 'application/json' } : {}) }, body: body ? (raw ? (body as BodyInit) : JSON.stringify(body)) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.message ?? `Erreur ${r.status}`);
  return j;
};
const holders = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join(',');
const speakFr = (text: string) => { try { speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(text.replace(/\{\w+\}/g, '')); u.lang = 'fr-FR'; speechSynthesis.speak(u); } catch { /* pas de voix */ } };

function NewLang({ taken, onDone }: { taken: State; onDone: (s: State, code: string) => void }) {
  const [name, setName] = useState(''); const [code, setCode] = useState(''); const [alts, setAlts] = useState<string[]>([]); const [src, setSrc] = useState(''); const [err, setErr] = useState(''); const touched = useRef(false);
  useEffect(() => {
    if (!name.trim()) { setCode(''); setAlts([]); return; }
    const id = setTimeout(async () => { const r = await call('GET', `/api/suggest?name=${encodeURIComponent(name)}`); setAlts(r.alternatives); setSrc(r.source); if (!touched.current) setCode(r.code); }, 200);
    return () => clearTimeout(id);
  }, [name, taken.langs.length]);
  const create = async (e: React.FormEvent) => {
    e.preventDefault(); setErr('');
    try { const s = await call('POST', '/api/langs', { name, code }); setName(''); setCode(''); touched.current = false; onDone(s, code.toLowerCase()); } catch (x) { setErr((x as Error).message); }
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
    } catch { setErr("Micro inaccessible : autorisez-le dans le navigateur."); }
  };
  return (
    <div className="recorder">
      {rec ? <button className="rec on" onClick={() => rec.stop()}>⏹ Arrêter ({secs} s)</button> : <button className="rec" onClick={start}>🎤 Enregistrer</button>}
      {err && <span className="err">{err}</span>}
    </div>
  );
}

function Detail({ s, word, code, onChange, onNext }: { s: State; word: Word; code: string; onChange: () => void; onNext: () => void }) {
  const saved = s.tr[code]?.[word.key] ?? '';
  const [text, setText] = useState(saved); const [msg, setMsg] = useState(''); const [pending, setPending] = useState<Blob | null>(null); const [url, setUrl] = useState(''); const [bust, setBust] = useState(0);
  const hasAudio = s.audio[code]?.includes(word.key);
  useEffect(() => { setText(saved); setMsg(''); setPending(null); }, [word.key, code]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!pending) { setUrl(''); return; } const u = URL.createObjectURL(pending); setUrl(u); return () => URL.revokeObjectURL(u); }, [pending]);
  const saveText = async () => { try { await call('PUT', '/api/tr', { code, key: word.key, text }); setMsg('Texte enregistré ✔'); onChange(); } catch (e) { setMsg((e as Error).message); } };
  const saveAudio = async () => { if (!pending) return; try { await call('PUT', `/api/audio/${code}/${encodeURIComponent(word.key)}`, pending, true); setPending(null); setBust(Date.now()); setMsg('Audio enregistré ✔ (mp3)'); onChange(); } catch (e) { setMsg((e as Error).message); } };
  const delAudio = async () => { if (!confirm('Supprimer cet enregistrement ?')) return; await call('DELETE', `/api/audio/${code}/${encodeURIComponent(word.key)}`); setMsg('Audio supprimé'); onChange(); };
  const lang = s.langs.find((l) => l.code === code)!;
  const warn = text.trim() && holders(text) !== holders(word.fr);
  const frAudio = (
    <button className="listen" onClick={() => speakFr(word.fr)}>🔊 Écouter en français</button>
  );
  return (
    <section className="detail">
      <div className="frbig"><small className="mono">{word.key}</small><p>{word.fr}</p>{frAudio}</div>
      <h3>En {lang.label.toLowerCase()}</h3>
      <textarea value={text} onChange={(e) => { setText(e.target.value); setMsg(''); }} rows={3} placeholder={`Traduction en ${lang.label.toLowerCase()}…`} />
      {warn && <p className="err">⚠ Gardez les mots entre accolades comme dans le français : {holders(word.fr) || '(aucun)'}</p>}
      <div className="row"><button className="pri" onClick={saveText} disabled={text.trim() === saved}>Enregistrer le texte</button><button onClick={() => { void saveText().then(onNext); }} disabled={text.trim() === saved}>Enregistrer et suivant →</button></div>
      <h3>Voix</h3>
      {word.spoken ? null : <p className="mute">Cette phrase est surtout écrite à l'écran ; l'audio est facultatif.</p>}
      {hasAudio && !pending && (<div className="row"><audio controls src={`/audio/${code}/${encodeURIComponent(word.key)}.mp3?v=${bust}`} /><button className="danger" onClick={delAudio}>Supprimer</button></div>)}
      {!hasAudio && !pending && <p className="mute">Pas encore d'audio en {lang.label.toLowerCase()}.</p>}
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

function App() {
  const [s, setS] = useState<State | null>(null); const [err, setErr] = useState('');
  const [code, setCode] = useState(''); const [sel, setSel] = useState(''); const [q, setQ] = useState(''); const [scope, setScope] = useState<'voix' | 'tout'>('voix'); const [show, setShow] = useState<'tous' | 'afaire' | 'faits' | 'sansaudio'>('tous');
  const load = useCallback(async () => { try { const n = await call('GET', '/api/state'); setS(n); setCode((c) => c || n.langs[0]?.code || ''); } catch (e) { setErr((e as Error).message); } }, []);
  useEffect(() => { void load(); }, [load]);
  const list = useMemo(() => {
    if (!s) return [];
    const ql = q.trim().toLowerCase();
    return s.words.filter((w) => {
      if (scope === 'voix' && !w.spoken) return false;
      if (ql && !w.fr.toLowerCase().includes(ql) && !w.key.toLowerCase().includes(ql) && !(s.tr[code]?.[w.key] ?? '').toLowerCase().includes(ql)) return false;
      const done = !!s.tr[code]?.[w.key], au = s.audio[code]?.includes(w.key);
      return show === 'tous' || (show === 'afaire' && !done) || (show === 'faits' && done) || (show === 'sansaudio' && !au);
    });
  }, [s, q, scope, show, code]);
  if (err) return <p className="err pad">{err}</p>;
  if (!s) return <p className="pad">Chargement…</p>;
  const word = s.words.find((w) => w.key === sel);
  const nextWord = () => { const i = list.findIndex((w) => w.key === sel); const n = list[i + 1]; if (n) setSel(n.key); };
  const stats = (c: string) => { const sp = s.words.filter((w) => w.spoken); return { t: s.words.filter((w) => s.tr[c]?.[w.key]).length, a: sp.filter((w) => s.audio[c]?.includes(w.key)).length, ta: sp.length }; };
  return (
    <div className="studio">
      <aside>
        <h1>Atelier des langues</h1>
        {!s.ffmpeg && <p className="err">ffmpeg introuvable : les enregistrements ne pourront pas être convertis en mp3.</p>}
        <ul className="langs">
          {s.langs.map((l) => { const st = stats(l.code); return (
            <li key={l.code}><button className={l.code === code ? 'on' : ''} onClick={() => setCode(l.code)}>
              <b>{l.label}</b> <span className="mono mute">{l.code}</span>
              <span className="bar"><i style={{ width: `${(st.t * 100) / s.words.length}%` }} /></span>
              <small>{st.t}/{s.words.length} textes · {st.a}/{st.ta} voix</small></button></li>); })}
        </ul>
        <NewLang taken={s} onDone={(n, c) => { setS(n); setCode(c); }} />
      </aside>
      <main>
        {!code ? <p className="pad">Créez une première langue à gauche.</p> : (
          <>
            <div className="filters">
              <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Chercher un mot…" />
              <select value={scope} onChange={(e) => setScope(e.target.value as 'voix' | 'tout')} aria-label="Quels mots">
                <option value="voix">Ce qui se dit à voix haute</option><option value="tout">Tous les textes de l'app</option></select>
              <select value={show} onChange={(e) => setShow(e.target.value as typeof show)} aria-label="Filtre">
                <option value="tous">Tous</option><option value="afaire">À traduire</option><option value="faits">Déjà traduits</option><option value="sansaudio">Sans audio</option></select>
              <span className="mute">{list.length} mot(s)</span>
            </div>
            <div className="cols">
              <ul className="words">
                {list.map((w) => (
                  <li key={w.key}><button className={w.key === sel ? 'on' : ''} onClick={() => setSel(w.key)}>
                    <span className="fr">{w.fr}</span>
                    <span className="flags"><i title="Texte" className={s.tr[code]?.[w.key] ? 'y' : ''}>Aa</i><i title="Voix" className={s.audio[code]?.includes(w.key) ? 'y' : ''}>🎤</i></span>
                  </button></li>))}
              </ul>
              {word ? <Detail s={s} word={word} code={code} onChange={load} onNext={nextWord} /> : <p className="pad mute">Choisissez un mot dans la liste.</p>}
            </div>
          </>
        )}
      </main>
    </div>
  );
}
createRoot(document.getElementById('root')!).render(<App />);
