// The shipment card (details, tracking timeline, delivery & POD) as a drawer over any page.
// The Shipments page adds its own (WhatsApp, and edit, sync, cancel, delete under More); everywhere else More has
// "Open in Shipments". Looks: shipmentCard.css (sc-…); panel, tabs and timeline: ui.css (sx-…). <ShipmentPeek /> (in AppFrame) opens it for any shipment link on any page.
import { Fragment, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Icon } from './Icon';
import { PageLink } from './PageLink';
import { openCartons } from './Cartons';
import { openPrintMenu } from './PrintBooking';
import { useSignOnline } from './SignOnline';
import { api } from '../lib/api';
import { openPacking } from './PackingList';
import { openPayment, received, type Money } from './PaymentDialog';
import { closeMenu, openMenu } from './RowMenu';
import { useLive } from '../lib/live';
import { toast } from '../lib/toast';
import { enablePush, pushState } from '../lib/push';
import type { IconName } from '../lib/icons';
import { KIND_NAME } from '../lib/loadModes';
import { loadNumber, money as amount, plural, type Load } from '../lib/shipmentRows';
import './shipmentCard.css';

export const STAGE_ICONS: IconName[] = ['box', 'clipboard', 'truck', 'warehouse', 'stamp', 'plane', 'building', 'truck', 'boxCheck'];
export const SX_STEPS: [string, IconName][] = [['Booked', 'clipboard'], ['Origin', 'warehouse'], ['In-transit', 'plane'], ['Last Mile', 'truck'], ['Delivered', 'boxCheck']];
export const sxStep = (stage: number) => stage >= 8 ? 4 : stage === 7 ? 3 : stage >= 5 ? 2 : stage >= 3 ? 1 : 0;
export const fmtDate = (iso: string | undefined | null, opts: Intl.DateTimeFormatOptions) => (iso ? new Date(iso).toLocaleString('en-GB', opts) : '—');
export const vars = (o: Record<string, string | number>) => o as CSSProperties;

export type DrawerActions = (b: any, ctx: { cancelled: boolean }) => { whatsapp?: () => void; more: ReactNode };
type Packed = { item: string; qty?: number | null };
/** ["Clothes 12", "Milk 4"]: the same item in several boxes is added up */
export function packedText(items: Packed[]): string[] {
    const m = new Map<string, number>();
    for (const i of items) m.set(i.item, (m.get(i.item) || 0) + (Number(i.qty) || 0));
    return [...m].map(([item, qty]) => (qty ? `${item} ${qty}` : item));
}

/** a long address: two lines, and all of it after a tap */
function Long({ text }: { text: string }) {
    const [all, setAll] = useState(false);
    if (text.length < 60) return <>{text}</>;
    return <button type="button" className="sc-long" aria-expanded={all} onClick={() => setAll(!all)}><span className={all ? '' : 'line-clamp-2'}>{text}</span><em>{all ? 'Show less' : 'Show all'}</em></button>;
}

