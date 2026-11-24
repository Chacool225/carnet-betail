// Mode simple, côté éleveur : alertes, historique, marché, scanner, notifications et envois en grosses cartes, avec image, couleur et voix.
// Règles communes : un picto par ligne, une couleur de gravité, un haut-parleur par carte, le titre de l'écran lu à l'ouverture.
// Les textes venus des données (titres d'alertes, libellés) sont en français : ils sont lus par la voix française ; dans une autre langue,
// c'est une phrase enregistrée (clé say.*) qui est lue à la place.
import { useEffect, useState, type ReactNode } from 'react';
import { NetworkError, api, cachedGet, photoSrc, qs } from '../api/client';
import { PATHS, findCachedAnimal } from '../api/prefetch';
import { flushQueue, queue } from '../api/offline';
import type { Alert, Animal, AnimalCard, AppNotification, Case, HealthSummary, HistoryCategory, HistoryEntry, MarketItem, MarketSheet, Page, PurchaseRequest } from '../api/types';
import { useLang, playPhrase } from '../i18n';
import { PICTO } from '../lib/picto';
import { Link, navigate } from '../lib/router';
import { SPECIES, SPECIES_LIST, STATUS, fcfa, unitPriceFor, unitsLabel } from '../lib/format';
import { Counter, Wizard, sayDone } from '../ui/simple';
import { NegotiationModal } from './negotiation';
import { OfflineCard } from '../ui/offline';
import { comfort, speakText } from '../lib/voice';
import { useAuth } from '../ui/auth';
import { Icon, PageHead, Spinner, ErrorBox, Speak, useAction, useAutoSpeak, useQuery, useToast } from '../ui/kit';
import { CameraScanner, parseCode } from './scan';

/** Vrai si l'écran doit s'afficher en mode simple : un éleveur qui a activé le mode simple. */
export function useSimple(): boolean {
  const { user } = useAuth();
  return !!user && user.role === 'eleveur' && !!user.prefs.simple;
}

const TONE_OF = { haute: 'red', moyenne: 'amber', basse: 'blue' } as const;

/** Haut-parleur d'une donnée écrite en français : voix française si la langue est le français, sinon la phrase enregistrée `fallbackKey`. */
function SpeakData({ text, fallbackKey }: { text: string; fallbackKey: string }) {
  const { lang, t } = useLang();
  return (
    <button type="button" className="icon-btn speak sspeak" aria-label={`${t('common.listen')} : ${text}`} onClick={(e) => {
      e.preventDefault(); e.stopPropagation();
      if (lang === 'fr') speakText(text); else playPhrase(lang, fallbackKey, t(fallbackKey));
    }}><Icon name="speaker" size={20} /></button>
  );
}

/** « Aujourd'hui », « Hier », « Il y a 3 jours », puis la date. */
function useAgo() {
  const { t } = useLang();
  return (iso: string): string => {
    const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
    if (days <= 0) return t('simple.today');
    if (days === 1) return t('simple.yesterday');
    if (days < 14) return t('simple.daysAgo', { n: days });
    return new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long' }).format(new Date(iso));
  };
}

function SCard({ tone = 'grey', picto, title, sub, to, voice, children }: { tone?: 'red' | 'amber' | 'blue' | 'green' | 'grey'; picto: ReactNode; title: string; sub?: string; to?: string; voice?: ReactNode; children?: ReactNode }) {
  const body = (
    <>
      <span className="big" aria-hidden="true">{picto}</span>
      <span className="grow"><b>{title}</b>{sub && <><br /><span className="mute">{sub}</span></>}{children}</span>
    </>
  );
  return (
    <li className={`scard ${tone}`}>
      {to ? <Link to={to} className="sclink">{body}</Link> : <div className="sclink">{body}</div>}
      {voice}
    </li>
  );
}

function Done({ picto = PICTO.yes, k }: { picto?: string; k: string }) {
  const { t } = useLang();
  return <div className="sdone" role="status"><span className="big" aria-hidden="true">{picto}</span><b>{t(k)}</b><Speak k={k} text="" /></div>;
}

