import { useEffect, useState, type FormEvent } from 'react';
import { api, qs } from '../api/client';
import type { Agent, AgentDetail, TagSummary, Zone } from '../api/types';
import { dateTime, num, phone as fmtPhone } from '../lib/format';
import { ChangeList } from '../ui/changes';
import { Badge, Card, Empty, ErrorBox, Field, PageHead, Spinner, Stat, useAction, useDebounced, useQuery } from '../ui/kit';

/** Écran « Agents » (autorité) : créer les agents de terrain, définir leurs informations, leur confier des boucles. */
export function AgentsPage() {
  const [text, setText] = useState('');
  const q = useDebounced(text);
  const [active, setActive] = useState('');
  const list = useQuery(() => api.get<{ items: Agent[] }>(`/agents${qs({ q, active })}`), [q, active]);
  const [sel, setSel] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const items = list.data?.items ?? [];
  return (
    <>
      <PageHead title="Agents de terrain" sub="Vous créez les agents, définissez leurs informations et leur confiez des boucles. Chaque agent et chaque éleveur reçoit un code unique.">
        <button type="button" className="btn pri" onClick={() => { setCreating(true); setSel(null); }}>Nouvel agent</button>
      </PageHead>
      <div className="stats">
        <Stat label="Agents" value={num(items.length)} />
        <Stat label="Boucles à poser" value={num(items.reduce((n, a) => n + a.tagsPending, 0))} tone="amber" />
        <Stat label="Boucles posées" value={num(items.reduce((n, a) => n + a.tagsAttached, 0))} tone="green" />
      </div>
      <div className="grid2">
        <Card title="Liste">
          <div className="filters">
            <input aria-label="Rechercher un agent" placeholder="Nom, code ou téléphone" value={text} onChange={(e) => setText(e.target.value)} />
            <select aria-label="État" value={active} onChange={(e) => setActive(e.target.value)}>
              <option value="">Tous</option><option value="true">Actifs</option><option value="false">Désactivés</option>
            </select>
          </div>
          {list.loading && !list.data ? <Spinner /> : list.error ? <ErrorBox error={list.error} retry={list.reload} /> : !items.length ? <Empty title="Aucun agent">Créez le premier avec « Nouvel agent ».</Empty> : (
            <ul className="rows">
              {items.map((a) => (
                <li key={a.id} className="row">
                  <button type="button" className={`linklike${sel === a.id ? ' on' : ''}`} onClick={() => { setSel(a.id); setCreating(false); }} aria-current={sel === a.id}>
                    <b>{a.name}</b> <span className="mono">{a.code}</span>
                    <br /><span className="mute">{a.zone?.name ?? 'Sans zone'} · {a.tagsPending} à poser · {a.tagsAttached} posée(s)</span>
                  </button>
                  {!a.active && <Badge tone="red">Désactivé</Badge>}
                </li>
              ))}
            </ul>
          )}
        </Card>
        {creating ? <CreateAgent onDone={(id) => { setCreating(false); setSel(id); list.reload(); }} onCancel={() => setCreating(false)} />
          : sel ? <AgentView id={sel} key={sel} onChanged={list.reload} />
          : <Card><Empty title="Choisissez un agent">Ses informations, ses boucles et l'historique de ses modifications s'affichent ici.</Empty></Card>}
      </div>
    </>
  );
}

function Secret({ code, password, onClose }: { code: string; password: string | null; onClose: () => void }) {
  return (
    <div className="secret" role="status">
      <p><b>À transmettre à l'agent maintenant.</b> Le mot de passe provisoire ne sera plus affiché.</p>
      <p>Code de l'agent : <span className="mono">{code}</span></p>
      {password && <p>Mot de passe provisoire : <span className="mono">{password}</span></p>}
      <button type="button" className="btn" onClick={onClose}>C'est noté</button>
    </div>
  );
}

function useZones() { return useQuery(() => api.get<{ items: Zone[] }>('/zones'), []); }

