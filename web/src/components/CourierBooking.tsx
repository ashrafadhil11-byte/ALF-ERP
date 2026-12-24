// "Book with courier" for a shipment — SMSA and DHL (with DHL's own prices); Aramex shows as not connected yet. Managers and head office only
// (the server checks it too). Open it from anywhere with openCourier(awb); <CourierHost /> sits in AppFrame. Data: /api/courier
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Modal } from './Modal';
import { Icon } from './Icon';
import { api } from '../lib/api';
import { session } from '../lib/session';
import { toast } from '../lib/toast';

type Courier = { id: string; name: string; state: 'live' | 'test' | 'off' | 'soon'; note: string; services?: { code: string; name: string }[]; quotes?: boolean; reasons?: { code: string; name: string }[] };
type Quote = { code: string; name: string; price: number | null; currency: string | null; arrives: string | null };
type Label = { awb: string; name?: string; pdf: string };
type Row = { id: number; name: string; test: boolean; status: 'pending' | 'unknown' | 'booked'; courier_awb?: string | null; pieces: string[]; currency?: string; cost?: number | null; error?: string | null; at: string; by?: string };
type Form = { name: string; phone: string; address: string; city: string; postal_code: string; contents: string; value: number | string };
type Data = { shipment: { awb: string; dest_city?: string; dest_country?: string; weight: number; pieces: number; currency: string; charged: number | null; blocked: string | null; declare?: boolean; sizes?: (number | string)[][] }; form: Form; couriers: Courier[]; current: Row | null };

export const canBookCourier = () => ['super_admin', 'head_office', 'branch_manager'].includes(String(session.role()));
export const openCourier = (awb: string) => window.dispatchEvent(new CustomEvent('alf:courier', { detail: awb }));

const day = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short' });
/** every country, by its English name (the browser knows them) */
let countryList: [string, string][] | null = null;
function countries() {
    if (countryList) return countryList;
    const names = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' }), AZ = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', out: [string, string][] = [];
    const notCountries = ['EU', 'EZ', 'UN', 'ZZ', 'XA', 'XB', 'QO'];
    for (const a of AZ) for (const b of AZ) { const n = names.of(a + b); if (n && !notCountries.includes(a + b) && !out.some(x => x[1] === n)) out.push([a + b, n]); }
    return (countryList = out.sort((x, y) => x[1].localeCompare(y[1])));
}

export function CourierHost() {
    const [awb, setAwb] = useState<string | null>(null);
    useEffect(() => {
        const on = (e: Event) => { const a = (e as CustomEvent<string>).detail; if (a) setAwb(a); };
        window.addEventListener('alf:courier', on);
        return () => window.removeEventListener('alf:courier', on);
    }, []);
    return awb ? <CourierBooking awb={awb} onClose={() => setAwb(null)} /> : null;
}