function Stale({ at }: { at?: string }) {
  const { t } = useLang();
  return at ? <div className="banner off" role="status">🕒 {t('simple.savedOn', { d: new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }).format(new Date(at)) })}</div> : null;
}

function Head({ k, children }: { k: string; children?: ReactNode }) {
  const { t } = useLang();
  useAutoSpeak(comfort().autoVoice, k);
  return <PageHead title={t(k)}><Speak k={k} text="" />{children}</PageHead>;
}

function Chips<T extends string>({ value, onChange, items }: { value: T | ''; onChange: (v: T | '') => void; items: { v: T | ''; picto: string; label: string }[] }) {
  return (
    <div className="chips schips" role="group">
      {items.map((i) => (
        <button key={i.v} type="button" className={`chip${value === i.v ? ' on' : ''}`} aria-pressed={value === i.v} onClick={() => onChange(i.v)}>
          <span aria-hidden="true">{i.picto}</span> {i.label}
        </button>
      ))}
    </div>
  );
}

// ---------- Alertes ----------
const ALERT_PICTO = { vol: PICTO.theft, sanitaire: PICTO.sick, anomalie: '⚠️' } as const;

export function SimpleAlerts() {
  const { user } = useAuth();
  const { t } = useLang();
  const ago = useAgo();
  const q = useQuery(() => cachedGet<Page<Alert>>(PATHS.alertsSimple, user!.id), [], { cached: true });
  const items = q.data?.items ?? [];
  return (
    <>
      <Head k="say.alerts.page" /><Stale at={q.stale} />
      {q.loading && !q.data ? <Spinner /> : q.error && !q.data ? <ErrorBox error={q.error} retry={q.reload} /> : !items.length ? <Done k="say.alerts.none" /> : (
        <ul className="scards">
          {items.map((a) => (
            <SCard key={a.id} tone={TONE_OF[a.severity]} picto={ALERT_PICTO[a.kind]} title={a.title} sub={`${a.zone?.name ?? ''}${a.zone ? ' · ' : ''}${ago(a.createdOn)}`}
              to={a.animal ? `/animaux/${a.animal.id}` : undefined}
              voice={<SpeakData text={`${t(`say.alert.${a.kind}`)}. ${a.title}. ${a.zone?.name ?? ''}`} fallbackKey={`say.alert.${a.kind}`} />}>
              {a.animal && <><br /><span className="chip-inline">{a.animal.name}</span></>}
            </SCard>
          ))}
        </ul>
      )}
    </>
  );
}

// ---------- Historique ----------
const CAT_PICTO: Record<HistoryCategory, string> = { animal: PICTO.animals, sante: '💉', mouvement: '🔁', acces: '🔑', marche: PICTO.market, alerte: PICTO.alerts, compte: '👤' };
const CAT_TONE: Record<HistoryCategory, 'red' | 'amber' | 'blue' | 'green' | 'grey'> = { animal: 'green', sante: 'blue', mouvement: 'amber', acces: 'grey', marche: 'blue', alerte: 'red', compte: 'grey' };

export function SimpleHistory() {
  const { user } = useAuth();
  const { t } = useLang();
  const ago = useAgo();
  const [cat, setCat] = useState<HistoryCategory | ''>('');
  const q = useQuery(() => cachedGet<Page<HistoryEntry>>(`/me/history${qs({ category: cat, limit: 30 })}`, user!.id), [cat], { cached: true });
  const items = q.data?.items ?? [];
  return (
    <>
      <Head k="say.history.page" /><Stale at={q.stale} />
      <Chips value={cat} onChange={setCat} items={[
        { v: '', picto: '📋', label: t('simple.all') }, { v: 'animal', picto: PICTO.animals, label: t('simple.cat.animal') },
        { v: 'sante', picto: '💉', label: t('simple.cat.sante') }, { v: 'marche', picto: PICTO.market, label: t('simple.cat.marche') },
      ]} />
      {q.loading && !q.data ? <Spinner /> : q.error && !q.data ? <ErrorBox error={q.error} retry={q.reload} /> : !items.length ? <Done picto="📭" k="say.history.empty" /> : (
        <ul className="scards">
          {items.map((e) => (
            <SCard key={e.id} tone={CAT_TONE[e.category]} picto={CAT_PICTO[e.category]} title={e.label} sub={`${ago(e.at)}${e.animal ? ` · ${e.animal.name}` : ''}`}
              to={e.animal ? `/animaux/${e.animal.id}` : undefined} voice={<SpeakData text={`${e.label}. ${ago(e.at)}`} fallbackKey="say.history.item" />} />
          ))}
        </ul>
      )}
    </>
  );
}

