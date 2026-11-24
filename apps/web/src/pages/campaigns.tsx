import { useState, type FormEvent } from 'react';
import { api } from '../api/client';
import type { Campaign, CampaignDetail, Species, Zone } from '../api/types';
import { SPECIES, SPECIES_LIST } from '../lib/format';
import { date } from '../lib/format';
import { Link, match, useLoc } from '../lib/router';
import { useAuth } from '../ui/auth';
import { Badge, Card, Empty, ErrorBox, Field, Icon, PageHead, Spinner, useAction, useQuery } from '../ui/kit';

const target = (c: Pick<Campaign, 'species' | 'zone'>) => `${c.species ? SPECIES[c.species].plural : 'Toutes espèces'} · ${c.zone ? c.zone.name : 'Tout le pays'}`;

function Bar({ rate, label }: { rate: number; label: string }) {
  return <div className="cbar" role="img" aria-label={`${label} : ${rate} %`}><i style={{ width: `${Math.min(100, rate)}%` }} className={rate >= 80 ? 'ok' : rate >= 40 ? 'mid' : 'low'} /></div>;
}

export function CampaignsPage() {
  const { path } = useLoc();
  const one = match('/campagnes/:id', path);
  return one ? <CampaignPage id={one.id!} /> : <CampaignList />;
}