function CreateAgent({ onDone, onCancel }: { onDone: (id: string) => void; onCancel: () => void }) {
  const zones = useZones();
  const { busy, run } = useAction();
  const [f, setF] = useState({ name: '', phone: '', zoneId: '', organisation: '', title: '', notes: '', password: '' });
  const [made, setMade] = useState<{ agent: Agent; tempPassword: string | null } | null>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const body: Record<string, string> = { name: f.name.trim(), phone: f.phone.trim(), zoneId: f.zoneId };
    if (f.organisation.trim()) body.organisation = f.organisation.trim();
    if (f.title.trim()) body.title = f.title.trim();
    if (f.notes.trim()) body.notes = f.notes.trim();
    if (f.password) body.password = f.password;
    const r = await run(() => api.post<{ agent: Agent; tempPassword: string | null }>('/agents', body), 'Agent créé');
    if (r) setMade(r);
  };
  if (made) return <Card title={`Agent créé : ${made.agent.name}`}><Secret code={made.agent.code} password={made.tempPassword} onClose={() => onDone(made.agent.id)} /></Card>;
  return (
    <Card title="Nouvel agent" actions={<button type="button" className="btn sm" onClick={onCancel}>Annuler</button>}>
      <form className="form" onSubmit={(e) => void submit(e)}>
        <Field label="Nom complet">{(id) => <input id={id} value={f.name} onChange={set('name')} required minLength={2} maxLength={80} />}</Field>
        <Field label="Téléphone" hint="10 chiffres. Il sert à se connecter.">{(id) => <input id={id} inputMode="tel" value={f.phone} onChange={set('phone')} required placeholder="07 12 34 56 78" />}</Field>
        <Field label="Zone de travail" hint="L'agent ne voit et ne traite que les animaux de cette zone.">
          {(id) => <select id={id} value={f.zoneId} onChange={set('zoneId')} required><option value="">—</option>{zones.data?.items.map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}</select>}
        </Field>
        <Field label="Organisation (facultatif)">{(id) => <input id={id} value={f.organisation} onChange={set('organisation')} maxLength={120} placeholder="ANADER, direction régionale…" />}</Field>
        <Field label="Fonction (facultatif)">{(id) => <input id={id} value={f.title} onChange={set('title')} maxLength={80} />}</Field>
        <Field label="Notes (facultatif)">{(id) => <textarea id={id} rows={2} value={f.notes} onChange={set('notes')} maxLength={500} />}</Field>
        <Field label="Mot de passe de départ (facultatif)" hint="Vide : l'application en génère un et vous le montre une seule fois.">{(id) => <input id={id} type="text" autoComplete="off" value={f.password} onChange={set('password')} minLength={8} />}</Field>
        <button type="submit" className="btn pri" disabled={busy || !f.zoneId}>Créer l'agent</button>
      </form>
    </Card>
  );
}

