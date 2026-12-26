// Scan & Update — same page as admin/status-update.html: scan AWBs into a batch, pick a milestone, update in one go.
// Data: GET /api/status (milestones, saved agents) · GET /api/bookings?awb= · POST /api/status
import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AppFrame } from '../components/frame/AppFrame';
import { Icon } from '../components/Icon';
import { PartyPick, courierOptions } from '../components/fields/PartyPick';
import { PageLink } from '../components/PageLink';
import { ScanInput } from '../components/fields/Scan';
import { api } from '../lib/api';
import { confirm } from '../lib/dialogs';
import { clean } from '../lib/format';
import { pickBoxes } from '../lib/pickBoxes';
import { enqueue, flushQueue, isOffline, removeQueued, useOnline, useScanQueue } from '../lib/scanQueue';
import { beep, toast } from '../lib/toast';
import { usePhone } from '../lib/usePhone';

const STAGES = ['', 'Booking', 'Pickup', 'Origin', 'Export', 'Transit', 'Destination', 'Last Mile', 'Delivered', 'Review'];
const CARRIERS = ['Al-Jazeera Cargo', 'Cargo Track', 'SMSA', 'Aramex', 'DHL', 'Delhivery', 'FedEx', 'UPS', 'India Post', 'Nepal Post'];
type Extra = { id: string; label: string; kind: 'agent' | 'docket' | 'text' };
const EXTRA: Record<string, Extra[]> = {
    agent_docket: [{ id: 'fwd_agent', label: 'Forwarding agent', kind: 'agent' }, { id: 'fwd_docket', label: 'Agent docket no.', kind: 'docket' }],
    delivery_docket: [{ id: 'delivery_agent', label: 'Delivery agent', kind: 'agent' }, { id: 'delivery_docket', label: 'Docket / LR no.', kind: 'docket' }],
    to_branch: [{ id: 'to_branch', label: 'To branch', kind: 'text' }],
    mawb: [{ id: 'mawb', label: 'MAWB number', kind: 'text' }],
    driver: [{ id: 'driver', label: 'Driver', kind: 'text' }]
};
type Status = { code: string; label: string; stage: number; is_exception?: boolean; requires: string[] };
type Item = { awb: string; mawb?: string; consignee?: string; status?: string; error?: string; pieces?: number[] | null; total?: number; docket?: string; offline?: boolean };
const STATUS_CACHE = 'alf_status_list';   // milestones kept on the phone, so a status can be chosen with no signal
type LogLine = { status: string; awbs: string[]; at: string; waiting?: boolean };

