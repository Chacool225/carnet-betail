import { useState, type FormEvent } from 'react';
import { ApiError, NetworkError, api, cachedGet, downloadCsv, qs } from '../api/client';
import { submitOp } from '../api/offline';
import type { AnimalCard, MyTags, TagList, TagSummary } from '../api/types';
import { SPECIES, date, errorText, num } from '../lib/format';
import { isRfid, normalizeRfid, rfidError } from '../lib/rfid';
import { Link } from '../lib/router';
import { useAuth } from '../ui/auth';
import { Badge, Card, Empty, ErrorBox, Field, Icon, PageHead, Spinner, Stat, useAction, useDebounced, useQuery, type Query } from '../ui/kit';
import { CameraScanner, parseCode } from './scan';

/** Écran « Boucles » : l'autorité gère le stock, l'agent de terrain associe une boucle à un animal. */
export function TagsPage() {
  const { user } = useAuth();
  if (user!.role === 'autorite') return <Stock />;
  if (user!.role === 'agent') return <Attach />;
  return <Empty title="Réservé aux agents de terrain et à l'autorité" />;
}

// ---------------------------------------------------------------- autorité : le stock de boucles
function Stock() {
  const sum = useQuery(() => api.get<TagSummary>('/tags/summary'), []);
  const [status, setStatus] = useState('');
  const [text, setText] = useState('');
  const q = useDebounced(text);
  const [batch, setBatch] = useState('');
  const list = useQuery(() => api.get<TagList>(`/tags${qs({ status, batch, q, limit: 50 })}`), [status, batch, q]);
  const refresh = () => { sum.reload(); list.reload(); };
  return (
    <>
      <PageHead title="Boucles RFID" sub="Stock de numéros en attente d'être associés à un animal par un agent de terrain.">
        <button type="button" className="btn" onClick={() => void downloadCsv(`/tags/export.csv${qs({ status, batch })}`, 'boucles.csv')}><Icon name="list" /> Télécharger (CSV)</button>
      </PageHead>
      {sum.error && <ErrorBox error={sum.error} retry={sum.reload} />}
      {sum.data && (
        <div className="stats">
          <Stat label="Boucles en stock" value={num(sum.data.total)} />
          <Stat label="Libres, à confier à un agent" value={num(sum.data.unassigned)} tone={sum.data.unassigned ? 'amber' : undefined} />
          <Stat label="Chez les agents, à poser" value={num(sum.data.withAgents)} />
          <Stat label="Associées à un animal" value={num(sum.data.attached)} tone="green" />
        </div>
      )}
      <div className="grid2">
        <Generate onDone={refresh} />
        <ImportTags onDone={refresh} />
      </div>
      {sum.data && sum.data.batches.length > 0 && (
        <Card title="Lots">
          <ul className="rows">
            {sum.data.batches.map((b) => (
              <li key={b.batch} className="row">
                <div><b>{b.batch}</b> <span className="mute">· {b.source === 'genere' ? 'générées' : 'importées'} · {b.createdAt ? date(b.createdAt) : ''} · {b.free}/{b.total} en attente</span></div>
                <div className="actions">
                  <button type="button" className="btn sm" onClick={() => setBatch(batch === b.batch ? '' : b.batch)}>{batch === b.batch ? 'Tout voir' : 'Voir ce lot'}</button>
                  <button type="button" className="btn sm" onClick={() => void downloadCsv(`/tags/export.csv${qs({ batch: b.batch })}`, `boucles-${b.batch}.csv`)}>CSV</button>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <Card title={`Liste${batch ? ` · lot ${batch}` : ''}`}>
        <div className="filters">
          <input aria-label="Rechercher" placeholder="Numéro, code ou nom de l'animal" value={text} onChange={(e) => setText(e.target.value)} />
          <select aria-label="Statut" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">Toutes</option><option value="libre">Non posées</option><option value="attribuee">Associées</option>
          </select>
        </div>
        {list.loading && !list.data ? <Spinner /> : list.error ? <ErrorBox error={list.error} retry={list.reload} /> : !list.data?.items.length ? <Empty title="Aucune boucle" /> : (
          <>
            <ul className="rows">
              {list.data.items.map((t) => (
                <li key={t.rfid} className="row">
                  <div><b className="mono">{t.rfid}</b> <span className="mute">· {t.batch}{t.assignedTo ? ` · agent ${t.assignedTo.name} (${t.assignedTo.code})` : ''}</span></div>
                  <div>
                    {t.animal ? <Link to={`/animaux/${t.animal.id}`}>{t.animal.code}{t.animal.name ? ` · ${t.animal.name}` : ''}</Link> : null}{' '}
                    <Badge tone={t.status === 'attribuee' ? 'green' : t.assignedTo ? 'blue' : 'amber'}>{t.status === 'attribuee' ? 'Associée' : t.assignedTo ? 'Chez un agent' : 'Libre'}</Badge>
                  </div>
                </li>
              ))}
            </ul>
            <p className="mute">{list.data.items.length} affichée(s) sur {num(list.data.total)}.</p>
          </>
        )}
      </Card>
    </>
  );
}

function Generate({ onDone }: { onDone: () => void }) {
  const { busy, run } = useAction();
  const [count, setCount] = useState('100');
  const [name, setName] = useState('');
  const [last, setLast] = useState<string | null>(null);
  const n = Number(count);
  const valid = Number.isInteger(n) && n >= 1 && n <= 1000;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const r = await run(() => api.post<{ batch: string; count: number }>('/tags/generate', { count: n, ...(name.trim() ? { batch: name.trim() } : {}) }), `${n} boucles ajoutées au stock`);
    if (r) { setLast(r.batch); onDone(); }
  };
  return (
    <Card title="Générer des boucles">
      <form className="form" onSubmit={(e) => void submit(e)}>
        <Field label="Combien ?" hint="De 1 à 1 000 à la fois. Les numéros commencent par 999 (code d'essai ISO) : ce sont des numéros de test ou internes, pas des numéros nationaux." error={valid ? undefined : 'Entre 1 et 1 000.'}>
          {(id) => <input id={id} type="number" min={1} max={1000} inputMode="numeric" value={count} onChange={(e) => setCount(e.target.value)} />}
        </Field>
        <Field label="Nom du lot (facultatif)">{(id) => <input id={id} value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="Pilote Korhogo" />}</Field>
        <button type="submit" className="btn pri" disabled={busy || !valid}>Générer</button>
        {last && <button type="button" className="btn" onClick={() => void downloadCsv(`/tags/export.csv${qs({ batch: last })}`, `boucles-${last}.csv`)}>Télécharger le lot {last} (CSV)</button>}
      </form>
    </Card>
  );
}

function ImportTags({ onDone }: { onDone: () => void }) {
  const { busy, run } = useAction();
  const [text, setText] = useState('');
  const [errs, setErrs] = useState<Array<{ line: number; message: string }>>([]);
  const lines = () => {
    const all = text.split(/\r?\n/).map((l) => (l.split(/[;,\t]/)[0] ?? '').trim());
    if (all[0] && !isRfid(normalizeRfid(all[0])) && /rfid|boucle|num/i.test(all[0])) all[0] = ''; // ligne d'en-tête
    return all;
  };
  const rows = lines().filter(Boolean).length;
  const read = async (f: File | undefined) => { if (f) setText(await f.text()); };
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setErrs([]);
    try {
      const r = await api.post<{ added: number; skipped: number }>('/tags/import', { rfids: lines() });
      await run(async () => r, `${r.added} boucle(s) ajoutée(s)${r.skipped ? `, ${r.skipped} déjà connue(s)` : ''}`);
      setText(''); onDone();
    } catch (e2) {
      if (e2 instanceof ApiError && Array.isArray(e2.details)) setErrs(e2.details as Array<{ line: number; message: string }>);
      await run(async () => { throw e2; });
    }
  };
  return (
    <Card title="Importer une liste">
      <form className="form" onSubmit={(e) => void submit(e)}>
        <Field label="Fichier CSV ou texte" hint="Un numéro par ligne (ou première colonne). Utile pour la liste fournie par Vet'Tronic.">
          {(id) => <input id={id} type="file" accept=".csv,.txt,text/csv,text/plain" onChange={(e) => void read(e.target.files?.[0])} />}
        </Field>
        <Field label="Ou collez les numéros">{(id) => <textarea id={id} rows={4} value={text} onChange={(e) => setText(e.target.value)} placeholder="384000000000901" />}</Field>
        {errs.length > 0 && <ul className="errors">{errs.slice(0, 8).map((x) => <li key={x.line}>Ligne {x.line} : {x.message}</li>)}</ul>}
        <button type="submit" className="btn pri" disabled={busy || !rows}>Importer {rows ? `${num(rows)} numéro(s)` : ''}</button>
      </form>
    </Card>
  );
}

// ---------------------------------------------------------------- agent : associer une boucle à un animal
type Found = { id?: string; code: string; name?: string; species?: AnimalCard['species']; kind?: 'individual' | 'lot'; ownerName?: string; hasRfid?: boolean; status?: string; access?: AnimalCard['access']; offline?: boolean };

function MyTagsCard({ mine, picked, onPick }: { mine: Query<MyTags>; picked: string; onPick: (rfid: string) => void }) {
  const d = mine.data;
  return (
    <Card title="Mes boucles à poser" actions={d ? <Badge tone={d.pending.length ? 'amber' : 'green'}>{d.pending.length}</Badge> : undefined}>
      {mine.loading && !d ? <Spinner /> : mine.error && !d ? <ErrorBox error={mine.error} retry={mine.reload} /> : !d ? null : (
        <>
          {d.code && <p className="mute">Votre code d'agent : <b className="mono">{d.code}</b></p>}
          {!d.pending.length ? <p className="mute">Aucune boucle en attente. L'autorité vous en confie depuis son écran « Agents ».</p> : (
            <>
              <p className="mute">Touchez une boucle, puis scannez ou saisissez le code de l'animal.</p>
              <div className="chips">
                {d.pending.slice(0, 60).map((p) => (
                  <button key={p.rfid} type="button" className={`chip mono${picked === p.rfid ? ' on' : ''}`} aria-pressed={picked === p.rfid} onClick={() => onPick(p.rfid)}>{p.rfid}</button>
                ))}
              </div>
              {d.pending.length > 60 && <p className="mute">{d.pending.length - 60} autre(s) : posez celles-ci d'abord.</p>}
            </>
          )}
          {d.attached.length > 0 && (
            <details>
              <summary>Déjà posées ({num(d.attachedTotal)})</summary>
              <ul className="rows">{d.attached.map((p) => <li key={p.rfid} className="row"><span className="mono">{p.rfid}</span><Link to={`/animaux/${p.animal.id}`}>{p.animal.code}{p.animal.name ? ` · ${p.animal.name}` : ''}</Link></li>)}</ul>
            </details>
          )}
        </>
      )}
    </Card>
  );
}

function Attach() {
  const { user } = useAuth();
  const mine = useQuery(() => cachedGet<MyTags>('/tags/mine', user!.id), [], { cached: true });
  const [found, setFound] = useState<Found | null>(null);
  const [text, setText] = useState('');
  const [tag, setTag] = useState('');
  const [err, setErr] = useState<unknown>(null);
  const [info, setInfo] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ rfid: string; queued: boolean } | null>(null);
  const reset = () => { setFound(null); setText(''); setTag(''); setErr(null); setInfo(''); setDone(null); mine.reload(); };
  const pick = (rfid: string) => { setTag(tag === rfid ? '' : rfid); setFound(null); setErr(null); setInfo(''); };

  const search = async (raw: string) => {
    setErr(null); setInfo('');
    const p = parseCode(raw);
    if (!p?.code && !p?.rfid) { setInfo('Code non reconnu. Exemple : CI-BOV-00431.'); return; }
    if (p.rfid) { setInfo("C'est un numéro de boucle : saisissez ou scannez d'abord le code de l'animal (CI-BOV-…)."); return; }
    setBusy(true);
    try {
      const c = await api.get<AnimalCard>(`/animals/lookup${qs({ code: p.code })}`);
      setFound({ id: c.id, code: c.code, name: c.name, species: c.species, kind: c.kind, ownerName: c.ownerName, hasRfid: c.hasRfid, status: c.status, access: c.access });
    } catch (e) {
      if (e instanceof NetworkError || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
        setFound({ code: p.code!, offline: true });
      } else setErr(e);
    } finally { setBusy(false); }
  };

  const attach = async (e: FormEvent) => {
    e.preventDefault();
    if (!found) return;
    const rfid = normalizeRfid(tag);
    setErr(null); setBusy(true);
    try {
      const r = await submitOp('tag.attach', { code: found.code, rfid }, `Boucle ${rfid} → ${found.code}`);
      setDone({ rfid, queued: r.queued });
    } catch (e2) { setErr(e2); } finally { setBusy(false); }
  };

  const bad = found && !found.offline && (found.kind === 'lot' || (found.status && found.status !== 'actif'));
  const tagErr = rfidError(tag);
  const already = err instanceof ApiError && err.code === 'animal_already_tagged' ? (err.details as { animalId?: string; rfid?: string } | undefined) : undefined;

  return (
    <>
      <PageHead title="Associer une boucle" sub="Scannez le QR de l'animal (ou saisissez son code), puis saisissez le numéro de la boucle. Une boucle posée ne se retire jamais." />
      {!done && <MyTagsCard mine={mine} picked={normalizeRfid(tag)} onPick={pick} />}
      {done ? (
        <Card>
          <div className={done.queued ? 'banner info' : 'banner ok'} role="status">
            {done.queued ? `Enregistré sur le téléphone : la boucle ${done.rfid} sera associée au retour du réseau.` : `✔ Boucle ${done.rfid} associée à ${found?.code}.`}
          </div>
          <button type="button" className="btn pri" onClick={reset}>Animal suivant</button>
        </Card>
      ) : !found ? (
        <Card title={isRfid(normalizeRfid(tag)) ? `1. L'animal pour la boucle ${normalizeRfid(tag)}` : "1. L'animal"}>
          <CameraScanner onCode={(v) => { setText(v); void search(v); }} />
          <form className="form" onSubmit={(e) => { e.preventDefault(); void search(text); }}>
            <Field label="Code de l'animal" error={info || undefined}>{(id) => <input id={id} className="mono" autoCapitalize="characters" autoComplete="off" value={text} onChange={(e) => setText(e.target.value)} placeholder="CI-BOV-00431" />}</Field>
            <button type="submit" className="btn pri" disabled={busy || !text.trim()}>Chercher</button>
          </form>
          {err != null && <ErrorBox error={err} />}
        </Card>
      ) : (
        <Card title={`2. La boucle — ${found.code}`} actions={<button type="button" className="btn sm" onClick={reset}>Changer d'animal</button>}>
          {found.offline ? (
            <div className="banner info">Pas de réseau : l'animal sera vérifié à l'envoi. Saisissez la boucle, tout partira au retour du réseau.</div>
          ) : (
            <p><b>{found.species ? SPECIES[found.species].icon : ''} {found.name}</b> <span className="mute">· {found.ownerName}</span></p>
          )}
          {found.hasRfid && !found.offline ? (
            <div className="banner info" role="status">
              Cet animal a déjà une boucle : elle ne peut pas être changée ici.{' '}
              {found.id && found.access ? <Link to={`/animaux/${found.id}`}>Voir son carnet de santé</Link> : null}
            </div>
          ) : bad ? (
            <div className="banner warn" role="alert">{found!.kind === 'lot' ? "Un lot n'a pas de boucle." : "Cet animal n'est plus actif."}</div>
          ) : (
            <form className="form" onSubmit={(e) => void attach(e)}>
              <Field label="Numéro de la boucle" hint="15 chiffres, écrits sur la boucle." error={tagErr ?? undefined}>
                {(id) => <input id={id} className="mono snum" inputMode="numeric" autoComplete="off" value={tag} onChange={(e) => setTag(e.target.value)} placeholder="384…" />}
              </Field>
              <button type="submit" className="btn pri" disabled={busy || !normalizeRfid(tag) || !!tagErr}>Associer la boucle</button>
            </form>
          )}
          {already?.animalId ? (
            <div className="banner info" role="alert">Cet animal a déjà la boucle {already.rfid}. <Link to={`/animaux/${already.animalId}`}>Voir son carnet</Link></div>
          ) : err != null ? <div className="banner warn" role="alert">{errorText(err)}</div> : null}
        </Card>
      )}
    </>
  );
}