// ---------- Marché ----------
export function SimpleMarket() {
  const { user } = useAuth();
  const { t } = useLang();
  const [sp, setSp] = useState<MarketItem['species'] | ''>('');
  const q = useQuery(() => cachedGet<Page<MarketItem>>(`/market${qs({ species: sp, limit: 20 })}`, user!.id), [sp], { cached: true });
  const items = q.data?.items ?? [];
  return (
    <>
      <Head k="say.market.page" /><Stale at={q.stale} />
      <div className="tiles stwo">
        <Link to="/demandes" className="tile"><span className="big" aria-hidden="true">📩</span><b>{t('say.market.requests')}</b><Speak k="say.market.requests" text="" /></Link>
        <Link to="/animaux" className="tile"><span className="big" aria-hidden="true">{PICTO.sale}</span><b>{t('say.market.sell')}</b><Speak k="say.market.sell" text="" /></Link>
      </div>
      <Chips value={sp} onChange={setSp} items={[{ v: '', picto: '📋', label: t('simple.all') }, ...SPECIES_LIST.map((s) => ({ v: s, picto: SPECIES[s].icon, label: SPECIES[s].label }))]} />
      {q.loading && !q.data ? <Spinner /> : q.error && !q.data ? <ErrorBox error={q.error} retry={q.reload} /> : !items.length ? <Done picto="🛒" k="say.market.none" /> : (
        <ul className="scards">
          {items.map((m) => (
            <SCard key={m.id} tone="blue" to={`/marche/${m.id}`}
              picto={m.photoUrl && !comfort().lite ? <img className="sthumb" src={photoSrc(m.photoUrl)} alt="" loading="lazy" /> : SPECIES[m.species].icon}
              title={m.name} sub={`${m.zone}`} voice={<SpeakData text={`${m.name}. ${fcfa(m.price)}. ${m.zone}`} fallbackKey="say.market.item" />}>
              <br /><span className="sprice">{fcfa(m.price)}{m.kind === 'lot' ? ' / unité' : ''}</span>
            </SCard>
          ))}
        </ul>
      )}
    </>
  );
}