/** awb = the shipment shown (null = closed); bump `version` to load it again after a change */
export function ShipmentDrawer({ awb, version = 0, onClose, actions }: { awb: string | null; version?: number; onClose: () => void; actions?: DrawerActions }) {
    const statusQ = useQuery({ queryKey: ['statuses'], queryFn: () => api<{ statuses: any[] }>('/api/status'), staleTime: 300_000, enabled: Boolean(awb) });
    const statusInfo = useRef<Record<string, any>>({});
    statusInfo.current = Object.fromEntries((statusQ.data?.statuses || []).map((s: any) => [s.code, s]));
    const drawerOpen = Boolean(awb);
    const sign = useSignOnline(awb || '');
    const [card, setCard] = useState<{ state: 'loading' } | { state: 'error'; msg: string } | { state: 'ok'; b: any; events: any[]; money?: Money | null }>({ state: 'loading' });
    const [watching, setWatching] = useState(false);
    const [watchBusy, setWatchBusy] = useState(false);
    // Notify me: every update of this shipment comes to my bell — and as a phone / desktop alert when they are on
    async function toggleWatch(a: string) {
        const on = !watching;
        setWatchBusy(true);
        try {
            // turning it on is a tap: the moment the browser lets us ask for alerts on this device
            let alerts = await pushState().catch(() => 'unsupported' as const);
            if (on && alerts === 'off') alerts = await enablePush().catch(() => 'off' as const);
            await api('/api/bookings', { method: 'POST', body: { action: 'watch', awb: a, on } });
            setWatching(on);
            toast(true, !on ? `You will no longer be notified about ${a}.`
                : alerts === 'on' ? `You will be notified of every update on ${a}, also on this device.`
                : alerts === 'denied' ? `Updates on ${a} will be in your bell. Alerts are blocked in this browser's settings.`
                : alerts === 'needs-install' ? `Updates on ${a} will be in your bell. For phone alerts, add the app to your Home Screen.`
                : `You will be notified of every update on ${a} in your bell.`);
        } catch (e) { toast(false, (e as Error).message); }
        setWatchBusy(false);
    }
    const [cardTab, setCardTab] = useState<'info' | 'track' | 'pod'>('info');
    const [pod, setPod] = useState<{ b: any; list: any[] } | null>(null);
    const [copied, setCopied] = useState(false);
    const drawerSeq = useRef(0);
    async function openDrawer(a: string) {
        const mine = ++drawerSeq.current;
        setCard({ state: 'loading' }); setCardTab('info'); setPod(null); setCopied(false);
        try {
            const { booking, events, money, pieces, packed, loads, watching: w } = await api('/api/bookings?awb=' + encodeURIComponent(a));
            if (mine !== drawerSeq.current) return;
            setCard({ state: 'ok', b: { ...booking, _pieces: pieces || [], _packed: packed || [], _loads: loads }, events, money }); setWatching(Boolean(w));
            loadPod(booking, mine);
        } catch (e) { if (mine === drawerSeq.current) setCard({ state: 'error', msg: (e as Error).message }); }
    }
    async function loadPod(b: any, mine: number) {
        let l: any[] = [];
        try { l = (await api('/api/delivery?awb=' + encodeURIComponent(b.awb))).deliveries || []; } catch { return; }
        if (!l.length && !b.reviewed_at) return;
        if (mine === drawerSeq.current) setPod({ b, list: l });
    }
    function closeDrawer() { closeMenu(); onClose(); }
    useLive(async () => {
        if (!awb) return;
        try { const { booking, events, money, pieces, packed, loads } = await api('/api/bookings?awb=' + encodeURIComponent(awb)); setCard(c => c.state === 'ok' && c.b.awb === booking.awb ? { state: 'ok', b: { ...booking, _pieces: pieces || [], _packed: packed || [], _loads: loads }, events, money } : c); } catch { /* keep what is shown */ }
    });
    // open / reload when the shipment (or the reload counter) changes
    useEffect(() => {
        if (!awb) { document.body.style.overflow = ''; return; }
        document.body.style.overflow = 'hidden';
        openDrawer(awb);
        return () => { document.body.style.overflow = ''; };
    }, [awb, version]);   // eslint-disable-line react-hooks/exhaustive-deps
    useEffect(() => {
        if (!awb) return;
        const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') closeDrawer(); };
        document.addEventListener('keydown', esc);
        return () => document.removeEventListener('keydown', esc);
    }, [awb]);   // eslint-disable-line react-hooks/exhaustive-deps
    const printPod = () => {
        if (!pod) return;
        const { b, list: l } = pod; const d = l.filter(x => x.status === 'delivered').pop(); if (!d) return;
        const w = window.open('', '_blank'); if (!w) return toast(false, 'Allow pop-ups to print.');
        const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
        const row = (k: string, v: string) => `<tr><td>${k}</td><td>${v}</td></tr>`;
        w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>POD ${esc(b.awb)}</title>
                <style>body{font-family:Arial,sans-serif;margin:32px;color:#111}h1{font-size:20px;margin:0}table{border-collapse:collapse;width:100%;margin:16px 0}td{border:1px solid #ddd;padding:8px;font-size:13px;vertical-align:top}td:first-child{width:35%;font-weight:bold;background:#f7f7f7}img{max-width:46%;max-height:260px;border:1px solid #ddd;margin-right:12px}</style></head><body>
                <h1>Proof of Delivery — Al-Farha Cargo</h1><p style="color:#666;font-size:12px">Printed ${esc(new Date().toLocaleString())}</p><table>
                ${row('AWB', esc(b.awb))}${row('Shipper', esc(b.shipper || ''))}
                ${row('Consignee', `${esc(b.consignee || '')}<br>${esc(b.consignee_address || [b.dest_city, b.dest_country].filter(Boolean).join(', '))}`)}
                ${row('Pieces / weight', `${esc(b.pieces ?? '')} / ${esc(b.weight ?? '')} kg`)}
                ${row('Delivered', `${esc(new Date(d.completed_at).toLocaleString())} — attempt ${d.attempt}`)}
                ${row('Delivered by', esc(d.mode === 'collection' ? 'Collected at branch' : d.driver_name || d.agent_name || ''))}
                ${row('Received by', `${esc(d.received_by || '')}${d.receiver_relation ? ' (' + esc(d.receiver_relation) + ')' : ''}${d.receiver_id_no ? '<br>ID: ' + esc(d.receiver_id_no) : ''}`)}
                ${d.notes ? row('Notes', esc(d.notes)) : ''}</table>
                <div>${d.pod_photo_url ? `<img src="${esc(d.pod_photo_url)}" alt="Photo">` : ''}${d.pod_signature_url ? `<img src="${esc(d.pod_signature_url)}" alt="Signature">` : ''}</div></body></html>`);
        w.document.close();
        w.onload = () => setTimeout(() => w.print(), 300);
    };


    /** the boxes no longer share one status, or one box has its own delivery agent */
    const splitBoxes = (b: any) => Array.isArray(b._pieces) && b._pieces.length > 1
        && (new Set(b._pieces.map((x: any) => x.status_code)).size > 1 || b._pieces.some((x: any) => x.delivery_agent));
    function renderCard(b: any, events: any[], money?: Money | null) {
        const sea = /sea/i.test(b.package_type || '');
        const st = statusInfo.current[b.current_status_code] || {};
        const exception = Boolean(st.is_exception);
        const cancelled = b.current_status_code === 'CANCELLED';
        const step = sxStep(Math.min(8, b.current_stage || 1));
        const eventIcon = (e: any): { name: IconName; tone: string } => {
            const s = statusInfo.current[e.status_code];
            if (!s) return { name: e.source === 'carrier_api' ? 'globe' : 'edit', tone: 'bg-gray-100 text-gray-500' };
            if (s.is_exception) return { name: 'alert', tone: 'bg-coral-50 text-coral-600' };
            if (s.stage >= 8) return { name: 'boxCheck', tone: 'bg-emerald-50 text-emerald-600' };
            return { name: STAGE_ICONS[s.stage] || 'box', tone: 'bg-[#111827] text-white' };
        };
        let lastDay = '';
        const timeline = events.map((e, i) => {
            const dayS = fmtDate(e.event_at, { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
            const header = dayS !== lastDay ? <li className="sx-day">{dayS}</li> : null;
            lastDay = dayS;
            const ic = eventIcon(e);
            return <Fragment key={i}>{header}<li className={`sx-ev ${i === 0 ? 'latest' : ''}`} style={vars({ '--d': Math.min(i, 8) })}>
                <span className={`sx-ev-dot ${ic.tone}`}><Icon name={ic.name} cls="w-3.5 h-3.5" /></span>
                <div className="flex flex-wrap items-baseline justify-between gap-x-3"><p className="text-[13px] font-extrabold">{e.status}</p><span className="text-[11px] font-bold text-gray-400 tabular-nums">{fmtDate(e.event_at, { hour: '2-digit', minute: '2-digit' })}</span></div>
                <p className="text-[11px] text-gray-400 mt-0.5 flex flex-wrap gap-x-3">{e.location && <span className="inline-flex items-center gap-1"><Icon name="pin" cls="w-3 h-3" />{e.location}</span>}<span className="inline-flex items-center gap-1"><Icon name={e.source === 'carrier_api' ? 'globe' : 'user'} cls="w-3 h-3" />{e.created_by_name || e.source}</span></p>
                {e.remark && <p className="text-xs text-gray-600 mt-2 bg-[#F8F8FA] rounded-xl px-3 py-2">{e.remark}</p>}</li></Fragment>;
        });
        const tabs: ['info' | 'track' | 'pod', boolean][] = [['info', true], ['track', true], ['pod', !!pod]];
        const visible = tabs.filter(t => t[1]).map(t => t[0]);
        const tabI = visible.indexOf(cardTab);
        const tabBtn = (t: 'info' | 'track' | 'pod', label: ReactNode) => <button type="button" role="tab" className={`sx-tab${cardTab === t ? ' on' : ''}${t === 'pod' && !pod ? ' hidden' : ''}`} data-tab={t} aria-selected={cardTab === t} onClick={() => setCardTab(t)}>{label}</button>;
        const when = (v: string) => fmtDate(v, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
        const who = (d: any) => d.mode === 'collection' ? 'Collected at branch' : d.mode === 'agent' ? `${d.agent_name}${d.agent_ref ? ' · ' + d.agent_ref : ''}` : d.driver_name;

        const inv = money?.invoice;
        const loads: Load[] | null = Array.isArray(b._loads) ? b._loads : null;
        const packed = packedText(b._packed || []);
        const boxCount = b._pieces?.length || +b.pieces || (Array.isArray(b.boxes) ? b.boxes.length : 0);
        const kg = b.chargeable_weight ?? b.weight;
        const last = events[0];
        const statusTone = cancelled ? 'off' : exception ? 'bad' : step === 4 ? 'ok' : '';
        const kv = (label: string, value: ReactNode, extra?: Record<string, string>) => <div className="sc-kv" {...extra}><span>{label}</span><b>{value}</b></div>;
        const end = (city: string, country: string, name: string, cls = '') => <div className={`sc-end ${cls}`}><p className={`sc-city${(city || '').length > 12 ? ' long' : ''}`} title={city}>{city || country || '—'}</p><p className="sc-name" title={name}>{name || '—'}</p>{city && country && <p className="sc-sub">{country}</p>}</div>;
        // the top keeps one line each; what may not fit there is written out in Details
        const full = (label: string, name = '', city = '') => (name || '').length > 16 || (city || '').length > 16 ? kv(label, <>{name}<small>{city}</small></>) : null;
        const call = (phone: string, who: string) => phone ? <a href={`tel:${phone}`} className="sc-call" aria-label={`Call the ${who}, ${phone}`}><Icon name="phone" cls="w-4 h-4" />{phone}</a> : <span />;
        const agent = (name?: string, no?: string) => [name, no].filter(Boolean).join(', ');
        const quick = (icon: IconName, label: string, onClick: (e: React.MouseEvent<HTMLButtonElement>) => void, menu = false) => <button type="button" className="sc-q" onClick={onClick} {...(menu ? { 'aria-haspopup': 'menu' as const, 'data-menu-root': '' } : {})}><Icon name={icon} cls="w-5 h-5" /><span>{label}</span></button>;
        const own = actions?.(b, { cancelled });
        const awbQ = `?awb=${encodeURIComponent(b.awb)}`;
        // a load of this shipment: opens it (another branch's load shows its number only)
        const loadRow = (l: Load) => {
            const { prefix, rest } = loadNumber(l);
            const inside = <><span>{KIND_NAME[l.kind] || 'Load'}</span><b>{prefix ? `${prefix} ${rest}` : rest}</b>{Boolean(l.pieces?.length) && <small>{`${l.pieces!.length === 1 ? 'Box' : 'Boxes'} ${l.pieces!.join(', ')}`}</small>}</>;
            return l.can_open ? <PageLink key={l.id} page="consolidation.html" search={`?tab=mawb&load=${l.id}`} className="sc-load" title={`Open ${l.mawb}`} onClick={closeDrawer}>{inside}<Icon name="arrowRight" cls="w-[18px] h-[18px]" /></PageLink>
                : <div key={l.id} className="sc-load">{inside}</div>;
        };

        return <>
            <div className="sx-scroll pretty-scroll sc-card">
                <div className="sc-bar">
                    <p>{`${sea ? 'Sea' : 'Air'} shipment`}</p>
                    <button type="button" id="watchBtn" className={`sc-round${watching ? ' on' : ''}`} aria-pressed={watching} disabled={watchBusy} onClick={() => toggleWatch(b.awb)} aria-label={watching ? 'Notifying you' : 'Notify me'}
                        title={watching ? 'You get every update of this shipment. Tap to stop.' : 'Notify me: every update of this shipment in your bell and as a phone alert'}><Icon name="bell" cls="w-5 h-5" /></button>
                    <button type="button" id="printBtn" className="sc-round" onClick={() => openPrintMenu(b.awb)} aria-label="Print" title="Print: booking cum invoice, box labels, receipt"><Icon name="clipboard" cls="w-5 h-5" /></button>
                    <button type="button" onClick={closeDrawer} aria-label="Close" className="sc-round sx-close"><Icon name="x" cls="w-5 h-5" /></button>
                </div>
                <div className="sc-dark">
                    <h3 className="sc-awb"><span>{b.awb}</span><button type="button" className={`sx-copy${copied ? ' ok' : ''}`} data-copy={b.awb} title="Copy AWB" aria-label="Copy AWB"
                        onClick={() => { navigator.clipboard?.writeText(b.awb); setCopied(true); setTimeout(() => setCopied(false), 1400); }}><Icon name={copied ? 'check' : 'copy'} cls="w-[18px] h-[18px]" /></button></h3>
                    <p className={`sc-status ${statusTone}`}>{(exception || cancelled) && <Icon name="alert" cls="w-[18px] h-[18px]" />}{b.current_status || 'New'}</p>
                    <p className="sc-sub">{[fmtDate(last?.event_at || b.updated_at, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }), last?.location].filter(Boolean).join(', ')}</p>
                    <div className="sc-ends">
                        {end(b.origin_city, b.origin_country, b.shipper)}
                        <svg className="sc-to" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7" /></svg>
                        {end(b.dest_city, b.dest_country, b.consignee, 'to')}
                    </div>
                    {(b.shipper_phone || b.consignee_phone) && <div className="sc-calls">{call(b.shipper_phone, 'sender')}{call(b.consignee_phone, 'receiver')}</div>}
                </div>
                <section className="sc-way">
                    {loads && loads.map(loadRow)}
                    {loads && !loads.length && !cancelled && <div className="sc-load none" data-no-load><b>{step < 2 ? 'Not in a load yet' : 'Sent without a load'}</b>
                        {step < 2 && <PageLink page="consolidation.html" search={`?tab=mawb&add=${encodeURIComponent(b.awb)}`} onClick={closeDrawer}>Add to a load<Icon name="arrowRight" cls="w-4 h-4" /></PageLink>}</div>}
                    <ol className="sc-steps" aria-label="Shipment progress">{SX_STEPS.map(([name, icon], i) => {
                        const cls = i < step || (i === step && step === 4) ? 'done' : i === step ? (exception || cancelled ? 'alert' : 'now') : '';
                        return <li key={i} className={cls} aria-current={i === step ? 'step' : undefined}><span><Icon name={cls === 'alert' ? 'alert' : icon} cls="w-[17px] h-[17px]" /></span>{name}</li>;
                    })}</ol>
                </section>
                <div className="sc-tabs">
                    <div className="sx-tabs" role="tablist" style={vars({ '--n': pod ? 3 : 2, '--i': tabI })}>
                        <span className="sx-tab-ind"></span>
                        {tabBtn('info', 'Details')}
                        {tabBtn('track', <>{'Tracking '}<span className="sx-count">{events.length}</span></>)}
                        {tabBtn('pod', 'Delivery')}
                    </div>
                </div>
                <div className="sc-panes">
                    <div className={`sx-pane${cardTab === 'info' ? '' : ' hidden'}`} data-pane="info">
                        <section className="sc-sec" data-payment data-pay-status={money?.status || 'none'}>
                            {inv ? <>
                                {kv(`Payment, ${inv.invoice_no}`, `${inv.currency} ${amount(inv.total, inv.currency)}`)}
                                {(inv.balance > 0.0005 || !!inv.discount) && kv('Paid', `${inv.currency} ${amount(received(inv), inv.currency)}`)}
                                {!!inv.discount && kv('Discount', `${inv.currency} ${amount(inv.discount, inv.currency)}`)}
                                {inv.balance > 0.0005 ? <div className="sc-kv due"><span>To collect</span><b>{`${inv.currency} ${amount(inv.balance, inv.currency)}`}</b></div>
                                    : <div className="sc-kv full"><span>{inv.discount ? 'Nothing left to pay' : 'Paid in full'}</span><b><Icon name="check" cls="w-5 h-5" /></b></div>}
                            </> : kv('Payment', 'No charge yet')}
                            {b.amount != null && (!inv || Math.abs(+b.amount - inv.total) > 0.0005) && kv('Charge', b.amount)}
                            {b.amount == null && b.declared_value != null && kv('Declared value', b.declared_value)}
                        </section>
                        <section className="sc-sec">
                            <div className="sc-kv head"><span>{[boxCount ? plural(boxCount, 'box', 'boxes') : '', b.package_type].filter(Boolean).join(', ') || 'Boxes'}</span><b>{kg != null ? `${kg} kg` : '—'}</b></div>
                            {/* boxes moving separately: each box with its own status and its own delivery agent / docket */}
                            {splitBoxes(b) ? <ul id="sxBoxes" className="sc-split" data-split-boxes>{b._pieces.map((x: any) => {
                                const name = x.delivery_agent || (x.status_code === 'ASSIGNED_DELIVERY_AGENT' || x.status_code === 'OUT_FOR_DELIVERY' ? b.delivery_agent : null);
                                const docket = x.delivery_agent ? x.delivery_docket : name ? b.delivery_docket : null;
                                return <li key={x.piece_no}><i>{x.piece_no}</i>
                                    <div className="min-w-0"><b>{x.status || x.status_code || '—'}</b>
                                        {name && <p>{agent(name, docket)}</p>}
                                        {x.carrier_piece_id && <p className="break-all">{`${b.carrier ? String(b.carrier).toUpperCase() : 'Carrier'} piece ${x.carrier_piece_id}`}</p>}</div>
                                    <span>{+x.weight > 0 ? `${+x.weight} kg` : ''}</span></li>;
                            })}</ul>
                            /* each box and its own weight (counter booking, or Al-Farha Online's box list) */
                            : Array.isArray(b.boxes) && b.boxes.some((x: any) => +x?.weight > 0) && <ul id="sxBoxes" className="sc-boxes">{b.boxes.map((x: any, i: number) => <li key={i}><i>{i + 1}</i>{+x?.weight > 0 ? `${+x.weight} kg` : '—'}</li>)}</ul>}
                            {packed.length > 0 && <button type="button" className="sc-packed" onClick={() => openPacking(b.awb)} title="Open the packing list">{packed.slice(0, 6).join(', ')}{packed.length > 6 && <b>{` and ${packed.length - 6} more`}</b>}</button>}
                        </section>
                        <section className="sc-sec sc-info">
                            {kv('Signature', <span className={`sc-sign ${sign.label?.tone || ''}`}>{sign.label?.title || 'Not signed online'}{sign.label?.sub && <small>{sign.label.sub}</small>}</span>, { 'data-esign': '' })}
                            {(b.fwd_docket || b.fwd_agent || (step < 4 && !cancelled)) && kv('Forwarding agent', agent(b.fwd_agent, b.fwd_docket) || 'Not chosen yet')}
                            {(b.fwd_docket || b.fwd_agent || b.delivery_docket || b.delivery_agent) && <p className={`sc-note${b.carrier_error ? ' bad' : ''}`}>{b.carrier_error || (b.carrier === 'manual' ? 'Status updated by hand' : b.carrier === 'ask' ? 'New agent, tracking not chosen yet' : b.carrier_synced_at ? `Synced ${fmtDate(b.carrier_synced_at, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : b.fwd_docket || b.fwd_agent ? 'Not synced yet' : 'Tracked by carrier sync')}</p>}
                            {(b.delivery_docket || b.delivery_agent || (step < 4 && !cancelled)) && kv('Delivery agent', agent(b.delivery_agent, b.delivery_docket) || 'Not chosen yet', { 'data-delivery-agent': '' })}
                            {full('Sender', b.shipper, b.origin_city)}
                            {full('Receiver', b.consignee, b.dest_city)}
                            {b.consignee_address && kv('Address', <Long key={b.awb} text={b.consignee_address} />)}
                            {kv('Booked', fmtDate(b.booked_at, { day: 'numeric', month: 'short', year: 'numeric' }))}
                            {b.service_type && kv('Service', b.service_type)}
                            {kv('Branch', [b.branch_code, b.intake_mode === 'pickup' ? 'Pickup' : 'Drop-off'].filter(Boolean).join(', '))}
                            {kv('Source', b.source === 'alfarhaonline' ? `Al-Farha Online ${b.external_ref || ''}`.trim() : 'Manual entry')}
                        </section>
                    </div>
                    <div className={`sx-pane${cardTab === 'track' ? '' : ' hidden'}`} data-pane="track">
                        <ol className="sx-timeline">{timeline.length ? timeline : <li className="text-xs text-gray-400 py-6 text-center">No events yet.</li>}</ol>
                    </div>
                    <div className={`sx-pane${cardTab === 'pod' ? '' : ' hidden'}`} data-pane="pod"><div id="podBox">
                        {pod && <div className="space-y-3">
                            <div className="flex items-center justify-between"><span className="sd-label">{'Delivery & proof of delivery'}</span>
                                {pod.list.some(d => d.status === 'delivered') && <button type="button" className="btn btn-light btn-sm" onClick={printPod}><Icon name="clipboard" cls="w-3.5 h-3.5" />Print proof of delivery</button>}</div>
                            {pod.b.reviewed_at && <div className="flex items-center gap-2 bg-amber-50 rounded-2xl px-4 py-3"><span className="text-amber-500 font-extrabold">{'★'.repeat(pod.b.review_rating || 0)}</span><span className="text-gray-300 font-extrabold">{'★'.repeat(5 - (pod.b.review_rating || 0))}</span><span className="text-xs text-gray-600">{pod.b.review_comment || 'Customer review'}</span></div>}
                            {pod.list.slice().reverse().map((d, i) => (
                                <div key={i} className="border border-gray-100 rounded-2xl p-4">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                        <p className="text-xs font-extrabold">{`Attempt ${d.attempt} · ${who(d) || '—'}`}</p>
                                        {d.status === 'delivered' ? <span className="pill-tag pill-green">Delivered</span> : d.status === 'failed' ? <span className="pill-tag pill-coral">Failed</span> : <span className="pill-tag pill-dark">Out for delivery</span>}
                                    </div>
                                    <p className="text-[11px] text-gray-500 mt-1">{d.status === 'delivered'
                                        ? <>{'Received by '}<b>{d.received_by}</b>{`${d.receiver_relation ? ' (' + d.receiver_relation + ')' : ''}${d.receiver_id_no ? ' · ID ' + d.receiver_id_no : ''}${d.completed_at ? ' · ' + when(d.completed_at) : ''}${d.completed_by_name ? ' · by ' + d.completed_by_name : ''}`}</>
                                        : `${d.failure_reason ? d.failure_reason : 'Sent ' + when(d.assigned_at)}${d.completed_at ? ' · ' + when(d.completed_at) : ''}${d.completed_by_name ? ' · by ' + d.completed_by_name : ''}`}</p>
                                    {d.notes && <p className="text-xs text-gray-600 mt-1.5 bg-[#F8F8FA] rounded-xl px-3 py-2">{d.notes}</p>}
                                    {(d.pod_photo_url || d.pod_signature_url) && <div className="flex gap-2 mt-3">
                                        {d.pod_photo_url && <a href={d.pod_photo_url} target="_blank" rel="noopener"><img src={d.pod_photo_url} alt="POD photo" className="w-24 h-24 object-cover rounded-xl border border-gray-100" /></a>}
                                        {d.pod_signature_url && <a href={d.pod_signature_url} target="_blank" rel="noopener"><img src={d.pod_signature_url} alt="Signature" className="w-40 h-24 object-contain rounded-xl border border-gray-100 bg-white" /></a>}
                                    </div>}
                                    {d.lat && <a className="inline-flex items-center gap-1 text-[11px] font-bold text-gray-500 mt-2 hover:text-coral-600" target="_blank" rel="noopener" href={`https://www.google.com/maps?q=${d.lat},${d.lng}`}><Icon name="pin" cls="w-3 h-3" />Delivery location</a>}
                                </div>))}
                        </div>}
                    </div></div>
                </div>
            </div>

            <footer className="sc-foot">
                <div>
                    {own?.whatsapp && quick('message', 'WhatsApp', own.whatsapp)}
                    {money?.status !== 'paid' && quick('cash', 'Payment', () => openPayment(b.awb))}
                    {quick('box', 'Packing', () => openPacking(b.awb))}
                    {quick(sign.signed && sign.e?.state === 'signed' ? 'check' : 'edit', sign.e?.state === 'signed' ? 'Signed' : 'Signature', e => sign.e?.state === 'signed' ? sign.view() : openMenu(e.currentTarget, <>
                        <p className="sc-menu">{sign.label ? <><b>{sign.label.title}</b>{sign.label.sub}</> : <><b>Customer not here?</b>The shipper signs on their own phone.</>}</p>
                        <button type="button" onClick={sign.send}><Icon name="message" />{sign.label ? ' Send again on WhatsApp' : ' Send for signature'}</button>
                        <button type="button" onClick={sign.copy}><Icon name="copy" />{' Copy signing link'}</button>
                        {sign.signed && <button type="button" onClick={sign.view}><Icon name="eye" />{' View old signature'}</button>}
                    </>), sign.e?.state !== 'signed')}
                    {b.source === 'alfarhaonline' && inv && quick('layers', 'Cartons', () => openCartons(b.awb))}
                    {quick('more', 'More', e => openMenu(e.currentTarget, own?.more || <PageLink page="shipments.html" search={awbQ} data-peek="off"><Icon name="box" />{' Open in Shipments'}</PageLink>), true)}
                </div>
                <PageLink page="status-update.html" search={awbQ} className="sc-update">Update status</PageLink>
            </footer>
            {sign.proof}
        </>;
    }

    return <>
        <div id="drawer" className={`sx-modal${drawerOpen ? ' open' : ''}`} onClick={e => { if (e.target === e.currentTarget) closeDrawer(); }}>
            <div id="drawerBody" className="sx-panel" role="dialog" aria-modal="true" aria-label="Shipment details">
                {drawerOpen && (card.state === 'loading'
                    ? <div className="flex flex-col items-center justify-center gap-3 h-72 text-xs font-bold text-gray-300"><span className="w-10 h-10 rounded-full border-4 border-gray-100 border-t-coral-500 animate-spin"></span>Loading shipment…</div>
                    : card.state === 'error'
                        ? <div className="p-8"><p className="text-xs text-coral-600">{card.msg}</p><button type="button" className="btn btn-light btn-sm mt-4" onClick={closeDrawer}>Close</button></div>
                        : renderCard(card.b, card.events, card.money))}
            </div>
        </div>
    </>;
}