function AgentView({ id, onChanged }: { id: string; onChanged: () => void }) {
  const d = useQuery(() => api.get<AgentDetail>(`/agents/${id}`), [id]);
  const zones = useZones();
  const { busy, run } = useAction();
  const a = d.data?.agent;
  const [f, setF] = useState({ name: '', phone: '', email: '', zoneId: '', organisation: '', title: '', notes: '' });
  const [secret, setSecret] = useState<string | null>(null);
  useEffect(() => {
    if (a) setF({ name: a.name, phone: a.phone, email: a.email ?? '', zoneId: a.zone?.id ?? '', organisation: a.organisation ?? '', title: a.title ?? '', notes: a.notes ?? '' });
  }, [a?.id, a?.name, a?.phone, a?.email, a?.zone?.id, a?.organisation, a?.title, a?.notes]);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  const reload = () => { d.reload(); onChanged(); };
  if (d.loading && !d.data) return <Card><Spinner /></Card>;
  if (d.error && !d.data) return <Card><ErrorBox error={d.error} retry={d.reload} /></Card>;
  if (!a || !d.data) return null;

  const patchBody = () => {
    const b: Record<string, unknown> = {};
    const text = (cur: string, was: string | null) => (cur.trim() !== (was ?? '') ? (cur.trim() || null) : undefined);
    if (f.name.trim() !== a.name) b.name = f.name.trim();
    if (f.phone.replace(/\D/g, '') !== a.phone) b.phone = f.phone.trim();
    const em = text(f.email, a.email); if (em !== undefined) b.email = em;
    if (f.zoneId && f.zoneId !== a.zone?.id) b.zoneId = f.zoneId;
    const o = text(f.organisation, a.organisation); if (o !== undefined) b.organisation = o;
    const t = text(f.title, a.title); if (t !== undefined) b.title = t;
    const n = text(f.notes, a.notes); if (n !== undefined) b.notes = n;
    return b;
  };
  const body = patchBody();
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (await run(() => api.patch(`/agents/${id}`, body), 'Modifications enregistrées')) reload();
  };
  const toggle = async () => {
    if (a.active && !window.confirm(`Désactiver ${a.name} ? Il ne pourra plus se connecter.`)) return;
    if (await run(() => api.patch(`/agents/${id}`, { active: !a.active }), a.active ? 'Agent désactivé' : 'Agent réactivé')) reload();
  };
  const reset = async () => {
    if (!window.confirm(`Donner un nouveau mot de passe provisoire à ${a.name} ? L'ancien ne marchera plus.`)) return;
    const r = await run(() => api.post<{ tempPassword: string }>(`/agents/${id}/reset-password`, {}));
    if (r) { setSecret(r.tempPassword); reload(); }
  };
  return (
    <>
      <Card title={a.name} actions={!a.active ? <Badge tone="red">Désactivé</Badge> : <Badge tone="green">Actif</Badge>}>
        <div className="codebox"><span className="mute">Code de l'agent</span> <span className="mono">{a.code}</span></div>
        <p className="mute">{fmtPhone(a.phone)} · créé le {a.createdAt ? dateTime(a.createdAt) : ''}</p>
        {secret && <Secret code={a.code} password={secret} onClose={() => setSecret(null)} />}
        <form className="form" onSubmit={(e) => void save(e)}>
          <Field label="Nom">{(i) => <input id={i} value={f.name} onChange={set('name')} required minLength={2} maxLength={80} />}</Field>
          <Field label="Téléphone">{(i) => <input id={i} inputMode="tel" value={f.phone} onChange={set('phone')} required />}</Field>
          <Field label="E-mail">{(i) => <input id={i} type="email" value={f.email} onChange={set('email')} />}</Field>
          <Field label="Zone de travail">{(i) => <select id={i} value={f.zoneId} onChange={set('zoneId')}>{zones.data?.items.map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}</select>}</Field>
          <Field label="Organisation">{(i) => <input id={i} value={f.organisation} onChange={set('organisation')} maxLength={120} />}</Field>
          <Field label="Fonction">{(i) => <input id={i} value={f.title} onChange={set('title')} maxLength={80} />}</Field>
          <Field label="Notes">{(i) => <textarea id={i} rows={2} value={f.notes} onChange={set('notes')} maxLength={500} />}</Field>
          <p className="mute">Chaque modification est gardée dans l'historique avec la valeur avant et la valeur après.</p>
          <div className="actions">
            <button type="submit" className="btn pri" disabled={busy || !Object.keys(body).length}>Enregistrer</button>
            <button type="button" className="btn" disabled={busy} onClick={() => void reset()}>Nouveau mot de passe</button>
            <button type="button" className="btn" disabled={busy} onClick={() => void toggle()}>{a.active ? 'Désactiver' : 'Réactiver'}</button>
          </div>
        </form>
      </Card>
      <AssignTags agent={a} pending={d.data.pendingTags} onDone={reload} />
      <Card title="Historique des modifications">
        {!d.data.trace.length ? <Empty title="Rien pour l'instant" /> : (
          <ul className="journal">
            {d.data.trace.map((t) => (
              <li key={t.id}>
                <span className="when">{dateTime(t.at)}</span>
                <div className="grow"><b>{t.label}</b>{t.actor ? <span className="mute"> · par {t.actor}</span> : null}<ChangeList changes={t.changes} /></div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}

function AssignTags({ agent, pending, onDone }: { agent: Agent; pending: AgentDetail['pendingTags']; onDone: () => void }) {
  const sum = useQuery(() => api.get<TagSummary>('/tags/summary'), [agent.id, pending.length]);
  const { busy, run } = useAction();
  const [count, setCount] = useState('20');
  const [batch, setBatch] = useState('');
  const n = Number(count);
  const valid = Number.isInteger(n) && n >= 1 && n <= 500;
  const give = async (e: FormEvent) => {
    e.preventDefault();
    if (await run(() => api.post('/tags/assign', { agentId: agent.id, count: n, ...(batch ? { batch } : {}) }), `${n} boucle(s) confiée(s) à ${agent.name}`)) { sum.reload(); onDone(); }
  };
  const take = async () => {
    if (!window.confirm(`Retirer à ${agent.name} les ${pending.length} boucles qu'il n'a pas encore posées ?`)) return;
    if (await run(() => api.post('/tags/release', { agentId: agent.id }), 'Boucles retirées')) { sum.reload(); onDone(); }
  };
  return (
    <Card title="Boucles de cet agent">
      <p>{pending.length} à poser · {agent.tagsAttached} déjà posée(s). L'agent les voit dans son application, onglet « Boucles ».</p>
      {agent.active ? (
        <form className="form" onSubmit={(e) => void give(e)}>
          <Field label="Lui confier combien de boucles ?" hint={sum.data ? `${num(sum.data.unassigned)} boucle(s) libre(s) non confiée(s) en stock.` : undefined} error={valid ? undefined : 'Entre 1 et 500.'}>
            {(id) => <input id={id} type="number" min={1} max={500} inputMode="numeric" value={count} onChange={(e) => setCount(e.target.value)} />}
          </Field>
          {sum.data && sum.data.batches.length > 0 && (
            <Field label="Dans quel lot ? (facultatif)">
              {(id) => <select id={id} value={batch} onChange={(e) => setBatch(e.target.value)}><option value="">Les plus anciennes</option>{sum.data!.batches.map((b) => <option key={b.batch} value={b.batch}>{b.batch} ({b.free} libres)</option>)}</select>}
            </Field>
          )}
          <div className="actions">
            <button type="submit" className="btn pri" disabled={busy || !valid}>Confier les boucles</button>
            {pending.length > 0 && <button type="button" className="btn" disabled={busy} onClick={() => void take()}>Retirer les {pending.length} non posées</button>}
          </div>
        </form>
      ) : <div className="banner info">Agent désactivé : on ne lui confie pas de nouvelles boucles.</div>}
      {pending.length > 0 && (
        <details>
          <summary>Voir les {pending.length} numéros en attente</summary>
          <ul className="rows">{pending.slice(0, 100).map((t) => <li key={t.rfid} className="row"><span className="mono">{t.rfid}</span><span className="mute">{t.batch}</span></li>)}</ul>
        </details>
      )}
    </Card>
  );
}