/** the courier's label (a PDF) in its own tab, ready to print */
function openPdf(w: Window, base64: string) {
    const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
    w.location.href = url;
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function CourierBooking({ awb, onClose }: { awb: string; onClose: () => void }) {
    const [d, setD] = useState<Data | null>(null);
    const [loadErr, setLoadErr] = useState('');
    const [err, setErr] = useState('');
    const [f, setF] = useState<Form | null>(null);
    const [pick, setPick] = useState('');
    const [cost, setCost] = useState('');
    const [service, setService] = useState('');
    const [sizes, setSizes] = useState<(number | string)[][]>([]);
    const [quotes, setQuotes] = useState<Quote[] | null>(null);
    const [origin, setOrigin] = useState('');
    const [reason, setReason] = useState('');
    const [asking, setAsking] = useState(false);
    const [busy, setBusy] = useState(false);

    const load = useCallback(async () => {
        try {
            const r = await api<Data>(`/api/courier?awb=${encodeURIComponent(awb)}`);
            setD(r); setF(x => x || r.form); setSizes(x => x.length ? x : r.shipment.sizes || []); setPick(p => p || r.couriers.find(c => c.state === 'live' || c.state === 'test')?.id || '');
        } catch (e) { setLoadErr((e as Error).message); }
    }, [awb]);
    useEffect(() => { load(); }, [load]);

    const post = (body: Record<string, unknown>) => api<any>('/api/courier', { method: 'POST', body });
    const chosen = d?.couriers.find(c => c.id === pick);
    const s = d?.shipment;
    const services = chosen?.services || [];
    const live = chosen?.state === 'live';
    const profit = s?.charged != null && +cost > 0 ? s.charged - +cost : null;

    // a price belongs to one address, value and set of sizes: when any of them changes, ask again
    const forget = () => { setQuotes(null); if (chosen?.quotes) { setService(''); setCost(''); } };
    async function askPrices() {
        if (asking || !f || !chosen) return;
        setAsking(true); setErr(''); forget();
        try { setQuotes((await post({ action: 'quote', awb, courier: chosen.id, receiver: { city: f.city, postal_code: f.postal_code }, value: f.value, sizes })).quotes); }
        catch (e) { setErr((e as Error).message); }
        finally { setAsking(false); }
    }
    const take = (q: Quote) => { setService(q.code); setCost(q.price != null && q.currency === s?.currency ? String(q.price) : ''); setErr(''); };

    async function book(e: FormEvent) {
        e.preventDefault();
        if (busy || !f || !chosen) return;
        setBusy(true); setErr('');
        try {
            const { contents, value, ...receiver } = f;
            const r = await post({ action: 'book', awb, courier: chosen.id, service, receiver, contents, value, cost: live ? cost : '', ...(chosen.quotes ? { sizes, origin, reason } : {}) });
            if (r.unknown) setErr(r.error);
            else { toast(true, `${r.test ? 'Test booking made' : 'Booked'} with ${chosen.name}: ${r.courier_awb}`); (r.warnings || []).forEach((w: string) => toast(false, w)); }
            await load();
        } catch (e2) { setErr((e2 as Error).message); }
        finally { setBusy(false); }
    }

    const field = (k: keyof Form, label: string, props: Record<string, unknown> = {}) => <div className={k === 'address' || k === 'contents' ? 'sm:col-span-2' : ''}>
        <label className="ui-label" htmlFor={`cb_${k}`}>{label} <span className="req">*</span></label>
        <input id={`cb_${k}`} className="field" value={f?.[k] ?? ''} onChange={e => { setF(x => x && ({ ...x, [k]: e.target.value })); setErr(''); if (k === 'city' || k === 'value') forget(); }} {...props} /></div>;

    const head = <div className="flex justify-between items-start pb-3 border-b border-gray-100 gap-4">
        <div className="min-w-0"><h3 id="cbTitle" className="text-lg font-extrabold">Book with courier</h3>
            <p className="text-xs text-gray-400 mt-0.5 truncate">{`${awb}${s ? ` · ${[s.dest_city, s.dest_country].filter(Boolean).join(', ')}` : ''}`}</p></div>
        <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}><Icon name="x" /></button>
    </div>;

    let body: ReactNode;
    if (loadErr) body = <p className="text-sm text-[#D55C48] py-6">{loadErr}</p>;
    else if (!d || !s || !f) body = <div className="h-56 animate-pulse bg-[#F8F8FA] rounded-2xl mt-4" />;
    else if (d.current) body = <Current row={d.current} message={err} post={post} reload={async () => { setErr(''); await load(); }} />;
    else body = <form onSubmit={book} noValidate className="pt-4 space-y-5">
        {s.blocked && <p role="alert" data-courier-blocked className="rounded-2xl bg-[#FFF5F3] text-[#B4432F] text-sm font-bold px-4 py-3">{s.blocked}</p>}
        <div><span className="ui-label">Courier</span>
            <div role="radiogroup" aria-label="Courier" className="space-y-2">{d.couriers.map(c => {
                const ready = c.state === 'live' || c.state === 'test';
                return <button key={c.id} type="button" role="radio" aria-checked={pick === c.id} disabled={!ready} data-courier={c.id} onClick={() => { if (c.id === pick) return; setPick(c.id); setService(''); setCost(''); setQuotes(null); setErr(''); }}
                    className={`w-full flex items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-left min-h-[56px] ${pick === c.id ? 'border-[#E86D58] ring-1 ring-inset ring-[#E86D58]' : 'border-gray-200'} ${ready ? '' : 'bg-[#F8F8FA] cursor-not-allowed'}`}>
                    <span className={`text-sm font-extrabold ${ready ? '' : 'text-gray-500'}`}>{c.name}</span>
                    <span className={`text-xs font-bold text-right ${c.state === 'live' ? 'text-emerald-700' : 'text-gray-500'}`}>{c.note}</span></button>;
            })}</div>
            {!chosen && <p className="text-xs text-gray-500 mt-2">No courier is switched on for booking. The super admin does this in Integrations.</p>}</div>
        {chosen && !chosen.quotes && <div><label className="ui-label" htmlFor="cb_service">Service <span className="req">*</span></label>
            <select id="cb_service" className="field" value={service} onChange={e => { setService(e.target.value); setErr(''); }}>
                <option value="">Choose the service</option>{services.map(x => <option key={x.code} value={x.code}>{x.name}</option>)}</select></div>}
        <div><p className="ui-label">Receiver</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {field('name', 'Name', { maxLength: 150 })}{field('phone', 'Phone with country code', { type: 'tel', maxLength: 30 })}
                {field('address', 'Address', { maxLength: 200 })}
                {field('city', 'City', { maxLength: 50 })}
                <div><label className="ui-label" htmlFor="cb_postal_code">Postal code</label>
                    <input id="cb_postal_code" className="field" autoCapitalize="characters" maxLength={12} value={f.postal_code} onChange={e => { setF({ ...f, postal_code: e.target.value }); setErr(''); forget(); }} /></div>
            </div></div>
        <div className="grid grid-cols-2 gap-2.5" id="cbWeight">
            <div className="rounded-2xl bg-[#F8F8FA] p-3"><p className="text-xs font-bold text-gray-500">Real weight</p><p className="font-extrabold tabular-nums">{`${s.weight} kg`}</p></div>
            <div className="rounded-2xl bg-[#F8F8FA] p-3"><p className="text-xs font-bold text-gray-500">Boxes</p><p className="font-extrabold tabular-nums">{s.pieces}</p></div>
        </div>
        <div><p className="ui-label">Customs</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">{field('contents', 'What is inside', { maxLength: 200 })}{field('value', `Value of the goods (${s.currency})`, { type: 'number', min: 0, step: '0.001', inputMode: 'decimal' })}</div></div>
        {chosen?.quotes && s.declare && <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div><label className="ui-label" htmlFor="cb_origin">Goods were made in <span className="req">*</span></label>
                <select id="cb_origin" className="field" value={origin} onChange={e => { setOrigin(e.target.value); setErr(''); }}><option value="">Choose the country</option>{countries().map(([c, n]) => <option key={c} value={c}>{n}</option>)}</select></div>
            <div><label className="ui-label" htmlFor="cb_reason">Why is it being sent <span className="req">*</span></label>
                <select id="cb_reason" className="field" value={reason} onChange={e => { setReason(e.target.value); setErr(''); }}><option value="">Choose the reason</option>{(chosen.reasons || []).map(x => <option key={x.code} value={x.code}>{x.name}</option>)}</select></div>
        </div>}
        {chosen?.quotes && <fieldset id="cbSizes"><legend className="ui-label">Size of each box (cm) <span className="req">*</span></legend>
            <div className="space-y-2">{sizes.map((x, i) => <div key={i} className="grid grid-cols-[3.5rem_1fr_1fr_1fr] items-center gap-2">
                <span className="text-xs font-bold text-gray-500">{`Box ${i + 1}`}</span>
                {['Length', 'Width', 'Height'].map((n, k) => <input key={n} className="field" type="number" min="1" max="300" step="0.1" inputMode="decimal" placeholder={n} aria-label={`Box ${i + 1} ${n.toLowerCase()} in cm`} data-size={`${i}-${k}`} value={x[k] ?? ''}
                    onChange={e => { const v = e.target.value; setSizes(all => all.map((y, j) => j === i ? y.map((z, m) => m === k ? v : z) : y)); setErr(''); forget(); }} />)}</div>)}</div>
            <p className="text-xs text-gray-500 mt-1">{`${chosen.name} charges a large, light box by its size.`}</p></fieldset>}
        {chosen?.quotes && <div id="cbQuotes"><p className="ui-label">Service <span className="req">*</span></p>
            {quotes && <div role="radiogroup" aria-label="Service" className="space-y-2 mb-2">{quotes.map(q => <button key={q.code} type="button" role="radio" aria-checked={service === q.code} data-quote={q.code} onClick={() => take(q)}
                className={`w-full flex items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-left min-h-[56px] ${service === q.code ? 'border-[#E86D58] ring-1 ring-inset ring-[#E86D58]' : 'border-gray-200'}`}>
                <span className="min-w-0"><span className="block text-sm font-extrabold">{q.name}</span>{q.arrives && <span className="block text-xs text-gray-500">{`Arrives about ${day(q.arrives)}`}</span>}</span>
                <span className="text-sm font-extrabold tabular-nums text-right whitespace-nowrap">{q.price != null ? `${q.currency} ${q.price.toFixed(3)}` : 'No price given'}</span></button>)}</div>}
            <button type="button" id="cbPrices" className="btn btn-light" disabled={asking || Boolean(s.blocked)} onClick={askPrices}><Icon name="search" />{asking ? 'Asking…' : `${quotes ? 'Ask again for' : 'See'} ${chosen.name} prices`}</button>
            {quotes && <p className="text-xs text-gray-500 mt-1">{`${chosen.name}'s estimate for your account. Their final bill can differ.`}</p>}</div>}
        {live && <div><label className="ui-label" htmlFor="cb_cost">{`What the courier charges you (${s.currency})`}</label>
            <input id="cb_cost" className="field" type="number" min="0" step="0.001" inputMode="decimal" value={cost} onChange={e => { setCost(e.target.value); setErr(''); }} aria-describedby="cbCostNote" />
            <p id="cbCostNote" className="text-xs text-gray-500 mt-1">{profit != null ? `Customer's bill ${s.currency} ${s.charged!.toFixed(3)} · ${profit >= 0 ? 'profit' : 'loss'} ${s.currency} ${Math.abs(profit).toFixed(3)}` : 'Saved as a bill you owe the courier. You can also add it later.'}</p></div>}
        {err && <p role="alert" id="cbError" className="rounded-2xl bg-[#FFF5F3] text-[#B4432F] text-sm font-bold px-4 py-3">{err}</p>}
        <div className="flex flex-wrap justify-end gap-2 pt-3 border-t border-gray-100">
            <button type="button" className="btn btn-light" onClick={onClose}>Close</button>
            <button type="submit" id="cbBook" className="btn btn-coral" disabled={busy || !chosen || Boolean(s.blocked)}><Icon name="truck" />{busy ? 'Booking…' : chosen ? `${live ? 'Book' : 'Test booking'} with ${chosen.name}` : 'Book'}</button>
        </div>
    </form>;
    // everything under the title in ONE block, so it scrolls as one (ui.css)
    return <Modal id="courierBooking" open onClose={onClose} panelClassName="max-w-xl" labelledBy="cbTitle">{head}<div>{body}</div></Modal>;
}