/** Opens the shipment drawer for any link to /app/shipments?awb=… on any page (and window event 'alf:shipment'). */
export function ShipmentPeek() {
    const [awb, setAwb] = useState<string | null>(null);
    const [version, setVersion] = useState(0);
    useEffect(() => {
        const open = (a: string) => { setAwb(a); setVersion(v => v + 1); };
        const click = (e: MouseEvent) => {
            if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
            const a = (e.target as HTMLElement | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
            if (!a || a.target === '_blank' || a.dataset.peek === 'off') return;
            const url = new URL(a.href, location.href);
            const awbQ = url.searchParams.get('awb');
            if (url.origin !== location.origin || url.pathname.replace(/\/$/, '') !== '/app/shipments' || !awbQ) return;
            e.preventDefault(); e.stopPropagation();       // before the in-app link moves to the Shipments page
            open(awbQ);
        };
        const ev = (e: Event) => { const a = (e as CustomEvent<string>).detail; if (a) open(a); };
        document.addEventListener('click', click, true);   // capture: runs before React's own link handling
        window.addEventListener('alf:shipment', ev);
        return () => { document.removeEventListener('click', click, true); window.removeEventListener('alf:shipment', ev); };
    }, []);
    return <ShipmentDrawer awb={awb} version={version} onClose={() => setAwb(null)} />;
}

/** open the shipment drawer from code */
export const openShipment = (awb: string) => window.dispatchEvent(new CustomEvent('alf:shipment', { detail: awb }));
