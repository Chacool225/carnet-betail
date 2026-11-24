// Mode simple, côté éleveur : alertes, historique, marché, scanner, notifications et envois en grosses cartes, avec image, couleur et voix.
// Règles communes : un picto par ligne, une couleur de gravité, un haut-parleur par carte, le titre de l'écran lu à l'ouverture.
// Les textes venus des données (titres d'alertes, libellés) sont en français : ils sont lus par la voix française ; dans une autre langue,
// c'est une phrase enregistrée (clé say.*) qui est lue à la place.
import { useEffect, useState, type ReactNode } from 'react';
import { api, photoSrc, qs } from '../api/client';
import { flushQueue, queue } from '../api/offline';
import type { Alert, AnimalCard, AppNotification, HistoryCategory, HistoryEntry, MarketItem, Page } from '../api/types';
import { useLang, playPhrase } from '../i18n';
import { PICTO } from '../lib/picto';
import { Link, navigate } from '../lib/router';
import { SPECIES, SPECIES_LIST, STATUS, fcfa } from '../lib/format';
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
  const { t } = useLang();
  const ago = useAgo();
  const q = useQuery(() => api.get<Page<Alert>>(`/alerts${qs({ handled: 'false', limit: 20 })}`), []);
  const items = q.data?.items ?? [];
  return (
    <>
      <Head k="say.alerts.page" />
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
  const { t } = useLang();
  const ago = useAgo();
  const [cat, setCat] = useState<HistoryCategory | ''>('');
  const q = useQuery(() => api.get<Page<HistoryEntry>>(`/me/history${qs({ category: cat, limit: 30 })}`), [cat]);
  const items = q.data?.items ?? [];
  return (
    <>
      <Head k="say.history.page" />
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
  const { t } = useLang();
  const [sp, setSp] = useState<MarketItem['species'] | ''>('');
  const q = useQuery(() => api.get<Page<MarketItem>>(`/market${qs({ species: sp, limit: 20 })}`), [sp]);
  const items = q.data?.items ?? [];
  return (
    <>
      <Head k="say.market.page" />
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
    } catch (e) { setErr(e); }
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
  const { t } = useLang();
  const ago = useAgo();
  const q = useQuery(() => api.get<Page<AppNotification> & { unread: number }>(`/me/notifications${qs({ limit: 20 })}`), []);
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
      <Head k="say.notif.page" />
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