/** the shipment's courier booking: confirmed (labels, cost, cancel), in progress, or not answered (check first) */
function Current({ row, message, post, reload }: { row: Row; message: string; post: (b: Record<string, unknown>) => Promise<any>; reload: () => Promise<void> }) {
    const [labels, setLabels] = useState<Label[] | null>(null);
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState('');
    const [number, setNumber] = useState('');
    const [cost, setCost] = useState('');
    const [cancelling, setCancelling] = useState(false);
    const [reason, setReason] = useState('');
    const [told, setTold] = useState(false);
    const [found, setFound] = useState('');
    const run = async (fn: () => Promise<void>) => {
        if (busy) return;
        setBusy(true); setErr('');
        try { await fn(); } catch (e) { setErr((e as Error).message); }
        setBusy(false);
    };
    const save = (body: Record<string, unknown>, done: string) => run(async () => {
        const r = await post({ id: row.id, ...body });
        toast(true, done); (r.warnings || []).forEach((w: string) => toast(false, w));
        if (r.bill_kept) toast(false, `Bill ${r.bill_kept} is already paid, so it was kept. Ask the courier for the money back.`);
        await reload();
    });
    const print = () => {
        const w = window.open('', '_blank');           // opened by the tap itself, or the browser blocks it
        run(async () => {
            try {
                if (!w) throw new Error('Allow pop-ups to print.');
                const l = labels || (await api<{ labels: Label[] }>(`/api/courier?labels=${row.id}`)).labels;
                setLabels(l);
                openPdf(w, l[0].pdf);
            } catch (e) { w?.close(); throw e; }
        });
    };
    const problem = err && <p role="alert" className="rounded-2xl bg-[#FFF5F3] text-[#B4432F] text-sm font-bold px-4 py-3">{err}</p>;

    if (row.status === 'pending') return <div className="py-6 space-y-4"><p className="text-sm font-bold">{`${row.by || 'Someone'} is booking this with ${row.name} now.`}</p><button type="button" className="btn btn-light" onClick={() => run(reload)}>Check again</button></div>;
    if (row.status === 'unknown') return <div className="pt-4 space-y-4" data-courier-unknown>
        <div role="alert" className="rounded-2xl bg-amber-50 text-amber-900 px-4 py-3"><p className="text-sm font-extrabold">{`${row.name} did not confirm this booking`}</p>
            <p className="text-sm mt-1">{message || `They may have made it anyway. Ask ${row.name}, then tell the system what they said. It can't be booked again until then.`}</p>
            {!message && row.error && <p className="text-xs mt-1">{row.error}</p>}</div>
        <div><label className="ui-label" htmlFor="cbNumber">{`They made it: enter the ${row.name} AWB`}</label>
            <div className="flex gap-2"><input id="cbNumber" className="field flex-1" value={number} maxLength={40} onChange={e => setNumber(e.target.value)} />
                <button type="button" className="btn btn-coral" disabled={busy || !number.trim()} onClick={() => save({ action: 'resolve', booked: true, courier_awb: number }, 'Courier booking saved.')}>Save</button></div></div>
        <button type="button" id="cbFind" className="btn btn-light mr-2" disabled={busy} onClick={() => run(async () => {
            const r = await post({ action: 'find', id: row.id });
            if (r.courier_awb) { setNumber(r.courier_awb); setFound(`${row.name} has it as ${r.courier_awb}. Press Save to keep it.`); }
            else setFound(`${row.name} does not show it yet. It can still appear later, so ask them before you book again.`);
        })}><Icon name="search" />{`Look it up at ${row.name}`}</button>
        <button type="button" id="cbNotBooked" className="btn btn-light" disabled={busy} onClick={() => save({ action: 'resolve', booked: false }, 'You can book it again now.')}>They did not make it</button>
        {found && <p role="status" id="cbFound" className="text-sm font-semibold text-gray-700">{found}</p>}
        {problem}
    </div>;

    const line = (k: string, v: ReactNode) => <div className="flex items-center justify-between gap-3 py-2.5 border-t border-gray-100 text-sm"><span className="text-gray-500">{k}</span><span className="font-bold text-right">{v}</span></div>;
    return <div className="pt-4 space-y-4" data-courier-booked>
        <div className="rounded-2xl bg-emerald-50 text-emerald-900 px-4 py-4 text-center"><p className="text-sm font-extrabold">{`${row.test ? 'Test booking' : 'Booked'} with ${row.name}`}</p>
            <p id="cbAwb" className="text-xl font-extrabold tabular-nums mt-1 break-all">{row.courier_awb}</p>
            {row.test && <p className="text-xs mt-1">Nothing was really sent, and the shipment did not change.</p>}</div>
        <div>
            {row.pieces.length > 1 && line('Box numbers', row.pieces.join(', '))}
            {!row.test && line('Tracking', 'Updates by itself')}
            {!row.test && row.cost != null && line(`You owe ${row.name}`, `${row.currency} ${(+row.cost).toFixed(3)}`)}
            {line('Booked by', `${row.by || '—'} · ${new Date(row.at).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}`)}
        </div>
        {!row.test && row.cost == null && <div><label className="ui-label" htmlFor="cbCostLater">{`What the courier charges you (${row.currency})`}</label>
            <div className="flex gap-2"><input id="cbCostLater" className="field flex-1" type="number" min="0" step="0.001" inputMode="decimal" value={cost} onChange={e => setCost(e.target.value)} />
                <button type="button" className="btn btn-light" disabled={busy || !(+cost > 0)} onClick={() => save({ action: 'cost', cost }, 'Courier cost saved.')}>Save cost</button></div></div>}
        <div className="flex flex-wrap gap-2">
            <button type="button" id="cbPrint" className="btn btn-coral" disabled={busy} onClick={print}><Icon name="clipboard" />{labels && labels.length > 1 ? labels[0].name || 'Label 1' : 'Print labels'}</button>
            {labels?.slice(1).map((l, i) => <button key={i} type="button" className="btn btn-light" onClick={() => { const w = window.open('', '_blank'); if (w) openPdf(w, l.pdf); else toast(false, 'Allow pop-ups to print.'); }}>{l.name || `Label ${i + 2}`}</button>)}
            {!cancelling && <button type="button" id="cbCancel" className="btn btn-light" onClick={() => setCancelling(true)}>Cancel courier booking</button>}
        </div>
        {cancelling && <div className="rounded-2xl border border-gray-200 p-4 space-y-3">
            <div><label className="ui-label" htmlFor="cbReason">Why is it cancelled? <span className="req">*</span></label><input id="cbReason" className="field" maxLength={200} value={reason} onChange={e => setReason(e.target.value)} /></div>
            {!row.test && <><p className="text-sm text-gray-600">{`${row.name} can't be cancelled from here. Contact them first, then confirm it below.`}</p>
                <label className="flex items-center gap-2 text-sm font-semibold min-h-[44px]"><input type="checkbox" id="cbTold" className="w-5 h-5" checked={told} onChange={e => setTold(e.target.checked)} />{`${row.name} has cancelled it`}</label></>}
            <div className="flex flex-wrap gap-2"><button type="button" id="cbCancelYes" className="btn btn-danger" disabled={busy || reason.trim().length < 3 || (!row.test && !told)} onClick={() => save({ action: 'cancel', reason, with_courier: told }, 'Courier booking cancelled.')}>{busy ? 'Cancelling…' : 'Cancel the booking'}</button>
                <button type="button" className="btn btn-light" onClick={() => setCancelling(false)}>Keep it</button></div></div>}
        {problem}
    </div>;
}