export function StatusUpdate() {
    const [params] = useSearchParams();
    const [statuses, setStatuses] = useState<Status[]>([]);
    const [agents, setAgents] = useState<{ name: string }[] | null>(null);
    const batch = useRef<Item[]>([]);
    const [, force] = useState(0);
    const rerender = () => force(n => n + 1);
    const [code, setCode] = useState('');
    const [extra, setExtra] = useState<Record<string, string>>({});
    const [eventAt, setEventAt] = useState('');
    const [locationV, setLocationV] = useState('');
    const [remark, setRemark] = useState('');
    const [paste, setPaste] = useState('');
    const [busy, setBusy] = useState(false);
    const [log, setLog] = useState<LogLine[]>([]);
    const scan = useRef<HTMLInputElement>(null);
    const phone = usePhone();

    const st = statuses.find(s => s.code === code);
    const req = st ? st.requires : [];
    // a status with an agent docket: one docket for all, or (several shipments) each its own
    const docketKey = req.includes('delivery_docket') ? 'delivery_docket' : req.includes('agent_docket') ? 'fwd_docket' : null;
    const [perAwb, setPerAwb] = useState(false);
    const eachDocket = Boolean(docketKey && perAwb && batch.current.filter(b => !b.error).length > 1);
    const extras = req.flatMap(r => EXTRA[r] || []).filter(x => !(eachDocket && x.id === docketKey));
    const ok = batch.current.filter(b => !b.error);

    async function addAwb(raw: string) {
        const awb = clean(raw);
        if (!awb || batch.current.some(b => b.awb === awb)) return;
        const item: Item = { awb };
        batch.current = [item, ...batch.current]; rerender();
        try {
            const { booking } = await api<{ booking: { awb: string; consignee?: string; current_status?: string } }>('/api/bookings?awb=' + encodeURIComponent(awb));
            item.awb = booking.awb; item.consignee = booking.consignee; item.status = booking.current_status;
            beep(true);
            // several boxes: all ticked, staff untick the ones not here
            const pick = await pickBoxes(item.awb, { title: 'Boxes for this update', confirmText: 'Add to batch' });
            if (!pick) { batch.current = batch.current.filter(b => b !== item); rerender(); return; }
            item.pieces = pick.pieces; item.total = pick.total;
        } catch (e) {
            // no signal: keep it; the server checks the AWB when the update goes out
            if (isOffline(e)) { item.offline = true; item.status = ''; beep(true); }
            else if (await addMawb(raw, item)) return;
            else { item.error = (e as Error).message; beep(false); }
        }
        rerender();
    }
    // not a shipment: a MAWB / bag number brings every shipment in that load (only the boxes loaded in it)
    async function addMawb(raw: string, placeholder: Item) {
        let d: { consolidation: { mawb: string }; items: { awb: string; consignee?: string; current_status?: string; boxes_in?: number[] | null; boxes_total?: number }[] };
        try { d = await api('/api/consolidation?mawb=' + encodeURIComponent(raw.trim())); } catch { return false; }
        const mawb = d.consolidation.mawb;
        batch.current = batch.current.filter(b => b !== placeholder);
        if (!d.items.length) { rerender(); toast(false, `MAWB ${mawb} has no shipments in it.`); beep(false); return true; }
        const fresh = d.items.filter(i => !batch.current.some(b => b.awb === i.awb))
            .map(i => ({ awb: i.awb, mawb, consignee: i.consignee, status: i.current_status, pieces: i.boxes_in || null, total: i.boxes_total } as Item));
        batch.current = [...fresh, ...batch.current];
        setExtra(x => (x.mawb ? x : { ...x, mawb }));
        rerender(); beep(true);
        toast(true, `MAWB ${mawb}: ${fresh.length} shipment${fresh.length === 1 ? '' : 's'} added${fresh.length < d.items.length ? ` (${d.items.length - fresh.length} already in the batch)` : ''}.`);
        return true;
    }
    // ticked in All shipments: they come in together, whole (the boxes can still be changed on each one)
    async function addTicked(awbs: string[]) {
        try {
            const got: { awb: string; consignee?: string; current_status?: string; pieces?: number }[] = [];
            for (let i = 0; i < awbs.length; i += 50) got.push(...(await api<{ bookings: typeof got }>('/api/bookings?' + new URLSearchParams({ awbs: awbs.slice(i, i + 50).join(','), for: 'pick' }))).bookings);
            batch.current = awbs.map(awb => { const b = got.find(x => x.awb === awb); return b ? { awb, consignee: b.consignee, status: b.current_status, pieces: null, total: Number(b.pieces) || 1 } : { awb, error: 'Shipment not found.' }; });
            rerender();
        } catch (e) { toast(false, (e as Error).message); }
    }
    const onScan = (e: React.FormEvent) => { e.preventDefault(); const el = scan.current!; const v = el.value; el.value = ''; el.focus(); addAwb(v); };
    const addPasted = async () => { const list = paste.split(/[\s,;]+/).filter(Boolean); setPaste(''); for (const a of list) await addAwb(a); };
    const removeItem = (b: Item) => { batch.current = batch.current.filter(x => x !== b); rerender(); };
    const pickStatus = () => { const el = document.getElementById('statusSelect'); el?.scrollIntoView({ behavior: 'smooth', block: 'center' }); setTimeout(() => el?.focus(), 350); };
    const reBoxes = async (it: Item) => {
        const pick = await pickBoxes(it.awb, { title: 'Boxes for this update', confirmText: 'Save' });
        if (pick) { it.pieces = pick.pieces; rerender(); }
    };

    async function update() {
        const awbs = ok.map(b => b.awb);
        const pieces = Object.fromEntries(ok.filter(b => b.pieces).map(b => [b.awb, b.pieces]));
        const body: Record<string, unknown> = { awbs, pieces, code: st!.code, location: locationV, remark, event_at: eventAt ? new Date(eventAt).toISOString() : undefined };
        extras.forEach(x => { body[x.id] = (extra[x.id] || '').trim(); });
        // everything came from one MAWB: the timeline says which
        const mawbs = [...new Set(ok.map(b => b.mawb))];
        if (!body.mawb && mawbs.length === 1 && mawbs[0]) body.mawb = mawbs[0];
        if (eachDocket) {
            const missing = ok.filter(b => !(b.docket || '').trim()).map(b => b.awb);
            if (missing.length) { toast(false, `Enter the docket number for ${missing.slice(0, 5).join(', ')}${missing.length > 5 ? '…' : ''}`); return; }
            body.dockets = Object.fromEntries(ok.map(b => [b.awb, (b.docket || '').trim()]));
        }
        if (!await confirm({ title: `Set ${awbs.length} shipment(s) to “${st!.label}”?`, message: awbs.slice(0, 12).join(', ') + (awbs.length > 12 ? ` and ${awbs.length - 12} more` : ''), confirmText: 'Update' })) return;
        const keep = () => {
            enqueue(st!.label, awbs, body);
            toast(true, `No signal. ${awbs.length} shipment(s) saved on this phone — they update by themselves when you are back online.`); beep(true);
            setLog(l => [{ status: st!.label, awbs, at: new Date().toLocaleTimeString(), waiting: true }, ...l]);
            batch.current = []; setRemark('');
        };
        if (!navigator.onLine) { keep(); return; }
        setBusy(true);
        try {
            const r = await api<{ updated: number; status: string }>('/api/status', { method: 'POST', body });
            toast(true, `${r.updated} shipment(s) → ${r.status}`); beep(true);
            setLog(l => [{ status: r.status, awbs, at: new Date().toLocaleTimeString() }, ...l]);
            batch.current = []; setRemark('');
        } catch (e) { if (isOffline(e)) keep(); else { toast(false, (e as Error).message); beep(false); } }
        setBusy(false);
    }

    useEffect(() => {
        (async () => {
            try {
                const { statuses: list, agents: ag = [] } = await api<{ statuses: Status[]; agents?: { name: string }[] }>('/api/status');
                setStatuses(list); setAgents(ag);
                try { localStorage.setItem(STATUS_CACHE, JSON.stringify({ statuses: list, agents: ag })); } catch { /* full */ }
            } catch (e) {
                let saved: { statuses?: Status[]; agents?: { name: string }[] } | null = null;
                try { saved = JSON.parse(localStorage.getItem(STATUS_CACHE) || 'null'); } catch { /* none */ }
                if (isOffline(e) && saved?.statuses?.length) { setStatuses(saved.statuses); setAgents(saved.agents || []); }
                else toast(false, (e as Error).message);
            }
            const pre = params.get('awb');
            if (pre) addAwb(pre);
            const many = [...new Set((params.get('awbs') || '').split(',').map(clean).filter(Boolean))];
            if (many.length) addTicked(many);
            scan.current?.focus();
        })();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // milestone list grouped by stage, exceptions together
    const groups: Record<string, Status[]> = {};
    statuses.forEach(s => (groups[s.is_exception ? 'Exceptions' : STAGES[s.stage]] ||= []).push(s));

    const statusFields = (<>
        <div><label className="ui-label" htmlFor="statusSelect">Milestone <span className="req">*</span></label>
            <select id="statusSelect" className="field" value={code} onChange={e => setCode(e.target.value)}>
                {statuses.length > 0 && <option value="">Choose milestone…</option>}
                {Object.entries(groups).map(([g, items]) => <optgroup key={g} label={g}>{items.map(s => <option key={s.code} value={s.code}>{s.label}</option>)}</optgroup>)}
            </select></div>
        {docketKey && batch.current.filter(b => !b.error).length > 1 && <label className="flex items-center gap-2 text-xs font-bold text-gray-600">
            <input type="checkbox" id="perAwbDocket" checked={perAwb} onChange={e => setPerAwb(e.target.checked)} />Different docket for each shipment (enter them in the list)</label>}
        <div id="extraFields" className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {extras.map(x => {
                const props = { id: `x_${x.id}`, 'data-extra': x.id, className: 'field', value: extra[x.id] || '', onChange: (e: React.ChangeEvent<HTMLInputElement>) => setExtra(v => ({ ...v, [x.id]: e.target.value })) };
                return (
                    <div key={x.id}><label className="ui-label" htmlFor={`x_${x.id}`}>{x.label} <span className="req">*</span></label>
                        {x.kind === 'docket' ? <ScanInput mode="fill" inputProps={{ ...props, 'aria-label': 'agent docket number', autoComplete: 'off', placeholder: 'Scan or type' }} />
                            : x.kind === 'agent' ? <PartyPick id={props.id} data-extra={x.id} title={x.label} placeholder="Choose or type" allowCustom value={props.value} onChange={v => setExtra(e => ({ ...e, [x.id]: v }))} options={courierOptions(agents || [], CARRIERS)} />
                                : <input {...props} />}
                    </div>
                );
            })}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div><label className="ui-label" htmlFor="eventAt">Date &amp; time</label><input id="eventAt" type="datetime-local" className="field" value={eventAt} onChange={e => setEventAt(e.target.value)} /></div>
            <div><label className="ui-label" htmlFor="location">Location</label><input id="location" className="field" placeholder="Defaults to your branch" value={locationV} onChange={e => setLocationV(e.target.value)} /></div>
        </div>
        <div><label className="ui-label" htmlFor="remark">Note <span id="remarkReq" className={`req${req.includes('remark') ? '' : ' hidden'}`}>*</span></label><input id="remark" className="field" placeholder="Optional note for the timeline" value={remark} onChange={e => setRemark(e.target.value)} /></div>
        <button id="updateBtn" type="button" disabled={busy || !ok.length || !code} className="btn btn-coral !py-4 !text-sm mt-auto max-lg:!hidden" onClick={update}>{busy ? 'Updating…' : `Update ${ok.length} shipment${ok.length === 1 ? '' : 's'}`}</button>
        <p className="text-[10px] text-gray-400 leading-relaxed">Statuses only move forward. Managers can move one back. Exceptions (hold, failed delivery…) need a remark.</p>
    </>);

    return (
        <AppFrame>
            <div className="flex-1 overflow-y-auto pr-1 custom-scrollbar max-lg:pb-40">
                <section className="flex flex-col sm:flex-row sm:items-center justify-between pb-6 mb-6 border-b border-gray-100 gap-4">
                    <div className="page-badge flex items-center gap-3.5 bg-[#F8F8FA] p-1.5 pr-5 rounded-full border border-gray-200/70 shadow-sm self-start">
                        <div className="w-10 h-10 rounded-full bg-[#111827] text-white flex items-center justify-center">
                            <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M12 4v1m6 11h2m-6 0h-2v4m0-11v3m0 0h.01M12 12h4.01M16 20h4M4 12h4m12 0h.01M5 8h2a1 1 0 001-1V5a1 1 0 00-1-1H5a1 1 0 00-1 1v2a1 1 0 001 1zm12 0h2a1 1 0 001-1V5a1 1 0 00-1-1h-2a1 1 0 00-1 1v2a1 1 0 001 1zM5 20h2a1 1 0 001-1v-2a1 1 0 00-1-1H5a1 1 0 00-1 1v2a1 1 0 001 1z"></path></svg>
                        </div>
                        <div>
                            <div className="flex items-center gap-2"><span className="text-xs font-extrabold tracking-tight">Scan &amp; Update Status</span><span className="w-1.5 h-1.5 rounded-full bg-coral-500"></span></div>
                            <p className="text-[10px] font-medium text-gray-400 leading-tight mt-0.5">Scan AWBs • pick a milestone • update in one go</p>
                        </div>
                    </div>
                    <PageLink page="shipments.html" className="page-back btn btn-light self-start sm:self-auto"><Icon name="arrowLeft" />Shipments</PageLink>
                </section>

                {phone ? (<>
                    {/* Scan */}
                    <section className="relative overflow-hidden rounded-[2rem] bg-[#111827] text-white p-5 shadow-[0_24px_50px_-20px_rgba(17,24,39,0.6)]" data-scan-card>
                        <span className="absolute -right-16 -top-20 w-56 h-56 rounded-full bg-[#E86D58]/30 blur-3xl" aria-hidden="true"></span>
                        <div className="relative flex flex-col gap-3">
                            <div className="flex items-end justify-between gap-3">
                                <div className="min-w-0">
                                    <p className="text-[11px] font-bold text-white/60">Step 1</p>
                                    <h2 className="text-[22px] font-extrabold tracking-tight leading-tight">Scan shipments</h2>
                                </div>
                                <div className="text-right flex-shrink-0">
                                    <span id="batchCount" className="block text-[28px] font-extrabold leading-none tabular-nums">{ok.length}</span>
                                    <span className="block text-[10px] font-bold text-white/50 mt-1">in batch</span>
                                </div>
                            </div>
                            <form id="scanForm" onSubmit={onScan}>
                                <ScanInput ref={scan} mode="submit" continuous inputProps={{ id: 'scanInput', className: 'field scan !h-12 !rounded-2xl !border-0 !bg-white !text-gray-900 font-mono uppercase placeholder:normal-case placeholder:font-sans placeholder:text-gray-400', placeholder: 'Scan or type AWB or MAWB', autoComplete: 'off', 'aria-label': 'AWB', enterKeyHint: 'go' }} />
                            </form>
                            <div className="flex flex-wrap gap-2">
                                <details className="group open:w-full">
                                    <summary className="list-none inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-[11px] font-extrabold cursor-pointer"><Icon name="plus" cls="w-3.5 h-3.5" />Paste a list</summary>
                                    <div className="flex flex-col gap-2 mt-2">
                                        <textarea id="pasteInput" rows={3} className="field !bg-white !text-gray-900 !border-0" placeholder="One per line or comma separated" value={paste} onChange={e => setPaste(e.target.value)}></textarea>
                                        <button id="pasteBtn" type="button" className="btn !bg-white/10 !text-white" onClick={addPasted}>Add all</button>
                                    </div>
                                </details>
                                <Link to="/phone-scan" className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-[11px] font-extrabold"><Icon name="barcode" cls="w-3.5 h-3.5" />Scan for a computer</Link>
                            </div>
                        </div>
                    </section>

                    {/* Batch */}
                    <section className="mt-5">
                        <div className="flex items-center justify-between px-1 mb-2.5">
                            <h2 className="text-[13px] font-extrabold text-gray-900">In this batch</h2>
                            {batch.current.length > 0 && <button type="button" onClick={() => { batch.current = []; rerender(); }} className="text-[11px] font-extrabold text-[#E86D58]">Clear all</button>}
                        </div>
                        <ul id="batchRows" className="flex flex-col gap-2.5">
                            {batch.current.length ? batch.current.map(b => (
                                <li key={b.awb} data-batch={b.awb} className={`flex items-start gap-3 rounded-[1.5rem] p-3.5 shadow-[0_10px_30px_-18px_rgba(17,24,39,0.35)] ${b.error ? 'bg-[#FFF5F3]' : 'bg-white'}`}>
                                    <span className={`w-10 h-10 rounded-2xl flex items-center justify-center flex-shrink-0 text-xs font-extrabold ${b.error ? 'bg-[#E86D58] text-white' : 'bg-[#F4F4F6] text-gray-600'}`}>{b.error ? '!' : (b.consignee || b.awb).trim().charAt(0).toUpperCase()}</span>
                                    <div className="min-w-0 flex-1">
                                        <PageLink page="shipments.html" search={`?awb=${encodeURIComponent(b.awb)}`} className="block font-mono text-[14px] font-extrabold truncate">{b.awb}</PageLink>
                                        {b.error ? <p className="text-[11px] font-bold text-coral-600 leading-snug break-words">{b.error}</p> : <>
                                            <p className="text-[11px] text-gray-500 truncate">{b.offline ? 'No signal · checked when it is sent' : b.consignee || (b.status === undefined ? 'Looking up…' : '—')}</p>
                                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-1.5">
                                                {b.status && <span className="pill-tag pill-coral !whitespace-normal !text-left leading-tight max-w-full">{b.status}</span>}
                                                {b.mawb && <span className="pill-tag pill-gray">{`MAWB ${b.mawb}`}</span>}
                                                {(b.total || 0) > 1 && <button type="button" onClick={() => reBoxes(b)} className={`text-[10px] font-extrabold ${b.pieces ? 'text-[#D55C48]' : 'text-gray-400'}`}>{(b.pieces ? `Boxes ${b.pieces.join(', ')} of ${b.total}` : `All ${b.total} boxes`) + ' · change'}</button>}
                                            </div>
                                            {eachDocket && <input className="field !py-2 mt-2" data-docket={b.awb} value={b.docket || ''} placeholder="Docket / LR no." aria-label={`Docket number for ${b.awb}`} onChange={e => { b.docket = e.target.value; rerender(); }} />}
                                        </>}
                                    </div>
                                    <button type="button" onClick={() => removeItem(b)} aria-label={`Remove ${b.awb}`} className="icon-btn !w-8 !h-8 bg-[#F8F8FA] flex-shrink-0"><Icon name="x" cls="w-3.5 h-3.5" /></button>
                                </li>
                            )) : <li className="cell-empty rounded-[1.5rem] border-2 border-dashed border-gray-200 p-6 text-center text-xs text-gray-400">Scan AWBs to build the batch.</li>}
                        </ul>
                    </section>

                    {/* Status */}
                    <section className="mt-5 bg-[#F8F8FA] rounded-[2rem] p-5 flex flex-col gap-4">
                        <div><p className="text-[11px] font-bold text-gray-400">Step 2</p><h2 className="text-lg font-extrabold tracking-tight leading-tight">New status</h2></div>
                        {statusFields}
                    </section>
                </>) : (
                <section className="grid grid-cols-1 xl:grid-cols-5 gap-5">
                    {/* 1. Scan batch */}
                    <div className="xl:col-span-3 bg-[#F8F8FA] rounded-[2rem] p-5 lg:p-6 flex flex-col gap-4">
                        <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2"><span className="w-6 h-6 rounded-full bg-[#111827] text-white text-[11px] font-extrabold flex items-center justify-center">1</span><span className="font-extrabold text-xs uppercase tracking-wider">Scan shipments</span></div>
                            <span id="batchCount" className="pill-tag pill-dark">{`${ok.length} in batch`}</span>
                        </div>
                        <form id="scanForm" className="flex flex-col sm:flex-row gap-2" onSubmit={onScan}>
                            <ScanInput ref={scan} mode="submit" continuous inputProps={{ id: 'scanInput', className: 'field scan', placeholder: 'Scan or type AWB or MAWB, press Enter', autoComplete: 'off', 'aria-label': 'AWB' }} />
                            <button className="btn btn-dark">Add</button>
                        </form>
                        <details>
                            <summary className="cursor-pointer text-[11px] font-bold text-gray-500">Paste a list of AWBs</summary>
                            <div className="flex flex-col sm:flex-row gap-2 mt-2">
                                <textarea id="pasteInput" rows={3} className="field" placeholder="One per line or comma separated" value={paste} onChange={e => setPaste(e.target.value)}></textarea>
                                <button id="pasteBtn" type="button" className="btn btn-light self-start" onClick={addPasted}>Add all</button>
                            </div>
                        </details>
                        <div className="bg-white rounded-[1.5rem] border border-gray-100 overflow-hidden">
                            <table className="rtable w-full text-xs">
                                <thead><tr className="text-[10px] text-gray-400 uppercase text-left border-b border-gray-100">
                                    <th className="p-3 pl-4 font-extrabold">AWB</th><th className="p-3 font-extrabold">Receiver</th><th className="p-3 font-extrabold">Current status</th>{eachDocket && <th className="p-3 font-extrabold">Docket / LR no.</th>}<th className="p-3 w-10"></th>
                                </tr></thead>
                                <tbody id="batchRows" className="divide-y divide-gray-100">
                                    {batch.current.length ? batch.current.map(b => (
                                        <tr key={b.awb} className={b.error ? 'bg-[#FFF5F3]' : ''}>
                                            <td className="cell-main p-3 pl-4 font-extrabold"><PageLink page="shipments.html" search={`?awb=${encodeURIComponent(b.awb)}`} className="hover:text-coral-500">{b.awb}</PageLink></td>
                                            <td className="p-3 truncate max-w-[180px]" data-label="Consignee">{b.error ? <span className="text-coral-600 font-bold">{b.error}</span> : b.consignee || '—'}
                                                {b.mawb && <span className="block text-[10px] text-gray-400 font-mono">{`MAWB ${b.mawb}`}</span>}
                                                {!b.error && (b.total || 0) > 1 && <button type="button" onClick={() => reBoxes(b)} className={`block text-[10px] font-extrabold ${b.pieces ? 'text-[#D55C48]' : 'text-gray-400'} hover:underline`}>{(b.pieces ? `Boxes ${b.pieces.join(', ')} of ${b.total}` : `All ${b.total} boxes`) + ' · change'}</button>}</td>
                                            <td className="p-3" data-label="Status">{b.error ? '' : b.offline ? <span className="pill-tag">No signal</span> : <span className="pill-tag pill-coral">{b.status || 'New'}</span>}</td>
                                            {eachDocket && <td className="p-2" data-label="Docket / LR no.">{!b.error && <input className="field !py-1.5 !w-36" data-docket={b.awb} value={b.docket || ''} placeholder="Docket / LR" aria-label={`Docket number for ${b.awb}`}
                                                onChange={e => { b.docket = e.target.value; rerender(); }} />}</td>}
                                            <td className="cell-menu p-3"><button type="button" onClick={() => removeItem(b)} aria-label={`Remove ${b.awb}`} className="icon-btn !w-7 !h-7 hover:!text-coral-600"><Icon name="x" cls="w-3.5 h-3.5" /></button></td>
                                        </tr>
                                    )) : <tr><td colSpan={eachDocket ? 5 : 4} className="cell-empty p-6 text-center text-gray-400">Scan AWBs to build the batch.</td></tr>}
                                </tbody>
                            </table>
                        </div>
                        <button type="button" onClick={() => { batch.current = []; rerender(); }} className="text-[11px] font-bold text-gray-400 hover:text-gray-900 underline self-start">Clear batch</button>
                    </div>

                    {/* 2. Status */}
                    <div className="xl:col-span-2 bg-[#F8F8FA] rounded-[2rem] p-5 lg:p-6 flex flex-col gap-4">
                        <div className="flex items-center gap-2"><span className="w-6 h-6 rounded-full bg-[#111827] text-white text-[11px] font-extrabold flex items-center justify-center">2</span><span className="font-extrabold text-xs uppercase tracking-wider">New status</span></div>
                        {statusFields}
                    </div>
                </section>)}

                <Waiting />

                {/* Session log */}
                <section className="bg-[#F8F8FA] rounded-[2rem] p-5 lg:p-6 mt-5">
                    <div className="flex items-center gap-2 mb-3"><span className="font-extrabold text-xs uppercase tracking-wider">Updated this session</span><span className="w-2 h-2 rounded-full bg-coral-500"></span></div>
                    <ul id="log" className="space-y-2">
                        {log.length ? log.map((l, i) => (
                            <li key={log.length - i} className="bg-white rounded-2xl px-4 py-3 border border-gray-100 flex flex-wrap justify-between gap-2 text-xs">
                                <span><b>{l.status}</b>{' • ' + l.awbs.join(', ')}{l.waiting && <span className="pill-tag ml-2">Waiting for signal</span>}</span><span className="text-gray-400">{l.at}</span></li>
                        )) : <li className="text-xs text-gray-400">Nothing yet.</li>}
                    </ul>
                </section>
                {phone && (
                    <div className="fixed inset-x-0 z-40 px-4 pt-3 pb-3 bg-white/95 backdrop-blur border-t border-gray-100 shadow-[0_-12px_30px_-16px_rgba(0,0,0,0.2)]"
                        style={{ bottom: 'calc(4rem + env(safe-area-inset-bottom, 0px))' }} data-step-bar>
                        <div className="flex items-center gap-3 max-w-lg mx-auto">
                            <div className="min-w-0 flex-1">
                                <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">{`${ok.length} shipment${ok.length === 1 ? '' : 's'}`}</p>
                                <p className="text-sm font-extrabold text-gray-900 truncate leading-normal">{st ? st.label : 'No status chosen'}</p>
                            </div>
                            {code
                                ? <button type="button" className="btn btn-coral !px-6 flex-shrink-0" disabled={busy || !ok.length} onClick={update}>{busy ? 'Updating…' : `Update ${ok.length || ''}`.trim()}</button>
                                : <button type="button" className="btn btn-dark !px-6 flex-shrink-0" onClick={pickStatus}>Choose status</button>}
                        </div>
                    </div>)}
            </div>
        </AppFrame>
    );
}

/** updates saved with no signal: they go out by themselves; one the server refused shows why, to send again or remove */
function Waiting() {
    const list = useScanQueue();
    const online = useOnline();
    const [sending, setSending] = useState(false);
    if (!list.length) return null;
    const send = async () => {
        setSending(true);
        const r = await flushQueue(true);
        setSending(false);
        if (r.sent) toast(true, `${r.sent} saved update(s) sent.`);
        else if (!navigator.onLine) toast(false, 'Still no signal. They will go out when you are back online.');
    };
    return (
        <section className="mt-5 rounded-[2rem] border-2 border-dashed border-amber-300 bg-amber-50/60 p-5 lg:p-6" data-waiting>
            <div className="flex items-start justify-between gap-3 mb-3">
                <div className="min-w-0">
                    <h2 className="text-[13px] font-extrabold text-gray-900">{`${list.length} update${list.length === 1 ? '' : 's'} waiting to send`}</h2>
                    <p className="text-[11px] text-gray-500 leading-snug mt-0.5">{online ? 'Saved on this device while there was no signal.' : 'No signal now. They go out by themselves when you are back online.'}</p>
                </div>
                <button type="button" className="btn btn-dark !py-2 !px-4 !text-xs flex-shrink-0" disabled={sending || !online} onClick={send}>{sending ? 'Sending…' : 'Send now'}</button>
            </div>
            <ul className="flex flex-col gap-2">
                {list.map(q => (
                    <li key={q.id} className={`rounded-2xl px-4 py-3 text-xs flex items-start gap-3 ${q.error ? 'bg-[#FFF5F3]' : 'bg-white'}`} data-queued={q.id}>
                        <div className="min-w-0 flex-1">
                            <p className="font-extrabold text-gray-900 break-words">{q.status}<span className="font-bold text-gray-400">{` · ${new Date(q.at).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`}</span></p>
                            <p className="font-mono text-[11px] text-gray-600 break-all mt-0.5">{q.awbs.join(', ')}</p>
                            {q.error && <p className="text-[11px] font-bold text-coral-600 mt-1 break-words">{`Not updated: ${q.error}`}</p>}
                        </div>
                        <button type="button" aria-label={`Remove the waiting update for ${q.awbs.join(', ')}`} className="icon-btn !w-8 !h-8 bg-[#F8F8FA] flex-shrink-0"
                            onClick={async () => { if (await confirm({ title: 'Remove this saved update?', message: `${q.status}: ${q.awbs.join(', ')}. These shipments will not be updated.`, confirmText: 'Remove' })) removeQueued(q.id); }}><Icon name="x" cls="w-3.5 h-3.5" /></button>
                    </li>
                ))}
            </ul>
        </section>
    );
}