// ---------- Scanner ----------
export function SimpleScan() {
  const { user } = useAuth();
  const { t, lang } = useLang();
  const toast = useToast();
  const [text, setText] = useState('');
  const [card, setCard] = useState<AnimalCard | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const busy = false;
  useEffect(() => { if (card?.stolen && lang === 'fr') speakText(t('say.scan.stolen')); else if (card?.stolen) playPhrase(lang, 'say.scan.stolen', t('say.scan.stolen')); }, [card?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const search = async (raw: string) => {
    const p = parseCode(raw);
    setErr(null); setCard(null);
    if (!p) { toast(t('say.scan.notfound'), 'err'); playPhrase(lang, 'say.scan.notfound', t('say.scan.notfound')); return; }
    try {
      setCard(await api.get<AnimalCard>(`/animals/lookup?${p.code ? `code=${encodeURIComponent(p.code)}` : `rfid=${encodeURIComponent(p.rfid!)}`}`));
    } catch (e) {
      const c = e instanceof NetworkError ? findCachedAnimal(user!.id, p) : null; // hors-ligne : on cherche dans la liste préparée
      if (c) { setCard(c); toast(t('simple.offlineFound'), 'info'); } else setErr(e);
    }
  };
  return (
    <>
      <Head k="say.scan.page" />
      <div className="scan-big">
        <CameraScanner onCode={(v) => { setText(v); void search(v); }} />
        <form onSubmit={(e) => { e.preventDefault(); void search(text); }} className="inline">
          <input aria-label={t('say.scan.code')} className="mono" value={text} onChange={(e) => setText(e.target.value)} autoCapitalize="characters" autoComplete="off" placeholder="CI-BOV-00001" />
          <button className="btn pri" disabled={busy || !text.trim()}>{PICTO.scan} {t('simple.search')}</button>
        </form>
      </div>
      {err ? <ErrorBox error={err} /> : null}
      {card && (
        <ul className="scards">
          <SCard tone={STATUS[card.status].tone === 'green' ? 'green' : STATUS[card.status].tone === 'red' ? 'red' : 'grey'} picto={SPECIES[card.species].icon} title={card.name} sub={`${card.code} · ${card.zone}`}
            voice={<SpeakData text={`${card.name}. ${STATUS[card.status].label}`} fallbackKey="say.scan.found" />} />
        </ul>
      )}
      {card?.stolen && <div className="banner err sbanner" role="alert"><span aria-hidden="true">{PICTO.theft}</span> <b>{t('say.scan.stolen')}</b> <Speak k="say.scan.stolen" text="" /></div>}
      {card?.access && <Link to={`/animaux/${card.id}`} className="btn pri sread">{t('simple.open')}</Link>}
    </>
  );
}

// ---------- Notifications ----------
export function SimpleNotifications() {
  const { user } = useAuth();
  const { t } = useLang();
  const ago = useAgo();
  const q = useQuery(() => cachedGet<Page<AppNotification> & { unread: number }>(PATHS.notifications, user!.id), [], { cached: true });
  const { run } = useAction();
  const items = q.data?.items ?? [];
  const open = async (n: AppNotification) => {
    if (!n.read) await api.post(`/me/notifications/${n.id}/read`, {}).catch(() => undefined);
    window.dispatchEvent(new Event('notifications:changed'));
    if (n.link) navigate(n.link); else q.reload();
  };
  const all = async () => { await run(() => api.post('/me/notifications/read-all', {}), t('say.queue.done')); window.dispatchEvent(new Event('notifications:changed')); q.reload(); };
  return (
    <>
      <Head k="say.notif.page" /><Stale at={q.stale} />
      {q.loading && !q.data ? <Spinner /> : q.error && !q.data ? <ErrorBox error={q.error} retry={q.reload} /> : !items.length ? <Done picto="📭" k="say.notif.none" /> : (
        <>
          {!!q.data?.unread && <button type="button" className="btn sread" onClick={() => void all()}>{PICTO.yes} {t('say.notif.readAll')}</button>}
          <ul className="scards">
            {items.map((n) => (
              <li key={n.id} className={`scard ${n.read ? 'grey' : 'blue'}`}>
                <button type="button" className="sclink linklike" onClick={() => void open(n)}>
                  <span className="big" aria-hidden="true">{n.read ? '✉️' : '📩'}</span>
                  <span className="grow"><b>{n.title}</b><br /><span className="mute">{ago(n.createdAt)}</span></span>
                </button>
                <SpeakData text={`${n.title}${n.body ? `. ${n.body}` : ''}`} fallbackKey="say.notif.item" />
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

// ---------- Envois en attente ----------
export function SimpleQueue() {
  const { t } = useLang();
  const toast = useToast();
  const [items, setItems] = useState(queue.list());
  const { busy, run } = useAction();
  useEffect(() => queue.subscribe(() => setItems(queue.list())), []);
  const pending = items.filter((o) => o.status === 'pending');
  const rejected = items.filter((o) => o.status === 'rejected');
  const send = async () => {
    const r = await run(() => flushQueue());
    if (r) toast(r.sent ? t('say.queue.done') : t('shell.offline'), r.rejected ? 'err' : 'info');
  };
  return (
    <>
      <Head k="say.queue.page" />
      <OfflineCard simple />
      {!pending.length && !rejected.length ? <Done k="say.queue.done" /> : (
        <>
          {pending.length > 0 && (
            <>
              <div className="sdone wait" role="status"><span className="big" aria-hidden="true">🕒</span><b>{pending.length}</b><span>{t('say.queue.waiting')}</span><Speak k="say.queue.waiting" text="" /></div>
              <button type="button" className="btn pri sread" onClick={() => void send()} disabled={busy}>{PICTO.next} {t('say.queue.send')}</button>
              <ul className="scards">{pending.map((o) => <SCard key={o.clientId} tone="amber" picto="🕒" title={o.label} />)}</ul>
            </>
          )}
          {rejected.length > 0 && (
            <>
              <ul className="scards">{rejected.map((o) => <SCard key={o.clientId} tone="red" picto={PICTO.no} title={o.label} />)}</ul>
              <button type="button" className="btn sread" onClick={() => queue.clearRejected()}>{t('say.queue.clear')}</button>
            </>
          )}
        </>
      )}
    </>
  );
}

// ---------- Petit outil : un bouton qui demande « sûr ? » avec ✔ / ✖ ----------
function ConfirmBtn({ picto, label, onYes, tone = '', disabled }: { picto: string; label: string; onYes: () => void; tone?: string; disabled?: boolean }) {
  const { t } = useLang();
  const [ask, setAsk] = useState(false);
  if (!ask) return <button type="button" className={`btn sread ${tone}`} disabled={disabled} onClick={() => setAsk(true)}>{picto} {label}</button>;
  return (
    <div className="sconfirm" role="group" aria-label={label}>
      <b>{label} ?</b>
      <button type="button" className="sbtn yes" aria-label={t('simple.send')} disabled={disabled} onClick={() => { setAsk(false); onYes(); }}>{PICTO.yes}</button>
      <button type="button" className="sbtn no" aria-label={t('simple.cancel')} onClick={() => setAsk(false)}>{PICTO.no}</button>
    </div>
  );
}

// ---------- Fiche d'un animal ----------
export type AnimalModal = null | 'event' | 'mortalite' | 'case' | 'sale' | 'theft' | 'recovery' | 'listing';

export function SimpleAnimal({ an, summary, openCases, stolen, locked, busy, setModal, onUnlist, onFull }: {
  an: Animal; summary: HealthSummary | undefined; openCases: Case[]; stolen: boolean; locked: boolean; busy: boolean;
  setModal: (m: AnimalModal) => void; onUnlist: () => void; onFull: () => void;
}) {
  const { t } = useLang();
  const ago = useAgo();
  useAutoSpeak(comfort().autoVoice, 'say.animal.page');
  const st = STATUS[an.status];
  const tone = stolen ? 'red' : an.status === 'actif' ? 'green' : 'grey';
  const next = summary?.upcoming[0];
  const due = (iso: string) => { const d = Math.round((new Date(iso).getTime() - Date.now()) / 86_400_000); return d < 0 ? t('simple.lateDays', { n: -d }) : d === 0 ? t('simple.today') : d === 1 ? t('simple.tomorrow') : t('simple.inDays', { n: d }); };
  const tile = (picto: string, key: string, name: AnimalModal, cls = '') => (
    <div className="twrap"><button type="button" className={`tile ${cls}`} onClick={() => setModal(name)}><span className="big" aria-hidden="true">{picto}</span><b>{t(key)}</b></button><Speak k={key} text="" /></div>
  );
  return (
    <>
      <button type="button" className="btn sread" onClick={() => window.history.back()}>{PICTO.back} {t('simple.back')}</button>
      <h1 className="sronly">{an.name}</h1>
      <ul className="scards">
        <SCard tone={tone} picto={an.photos[0] && !comfort().lite ? <img className="sthumb" src={photoSrc(an.photos[0].url)} alt="" /> : SPECIES[an.species].icon} title={an.name}
          sub={`${st.label} · ${an.zone.name}${an.kind === 'lot' ? ` · ${unitsLabel(an.species, an.qty ?? 0)}` : ''}`} voice={<SpeakData text={`${an.name}. ${st.label}`} fallbackKey="say.animal.page" />} />
        {an.status === 'actif' && summary && (
          summary.canSell
            ? <SCard tone="green" picto={PICTO.yes} title={t('say.animal.canSell')} voice={<Speak k="say.animal.canSell" text="" />} />
            : <SCard tone="red" picto={PICTO.no} title={t('say.animal.cannotSell')} sub={summary.withdrawalUntil ? t('simple.until', { d: new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long' }).format(new Date(summary.withdrawalUntil)) }) : undefined} voice={<Speak k="say.animal.cannotSell" text="" />} />
        )}
        {next && <SCard tone={next.overdue ? 'red' : 'blue'} picto="🗓️" title={next.label} sub={due(next.nextDueOn)} voice={<SpeakData text={`${next.label}. ${due(next.nextDueOn)}`} fallbackKey="say.animal.reminder" />} />}
        {openCases.length > 0 && <SCard tone="amber" picto={PICTO.sick} title={openCases.map((c) => c.diseases.join(', ')).join(' · ')} sub={t('say.animal.sick')} voice={<Speak k="say.animal.sick" text="" />} />}
        {an.listing && <SCard tone="blue" picto="🛒" title={fcfa(an.listing.price)} sub={t('say.animal.listed')} voice={<Speak k="say.animal.listed" text="" />} />}
      </ul>
      {stolen && <div className="banner err sbanner" role="alert"><span aria-hidden="true">{PICTO.theft}</span> <b>{t('say.scan.stolen')}</b> <Speak k="say.scan.stolen" text="" /></div>}
      {an.status === 'actif' && !stolen && (
        <div className="tiles">
          {tile(PICTO.sick, 'say.sick', 'case')}
          {tile('💉', 'say.animal.care', 'event')}
          {tile(PICTO.sale, 'say.animal.sold', 'sale')}
          {tile('💀', 'say.animal.dead', 'mortalite')}
          {!locked && (an.listing
            ? <div className="twrap"><button type="button" className="tile" disabled={busy} onClick={onUnlist}><span className="big" aria-hidden="true">🚫</span><b>{t('say.animal.unlist')}</b></button><Speak k="say.animal.unlist" text="" /></div>
            : tile('🛒', 'say.animal.list', 'listing'))}
          {tile(PICTO.theft, 'say.animal.stolen', 'theft', 'danger')}
        </div>
      )}
      {stolen && <div className="tiles">{tile(PICTO.yes, 'say.animal.found', 'recovery')}</div>}
      <button type="button" className="btn sread" onClick={onFull}>{t('simple.moreDetails')}</button>
    </>
  );
}

// ---------- Détail d'une annonce ----------
export function SimpleMarketDetail({ id }: { id: string }) {
  const { t, lang } = useLang();
  const toast = useToast();
  const sheet = useQuery(() => api.get<MarketSheet>(`/market/${id}`), [id]);
  const [ask, setAsk] = useState(false);
  const [step, setStep] = useState(0);
  const [qty, setQty] = useState(1);
  const { busy, run } = useAction();
  useAutoSpeak(comfort().autoVoice, 'say.market.detail');
  if (sheet.loading && !sheet.data) return <Spinner />;
  if (sheet.error || !sheet.data) return <ErrorBox error={sheet.error} retry={sheet.reload} />;
  const m = sheet.data;
  const lot = m.kind === 'lot';
  const unit = unitPriceFor(m, Math.max(qty, 1));
  const send = async () => {
    const r = await run(() => api.post<{ id: string }>(`/market/${m.id}/requests`, { qty: lot ? qty : 1 }));
    if (r) { toast(t('toast.requested'), 'ok'); sayDone(lang, 'toast.requested', t('toast.requested')); setAsk(false); sheet.reload(); navigate('/demandes?tab=envoyees'); }
  };
  const rtone = { en_attente: 'amber', acceptee: 'green', refusee: 'red', annulee: 'grey', conclue: 'blue' } as const;
  return (
    <>
      <button type="button" className="btn sread" onClick={() => window.history.back()}>{PICTO.back} {t('simple.back')}</button>
      <ul className="scards">
        <SCard tone="blue" picto={m.photos[0] && !comfort().lite ? <img className="sthumb" src={photoSrc(m.photos[0].url)} alt="" /> : SPECIES[m.species].icon} title={m.name}
          sub={`${m.zone} · ${m.ownerName}${lot ? ` · ${unitsLabel(m.species, m.availableQty)}` : ''}`} voice={<SpeakData text={`${m.name}. ${fcfa(m.price)}. ${m.zone}`} fallbackKey="say.market.item" />}>
          <br /><span className="sprice">{fcfa(m.price)}{lot ? ' / unité' : ''}</span>
        </SCard>
        {m.health.vaccines.length > 0 && <SCard tone="green" picto="💉" title={m.health.vaccines.map((v) => v.label).join(', ')} sub={t('say.market.vaccines')} voice={<Speak k="say.market.vaccines" text="" />} />}
        {m.health.openCases > 0 && <SCard tone="amber" picto={PICTO.sick} title={t('say.market.sickWarn')} voice={<Speak k="say.market.sickWarn" text="" />} />}
      </ul>
      {m.isMine ? <div className="sdone"><b>{t('say.market.mine')}</b></div>
        : m.myRequest ? <Link to="/demandes?tab=envoyees" className={`scard ${rtone[m.myRequest.status]} sclink`}><span className="big" aria-hidden="true">📩</span><b>{t('say.market.myRequest')}</b></Link>
        : m.availableQty < 1 ? <div className="sdone"><b>{t('say.market.reserved')}</b></div>
        : <button type="button" className="btn pri sread" onClick={() => { setQty(lot ? Math.min(m.availableQty, 1) : 1); setStep(0); setAsk(true); }}>🛒 {t('say.market.buy')}</button>}
      {ask && (
        <Wizard title={`🛒 ${m.name}`} phrases={lot ? ['say.buy.count', 'say.buy.confirm'] : ['say.buy.confirm']} step={step} setStep={setStep} onClose={() => setAsk(false)} busy={busy} onSubmit={() => void send()}>
          {lot && step === 0 ? <Counter value={qty} onChange={setQty} max={m.availableQty} icon={SPECIES[m.species].icon} />
            : <div className="sbig"><span className="sbtn on" aria-label={fcfa(unit * (lot ? qty : 1))}>{lot ? `${qty} × ` : ''}{fcfa(unit)}</span></div>}
        </Wizard>
      )}
    </>
  );
}

// ---------- Demandes d'achat ----------
export function SimpleRequests() {
  const { user } = useAuth();
  const { t } = useLang();
  const toast = useToast();
  const ago = useAgo();
  const [tab, setTab] = useState<'recues' | 'envoyees'>('recues');
  const [open, setOpen] = useState('');
  const { busy, run } = useAction();
  const q = useQuery(() => cachedGet<Page<PurchaseRequest>>(tab === 'recues' ? PATHS.received : PATHS.sent, user!.id), [tab], { cached: true });
  const items = q.data?.items ?? [];
  const seller = tab === 'recues';
  const act = async (id: string, what: string, msg: string) => { const r = await run(() => api.post(`/purchase-requests/${id}/${what}`, {})); if (r !== undefined) { toast(msg, 'ok'); q.reload(); } };
  const unitOf = (r: PurchaseRequest) => r.offeredPrice ?? (r.bulkMinQty != null && r.bulkPrice != null && r.qty >= r.bulkMinQty ? r.bulkPrice : r.listingPrice) ?? 0;
  const accept = async (r: PurchaseRequest) => {
    const p = r.theirs ?? { qty: r.qty, unitPrice: unitOf(r) };
    const res = await run(() => api.post(`/purchase-requests/${r.id}/proposal`, { qty: p.qty, unitPrice: p.unitPrice }));
    if (res !== undefined) { toast(t('say.req.accepted'), 'ok'); q.reload(); }
  };
  const tone = { en_attente: 'amber', acceptee: 'green', refusee: 'red', annulee: 'grey', conclue: 'blue' } as const;
  return (
    <>
      <Head k="say.req.page" /><Stale at={q.stale} />
      <Chips value={tab} onChange={(v) => v && setTab(v)} items={[{ v: 'recues', picto: '📩', label: t('say.req.received') }, { v: 'envoyees', picto: '📤', label: t('say.req.sent') }]} />
      {q.loading && !q.data ? <Spinner /> : q.error && !q.data ? <ErrorBox error={q.error} retry={q.reload} /> : !items.length ? <Done picto="📭" k="say.req.none" /> : (
        <ul className="scards">
          {items.map((r) => {
            const deal = r.agreedQty != null && r.agreedPrice != null ? { qty: r.agreedQty, unit: r.agreedPrice } : r.theirs ? { qty: r.theirs.qty, unit: r.theirs.unitPrice } : { qty: r.qty, unit: unitOf(r) };
            const lot = r.animal.kind === 'lot';
            const line = `${lot ? `${deal.qty} × ` : ''}${fcfa(deal.unit)}`;
            const mineLast = !!r.mine && !!r.theirs && r.mine.qty === r.theirs.qty && r.mine.unitPrice === r.theirs.unitPrice;
            const canAccept = r.status === 'en_attente' && (r.theirs ? !mineLast : seller);
            return (
              <li key={r.id} className={`scard ${tone[r.status]} col`}>
                <div className="sclink">
                  <span className="big" aria-hidden="true">{SPECIES[r.animal.species].icon}</span>
                  <span className="grow"><b>{r.animal.name}</b><br /><span className="mute">{r.other.name} · {ago(r.createdAt)}</span><br /><span className="sprice">{line}</span></span>
                  <SpeakData text={`${r.animal.name}. ${r.other.name}. ${line}`} fallbackKey="say.req.item" />
                </div>
                <div className="sbtns">
                  {canAccept && <button type="button" className="btn pri sread" disabled={busy} onClick={() => void accept(r)}>{PICTO.yes} {t('say.req.accept')}</button>}
                  {r.status === 'en_attente' && !canAccept && <div className="sdone wait"><span className="big" aria-hidden="true">🕒</span><b>{t('say.req.wait')}</b></div>}
                  {r.status === 'en_attente' && (seller ? <ConfirmBtn picto={PICTO.no} label={t('say.req.refuse')} disabled={busy} onYes={() => void act(r.id, 'refuse', t('say.req.refused'))} /> : <ConfirmBtn picto={PICTO.no} label={t('say.req.cancel')} disabled={busy} onYes={() => void act(r.id, 'cancel', t('say.req.cancelled'))} />)}
                  {r.status === 'acceptee' && r.other.phone && <a className="btn pri sread" href={`tel:${r.other.phone}`}>📞 {r.other.phone}</a>}
                  {r.status === 'acceptee' && seller && <ConfirmBtn picto="🤝" label={t('say.req.complete')} disabled={busy} onYes={() => void act(r.id, 'complete', t('say.req.done'))} />}
                  {r.status === 'acceptee' && !seller && <ConfirmBtn picto={PICTO.no} label={t('say.req.cancel')} disabled={busy} onYes={() => void act(r.id, 'cancel', t('say.req.cancelled'))} />}
                  {r.status === 'conclue' && <div className="sdone"><span className="big" aria-hidden="true">{PICTO.yes}</span><b>{t('say.req.done')}</b></div>}
                  <button type="button" className="btn sread" onClick={() => setOpen(r.id)}>💬 {t('say.req.discuss')}</button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {open && <NegotiationModal id={open} onClose={() => setOpen('')} onChanged={q.reload} />}
    </>
  );
}