function CampaignList() {
  const { user } = useAuth();
  const q = useQuery(() => api.get<{ items: Campaign[] }>('/campaigns'), []);
  const [open, setOpen] = useState(false);
  return (
    <>
      <PageHead title="Campagnes de vaccination" sub="Suivi du taux de couverture, calculé à partir des vaccins réellement enregistrés.">
        {user!.role === 'autorite' && <button type="button" className="btn pri" onClick={() => setOpen(!open)}><Icon name="plus" /> Lancer une campagne</button>}
      </PageHead>
      {open && <NewCampaign onDone={() => { setOpen(false); q.reload(); }} />}
      {q.loading && !q.data ? <Spinner /> : q.error && !q.data ? <ErrorBox error={q.error} retry={q.reload} /> : !q.data?.items.length ? (
        <Empty icon="shield" title="Aucune campagne">{user!.role === 'autorite' ? 'Lancez-en une : les éleveurs concernés sont prévenus.' : 'Les campagnes de votre zone apparaîtront ici.'}</Empty>
      ) : (
        <ul className="rows">
          {q.data.items.map((c) => (
            <li key={c.id}>
              <Link to={`/campagnes/${c.id}`} className="row col">
                <div><b>{c.title}</b> <Badge tone={c.status === 'close' ? 'grey' : c.inProgress ? 'green' : 'blue'}>{c.status === 'close' ? 'Clôturée' : c.inProgress ? 'En cours' : 'Programmée'}</Badge></div>
                <span className="mute">Vaccin « {c.vaccine} » · {target(c)} · {date(c.startsOn)} → {date(c.endsOn)}</span>
                <Bar rate={c.coverage.rate} label="Couverture" />
                <span className="mute">{c.coverage.done} vacciné(s) sur {c.coverage.eligible} · <b>{c.coverage.rate} %</b></span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function NewCampaign({ onDone }: { onDone: () => void }) {
  const zones = useQuery(() => api.get<{ items: Zone[] }>('/zones'), []);
  const { busy, run } = useAction();
  const today = new Date().toISOString().slice(0, 10);
  const [f, setF] = useState({ title: '', vaccine: '', species: '', zoneId: '', startsOn: today, endsOn: '', note: '' });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const body = { title: f.title, vaccine: f.vaccine, startsOn: f.startsOn, endsOn: f.endsOn, ...(f.species ? { species: f.species } : {}), ...(f.zoneId ? { zoneId: f.zoneId } : {}), ...(f.note ? { note: f.note } : {}) };
    if (await run(() => api.post('/campaigns', body), 'Campagne lancée : les éleveurs concernés sont prévenus')) onDone();
  };
  return (
    <Card title="Nouvelle campagne">
      <form onSubmit={(e) => void submit(e)} className="form">
        <Field label="Titre">{(id) => <input id={id} value={f.title} onChange={set('title')} required minLength={3} maxLength={120} placeholder="Charbon symptomatique, saison 2026" />}</Field>
        <Field label="Vaccin" hint="Même nom que dans les carnets : un animal compte comme vacciné si son carnet porte ce vaccin pendant la période.">{(id) => <input id={id} value={f.vaccine} onChange={set('vaccine')} required minLength={2} maxLength={120} placeholder="Charbon symptomatique" />}</Field>
        <Field label="Espèce">{(id) => <select id={id} value={f.species} onChange={set('species')}><option value="">Toutes</option>{SPECIES_LIST.map((s: Species) => <option key={s} value={s}>{SPECIES[s].label}</option>)}</select>}</Field>
        <Field label="Zone">{(id) => <select id={id} value={f.zoneId} onChange={set('zoneId')}><option value="">Tout le pays</option>{zones.data?.items.map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}</select>}</Field>
        <Field label="Début">{(id) => <input id={id} type="date" value={f.startsOn} onChange={set('startsOn')} required />}</Field>
        <Field label="Fin">{(id) => <input id={id} type="date" value={f.endsOn} min={f.startsOn} onChange={set('endsOn')} required />}</Field>
        <Field label="Note (facultatif)">{(id) => <textarea id={id} value={f.note} onChange={set('note')} maxLength={500} rows={2} />}</Field>
        <button type="submit" className="btn pri" disabled={busy}>Lancer la campagne</button>
      </form>
    </Card>
  );
}

function CampaignPage({ id }: { id: string }) {
  const { user } = useAuth();
  const q = useQuery(() => api.get<CampaignDetail>(`/campaigns/${id}`), [id]);
  const { busy, run } = useAction();
  if (q.loading && !q.data) return <Spinner />;
  if (q.error && !q.data) return <ErrorBox error={q.error} retry={q.reload} />;
  const c = q.data!;
  const close = async () => { if (confirm('Clôturer cette campagne ? Le taux final est conservé.') && (await run(() => api.patch(`/campaigns/${id}/close`, {}), 'Campagne clôturée'))) q.reload(); };
  return (
    <>
      <PageHead title={c.title} sub={`Vaccin « ${c.vaccine} » · ${target(c)} · ${date(c.startsOn)} → ${date(c.endsOn)}`}>
        {user!.role === 'autorite' && c.status === 'active' && <button type="button" className="btn" disabled={busy} onClick={() => void close()}>Clôturer</button>}
        <Link to="/campagnes" className="btn">Toutes les campagnes</Link>
      </PageHead>
      {c.note && <div className="banner info">{c.note}</div>}
      <Card title="Couverture">
        <p><b className="big">{c.coverage.rate} %</b> <span className="mute">· {c.coverage.done} vacciné(s) sur {c.coverage.eligible} tête(s) concernée(s)</span></p>
        <Bar rate={c.coverage.rate} label="Couverture" />
      </Card>
      {c.byZone.length > 1 && (
        <Card title="Par zone">
          <ul className="rows">{c.byZone.map((z) => <li key={z.zone} className="row col"><div><b>{z.zone}</b> <span className="mute">{z.done}/{z.eligible} · {z.rate} %</span></div><Bar rate={z.rate} label={z.zone} /></li>)}</ul>
        </Card>
      )}
      {c.mine && (
        <Card title={`Mes animaux concernés (${c.mine.done}/${c.mine.eligible} vaccinés)`}>
          {c.mine.pending.length === 0 ? <Empty icon="check" title="Tout est à jour">Tous vos animaux concernés sont vaccinés.</Empty> : (
            <ul className="rows">{c.mine.pending.map((a) => <li key={a.id}><Link to={`/animaux/${a.id}`} className="row"><div><b>{a.name}</b> <span className="mono mute">{a.code}</span>{a.qty ? <span className="mute"> · {a.qty} têtes</span> : null}</div><Badge tone="amber">À vacciner</Badge></Link></li>)}</ul>
          )}
        </Card>
      )}
    </>
  );
}
