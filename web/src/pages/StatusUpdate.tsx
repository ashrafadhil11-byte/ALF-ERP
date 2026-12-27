// Update status, two ways: "Make a list" (collect AWBs or whole loads, check them, update all together) and
// "Save each scan" (choose the status once, every scan saves by itself: lib/eachScan.ts). The dark bar at the bottom
// holds the status, time, place and note for both.
// Data: GET /api/status (statuses, saved agents) · GET /api/bookings?awb= · GET /api/consolidation?for=status&mawb= · POST /api/status
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Modal } from '../components/Modal';
import { CodeCamera } from '../components/fields/CodeCamera';
import { PhoneScanButton } from '../components/fields/PhoneScan';
import { DOT } from '../components/shipments/ShipmentTable';
import { EachScanList } from '../components/status/EachScanList';
import { StockPicker, type StockRow } from '../components/status/StockPicker';
import { AppFrame } from '../components/frame/AppFrame';
import { Icon } from '../components/Icon';
import { PartyPick, courierOptions } from '../components/fields/PartyPick';
import { PageLink } from '../components/PageLink';
import { camera, ScanInput } from '../components/fields/Scan';
import { api } from '../lib/api';
import { confirm } from '../lib/dialogs';
import { clean } from '../lib/format';
import { useEachScan } from '../lib/eachScan';
import { markClean } from '../lib/guard';
import { pickBoxes } from '../lib/pickBoxes';
import { enqueue, flushQueue, isOffline, removeQueued, useOnline, useScanQueue, type Queued } from '../lib/scanQueue';
import { categoryOf } from '../lib/shipmentCategories';
import { plural } from '../lib/shipmentRows';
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
type Status = { code: string; label: string; stage: number; sort?: number; is_exception?: boolean; requires: string[] };
type Item = { awb: string; mawb?: string; consignee?: string; city?: string; status?: string; error?: string; pieces?: number[] | null; total?: number; inLoad?: number[] | null; docket?: string; offline?: boolean };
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
    const [mode, setMode] = useState<'list' | 'each'>('list');
    const [details, setDetails] = useState('');   // the details popup: the id of the field to start on
    const [pasting, setPasting] = useState(false);
    const [stockOpen, setStockOpen] = useState(false);
    const [camOn, setCamOn] = useState(true);
    const each = useEachScan();
    const isEach = mode === 'each';

    const st = statuses.find(s => s.code === code);
    const req = st ? st.requires : [];
    // a status with an agent docket: one docket for all, or (several shipments) each its own
    const docketKey = req.includes('delivery_docket') ? 'delivery_docket' : req.includes('agent_docket') ? 'fwd_docket' : null;
    const [perAwb, setPerAwb] = useState(false);
    const eachDocket = Boolean(!isEach && docketKey && perAwb && batch.current.filter(b => !b.error).length > 1);
    const extras = req.flatMap(r => EXTRA[r] || []).filter(x => !(eachDocket && x.id === docketKey));
    const ok = batch.current.filter(b => !b.error);
    const missing = [...extras.filter(x => !(extra[x.id] || '').trim()).map(x => ({ id: `x_${x.id}`, label: x.label })), ...(req.includes('remark') && !remark.trim() ? [{ id: 'remark', label: 'Note' }] : [])];

    async function addAwb(raw: string) {
        const awb = clean(raw);
        if (!awb || batch.current.some(b => b.awb === awb)) return;
        const item: Item = { awb };
        batch.current = [item, ...batch.current]; rerender();
        try {
            const { booking } = await api<{ booking: { awb: string; consignee?: string; dest_city?: string; current_status?: string } }>('/api/bookings?awb=' + encodeURIComponent(awb));
            item.awb = booking.awb; item.consignee = booking.consignee; item.city = booking.dest_city; item.status = booking.current_status;
            beep(true);
            // several boxes: all ticked, staff untick the ones not here
            const pick = await pickBoxes(item.awb, { title: 'Boxes for this update', confirmText: 'Add to list' });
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
        let d: { consolidation: { mawb: string }; items: { awb: string; consignee?: string; dest_city?: string; current_status?: string; boxes_in?: number[] | null; boxes_total?: number }[] };
        try { d = await api('/api/consolidation?for=status&mawb=' + encodeURIComponent(raw.trim())); } catch { return false; }
        const mawb = d.consolidation.mawb;
        batch.current = batch.current.filter(b => b !== placeholder);
        if (!d.items.length) { rerender(); toast(false, `MAWB ${mawb} has no shipments in it.`); beep(false); return true; }
        const fresh = d.items.filter(i => !batch.current.some(b => b.awb === i.awb))
            .map(i => ({ awb: i.awb, mawb, consignee: i.consignee, city: i.dest_city, status: i.current_status, pieces: i.boxes_in || null, inLoad: i.boxes_in || null, total: i.boxes_total } as Item));
        batch.current = [...fresh, ...batch.current];
        setExtra(x => (x.mawb ? x : { ...x, mawb }));
        rerender(); beep(true);
        toast(true, `MAWB ${mawb}: ${fresh.length} shipment${fresh.length === 1 ? '' : 's'} added${fresh.length < d.items.length ? ` (${d.items.length - fresh.length} already in the list)` : ''}.`);
        return true;
    }
    // ticked in All shipments: they come in together, whole (the boxes can still be changed on each one)
    async function addTicked(awbs: string[]) {
        try {
            const got: { awb: string; consignee?: string; dest_city?: string; current_status?: string; pieces?: number }[] = [];
            for (let i = 0; i < awbs.length; i += 50) got.push(...(await api<{ bookings: typeof got }>('/api/bookings?' + new URLSearchParams({ awbs: awbs.slice(i, i + 50).join(','), for: 'pick' }))).bookings);
            batch.current = awbs.map(awb => { const b = got.find(x => x.awb === awb); return b ? { awb, consignee: b.consignee, city: b.dest_city, status: b.current_status, pieces: null, total: Number(b.pieces) || 1 } : { awb, error: 'Shipment not found.' }; });
            rerender();
        } catch (e) { toast(false, (e as Error).message); }
    }
    // ticked in the branch's stock: only the boxes that are here
    const addStock = (picked: StockRow[]) => {
        batch.current = [...picked.map(r => ({ awb: r.awb, consignee: r.consignee, city: r.dest_city, status: r.current_status, pieces: r.boxes.length < r.boxes_total ? r.boxes : null, total: r.boxes_total })), ...batch.current];
        setStockOpen(false); rerender();
    };
    // a code from the box, the camera or a phone, in either tab
    const take = (v: string) => { if (!isEach) return void addAwb(v); if (clean(v) && canScan()) each.scan(v, st!, eachBody()); };
    const canScan = () => {
        if (!st) { toast(false, 'Choose the status first.'); beep(false); return false; }
        if (missing.length) { setDetails(missing[0].id); beep(false); return false; }
        return true;
    };
    const eachBody = () => ({ location: locationV, remark, ...Object.fromEntries(extras.map(x => [x.id, (extra[x.id] || '').trim()])) });
    const finish = async () => {
        const done = await each.finish();
        if (!done.length) return;
        for (const label of new Set(done.map(d => d.label))) setLog(l => [{ status: label, awbs: done.filter(d => d.label === label).map(d => d.awb), at: new Date().toLocaleTimeString() }, ...l]);
        toast(true, `Finished: ${plural(done.length, 'shipment')}.`);
        setCode(''); setRemark('');   // the next scan must not get this status by accident
    };
    const onScan = (e: React.FormEvent) => { e.preventDefault(); const el = scan.current!; const v = el.value; el.value = ''; if (phone) el.blur(); else el.focus(); /* phone: the keyboard closes, so the bar shows again */ take(v); };
    const addPasted = async () => { const list = paste.split(/[\s,;]+/).filter(Boolean); setPaste(''); setPasting(false); for (const a of list) await addAwb(a); };
    const removeItem = (b: Item) => { batch.current = batch.current.filter(x => x !== b); rerender(); };
    const reBoxes = async (it: Item) => {
        const pick = await pickBoxes(it.awb, { title: 'Boxes for this update', confirmText: 'Save', only: it.inLoad || null, mawb: it.mawb });
        if (pick) { it.pieces = pick.pieces; rerender(); }
    };

    async function update() {
        if (missing.length) { setDetails(missing[0].id); return; }
        if (ok.length > 200) { toast(false, `200 shipments at a time. Remove ${ok.length - 200} and update them after.`); return; }
        const awbs = ok.map(b => b.awb);
        const pieces = Object.fromEntries(ok.filter(b => b.pieces).map(b => [b.awb, b.pieces]));
        const body: Record<string, unknown> = { awbs, pieces, code: st!.code, location: locationV, remark, event_at: eventAt ? new Date(eventAt).toISOString() : undefined };
        extras.forEach(x => { body[x.id] = (extra[x.id] || '').trim(); });
        // everything came from one MAWB: the timeline says which
        const mawbs = [...new Set(ok.map(b => b.mawb))];
        if (!body.mawb && mawbs.length === 1 && mawbs[0]) body.mawb = mawbs[0];
        // the loads they came from: staff of any branch may update what is inside a load
        body.mawbs = mawbs.filter(Boolean);
        if (eachDocket) {
            const none = ok.filter(b => !(b.docket || '').trim()).map(b => b.awb);
            if (none.length) { toast(false, `Enter the docket number for ${none.slice(0, 5).join(', ')}${none.length > 5 ? '…' : ''}`); return; }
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
            if (!phone) scan.current?.focus();   // on a phone it would hide the bottom bars before anyone types
        })();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // milestone list grouped by stage, exceptions together
    const groups: Record<string, Status[]> = {};
    statuses.forEach(s => (groups[s.is_exception ? 'Exceptions' : STAGES[s.stage]] ||= []).push(s));

    const chooseStatus = (c: string) => {
        setCode(c);
        const need = statuses.find(s => s.code === c)?.requires || [];
        if (need.length) setDetails(need[0] === 'remark' ? 'remark' : `x_${EXTRA[need[0]]?.[0]?.id}`);
    };
    const total = ok.reduce((n, b) => n + (b.pieces?.length || b.total || 1), 0);
    const count = each.rows.filter(r => !['error', 'checking'].includes(r.state)).length;
    const when = eventAt ? new Date(eventAt).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'Now';
    const dot = (label?: string) => DOT[categoryOf(statuses.find(s => s.label === label))] || '#6B7280';
    const round = 'grid place-items-center w-11 h-11 rounded-full bg-[#F7F6F9] hover:bg-[#ECEAF0] flex-none';
    const scanName = isEach ? 'Scan the next one' : 'Scan AWB or MAWB';
    const openCamera = () => { if (isEach && !canScan()) return; camera({ title: isEach ? `Scan: ${st!.label}` : 'Scan AWB or MAWB', continuous: true, onScan: take }); };
    const eachReady = Boolean(st && !missing.length);

    const tabs = <div className="flex items-center gap-[22px]" role="group" aria-label="How to update">
        {([['list', 'Make a list'], ['each', 'Save each scan']] as const).map(([m, name]) => <button key={m} type="button" data-mode={m} aria-pressed={mode === m} onClick={() => { setMode(m); setPasting(false); setTimeout(() => { if (!phone) scan.current?.focus(); }, 0); }}
            className={`text-[15px] lg:text-[14px] font-bold min-h-[44px] lg:min-h-0 py-2 border-b-[3px] ${mode === m ? 'text-[#111827] border-coral-500' : 'text-[#5F6675] border-transparent hover:text-[#111827]'}`}>{name}</button>)}
    </div>;
    const line = <form id="scanForm" onSubmit={onScan} className="flex items-center gap-3 border-b-2 border-[#111827] mt-1.5 lg:mt-2 pt-1 pb-2.5">
        <Icon name="barcode" cls="w-[22px] h-[22px] lg:w-[26px] lg:h-[26px] flex-none" />
        <input ref={scan} id="scanInput" autoComplete="off" enterKeyHint="go" placeholder={scanName} aria-label={isEach ? 'AWB' : 'AWB or MAWB'}
            className="flex-1 min-w-0 bg-transparent border-0 outline-none text-[20px] lg:text-[25px] font-bold tracking-[-.02em] uppercase placeholder:normal-case placeholder:text-[#767C89]" />
        {!phone && !isEach && <button type="button" data-stock-open onClick={() => setStockOpen(true)} className="min-h-[44px] px-2 text-[13px] font-bold whitespace-nowrap hover:text-[#B5432F]">Select from stock</button>}
        {!phone && !isEach && <button type="button" aria-expanded={pasting} onClick={() => setPasting(v => !v)} className="min-h-[44px] px-2 text-[13px] font-bold whitespace-nowrap hover:text-[#B5432F]">Paste a list</button>}
        {!phone && <PhoneScanButton label="AWB" onCode={take} place="flex flex-none w-11 h-11" />}
        {phone && isEach
            ? <button type="button" aria-pressed={camOn} aria-label={camOn ? 'Turn the camera off' : 'Turn the camera on'} onClick={() => setCamOn(v => !v)} className={`${round} ${camOn ? '!bg-[#111827] text-white' : ''}`}><Icon name="camera" cls="w-[18px] h-[18px]" /></button>
            : <button type="button" aria-label="Scan with the camera" title="Scan with the camera" onClick={openCamera} className={`${round} ${phone ? '!bg-[#111827] text-white' : ''}`}><Icon name="camera" cls="w-[18px] h-[18px]" /></button>}
    </form>;
    const pasteBox = pasting && !isEach && <div className="flex flex-col sm:flex-row gap-2 mt-3" data-nodirty>
        <textarea id="pasteInput" rows={3} autoFocus className="field" aria-label="AWB numbers" placeholder="One per line or with commas" value={paste} onChange={e => setPaste(e.target.value)}></textarea>
        <button id="pasteBtn" type="button" className="btn btn-dark self-start" onClick={addPasted}>Add all</button></div>;

    const boxText = (b: Item) => (b.total || 0) > 1 ? (b.pieces ? `Boxes ${b.pieces.join(', ')} of ${b.total}` : `All ${b.total} boxes`) : b.total === 1 ? '1 box' : '';
    const boxBtn = (b: Item) => (b.total || 0) > 1
        ? <button type="button" onClick={() => reBoxes(b)} title="Choose boxes" aria-label={`${boxText(b)}, change the boxes of ${b.awb}`} className={`relative after:absolute after:-inset-x-2 after:-inset-y-3 whitespace-nowrap underline underline-offset-[3px] decoration-[#C9CCD3] hover:decoration-[#111827] ${b.pieces ? 'font-bold text-[#B5432F]' : ''}`}>{boxText(b)}</button>
        : <span className="whitespace-nowrap">{boxText(b)}</span>;
    const rows = <>
        <div className="flex items-center gap-2.5 pt-3 pb-1 min-h-[44px]">
            <h2 className="text-[17px] font-extrabold tracking-[-.02em]"><span id="batchCount">{ok.length}</span>{ok.length === 1 ? ' shipment' : ' shipments'}</h2>
            {ok.length > 0 && !ok.some(b => b.offline) && <span className="text-[12px] text-[#5F6675]">{plural(total, 'box', 'boxes')}</span>}
            {batch.current.length > 0 && <button type="button" onClick={() => { batch.current = []; rerender(); }} className="ml-auto min-h-[44px] px-1 text-[12px] font-bold text-[#5F6675] hover:text-[#111827]">Clear</button>}
        </div>
        <ul id="batchRows">
            {batch.current.length ? batch.current.map(b => {
                const status = b.error ? <span className="font-bold text-[#B42318] break-words">{b.error}</span>
                    : <span className="inline-flex items-baseline gap-2"><i className="w-2 h-2 rounded-full flex-none" style={{ background: dot(b.status) }} />{b.offline ? 'No signal, checked when it is sent' : b.status || (b.status === undefined ? 'Looking up…' : 'New')}</span>;
                const load = b.mawb && <span className="font-semibold text-[#703280]">{`MAWB ${b.mawb}`}</span>;
                const docket = eachDocket && !b.error && <input className="field !py-2 lg:!w-40" data-docket={b.awb} value={b.docket || ''} placeholder="Docket / LR no." aria-label={`Docket number for ${b.awb}`} onChange={e => { b.docket = e.target.value; rerender(); }} />;
                const remove = <button type="button" onClick={() => removeItem(b)} aria-label={`Remove ${b.awb}`} className="grid place-items-center w-11 h-11 -mr-3 rounded-full text-[#737988] hover:text-[#111827] hover:bg-[#F7F6F9] flex-none"><Icon name="x" cls="w-4 h-4" /></button>;
                const awb = <PageLink page="shipments.html" search={`?awb=${encodeURIComponent(b.awb)}`} className="font-extrabold tabular-nums tracking-[-.01em] text-[18px] lg:text-[16px] hover:text-[#B5432F] truncate">{b.awb}</PageLink>;
                return <li key={b.awb} data-batch={b.awb} className={`border-b border-[#ECECF0] text-[13px] ${b.error ? 'bg-[#FEF5F2] -mx-2 px-2 rounded-lg' : ''}`}>{phone
                    ? <div className="flex items-center gap-2 py-2.5"><div className="flex-1 min-w-0">
                        <div className="flex items-baseline justify-between gap-3">{awb}<span className="text-[12px] text-[#5F6675]">{!b.error && boxBtn(b)}</span></div>
                        <p className={`text-[12px] ${b.error ? '' : 'text-[#5F6675]'} leading-snug mt-0.5`}>{status}</p>
                        {(b.consignee || load) && <p className="text-[12px] text-[#5F6675] truncate">{b.consignee}{b.consignee && load && ' · '}{load}</p>}
                        {docket && <div className="mt-2">{docket}</div>}</div>{remove}</div>
                    : <div className="flex items-center gap-4 py-2">
                        <span className="w-[140px] flex-none flex">{awb}</span>
                        <span className="flex-1 min-w-0 leading-[1.45]"><b className="block truncate font-bold">{b.consignee || (b.error || b.offline ? '' : '—')}</b><span className="block truncate text-[12px] text-[#5F6675]">{b.city}{b.city && boxText(b) && ', '}{!b.error && boxBtn(b)}{load && <>{' · '}{load}</>}</span></span>
                        <span className="flex-1 min-w-0">{status}</span>{docket}{remove}</div>}</li>;
            }) : <li className="py-10 text-center text-[14px] text-[#5F6675]">Scan or type a shipment. A MAWB number adds everything in that load.</li>}
        </ul>
    </>;

    // ---------- the dark bar: status, time, place, note, and the button ----------
    const pick = (id: string, text: ReactNode, name: string, need = false) => <button key={id} type="button" data-pick={id} aria-label={`${name}: ${need ? 'needed' : typeof text === 'string' ? text : ''}`} onClick={() => setDetails(id)}
        className={`min-h-[44px] text-[13px] font-bold ${need ? 'text-[#FFB4A6]' : ''}`}><span className={`block truncate ${need ? '' : 'max-w-[130px]'} border-b-[1.5px] border-white/35 pb-0.5`}>{need ? `${name} needed` : text}</span></button>;
    const picks = <>
        {extras.map(x => pick(`x_${x.id}`, extra[x.id], x.label, !(extra[x.id] || '').trim()))}
        {!isEach && pick('eventAt', when, 'Date and time')}
        {pick('location', locationV.trim() || 'Your branch', 'Location')}
        {pick('remark', remark.trim() || (phone ? 'Note' : 'Add a note'), 'Note', req.includes('remark') && !remark.trim())}
    </>;
    const chooser = <label className="relative block min-w-0 rounded-xl focus-within:outline focus-within:outline-2 focus-within:outline-offset-4 focus-within:outline-white">
        <span className="block text-[12px] text-[#C5CAD4]">{isEach ? 'Every scan becomes' : ok.length ? `Set ${plural(ok.length, 'shipment')} to` : 'New status'}</span>
        <span className="flex items-center gap-2 text-[19px] font-extrabold tracking-[-.02em] leading-snug"><span className="truncate">{st ? st.label : 'Choose status'}</span><Icon name="chevDown" cls="w-4 h-4 flex-none" /></span>
        <select id="statusSelect" aria-label="New status" className="absolute inset-0 w-full h-full opacity-0 cursor-pointer text-[16px] text-[#111827]" value={code} onChange={e => chooseStatus(e.target.value)}>
            <option value="">Choose status…</option>
            {Object.entries(groups).map(([g, items]) => <optgroup key={g} label={g}>{items.map(s => <option key={s.code} value={s.code}>{s.label}</option>)}</optgroup>)}
        </select></label>;
    const action = isEach
        ? <button id="finishBtn" type="button" className="btn btn-coral flex-none" disabled={!each.rows.length || each.rows.some(r => ['checking', 'saving'].includes(r.state))} onClick={finish}>{each.rows.length && !count ? 'Clear' : 'Finish'}</button>
        : <button id="updateBtn" type="button" className="btn btn-coral flex-none" disabled={busy || !ok.length || !code} onClick={update}>{busy ? 'Updating…' : `Update ${ok.length || ''}`.trim()}</button>;
    const tally = isEach && <span data-each-count className="flex items-baseline gap-2 flex-none" aria-live="polite"><b className="text-[38px] leading-none font-extrabold tabular-nums tracking-[-.025em]">{count}</b><span className="text-[12px] text-[#C5CAD4] max-lg:sr-only">{count === 1 ? 'shipment' : 'shipments'}</span></span>;
    const bar = phone
        ? <div data-step-bar data-status-bar className="fixed inset-x-3 z-40 bg-[#111827] text-white rounded-[24px] px-4 py-3 shadow-[0_18px_40px_-16px_rgba(17,24,39,.55)]" style={{ bottom: 'calc(5.25rem + env(safe-area-inset-bottom, 0px))' }}>
            <div className="flex items-center gap-3"><div className="flex-1 min-w-0">{chooser}</div>{tally}</div>
            <div className="flex items-end gap-3 mt-1"><div className="flex-1 min-w-0 flex flex-wrap gap-x-4">{picks}</div>{action}</div></div>
        : <div data-status-bar role="region" aria-label="New status" className="absolute bottom-4 inset-x-0 z-10 flex items-center gap-5 bg-[#111827] text-white rounded-[24px] pl-6 pr-3.5 py-2.5 shadow-[0_8px_16px_-10px_rgba(17,24,39,.5)]">
            <div className="min-w-[190px] max-w-[380px]">{chooser}</div><div className="ml-auto flex flex-wrap justify-end gap-x-5 min-w-0">{picks}</div>{tally}{action}</div>;

    const history = <>
        <Waiting onRemoved={each.forget} />
        {log.length > 0 && <section className="mt-6">
            <h2 className="text-[13px] font-extrabold mb-1">Updated this session</h2>
            <ul id="log">{log.map((l, i) => (
                <li key={log.length - i} className="border-b border-[#ECECF0] py-2.5 flex justify-between gap-3 text-[12px]">
                    <span className="min-w-0 break-words"><b>{l.status}</b>{': ' + l.awbs.join(', ')}{l.waiting && <b className="text-[#B45309]"> Waiting for signal</b>}</span><span className="text-[#5F6675] whitespace-nowrap">{l.at}</span></li>))}</ul>
        </section>}
    </>;
    const body = <>{isEach ? <EachScanList rows={each.rows} ready={eachReady} onUndo={each.undo} /> : rows}{history}</>;

    return (
        <AppFrame after={<><StockPicker open={stockOpen} onClose={() => setStockOpen(false)} statuses={statuses} inList={awb => batch.current.some(b => b.awb === awb)} room={200 - ok.length} onAdd={addStock} /><Details {...{ open: details, onClose: () => setDetails(''), title: st?.label || 'Details' }}>
            {extras.length > 0 && <div id="extraFields" className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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
            </div>}
            {docketKey && isEach && <p className="text-[12px] text-[#5F6675]">Every scan gets this docket number. For a different one on each shipment, use “Make a list”.</p>}
            {docketKey && !isEach && ok.length > 1 && <label className="flex items-center gap-2 min-h-[44px] text-[13px] font-bold">
                <input type="checkbox" id="perAwbDocket" className="w-[18px] h-[18px] accent-[#111827]" checked={perAwb} onChange={e => setPerAwb(e.target.checked)} />Different docket for each shipment (enter them in the list)</label>}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {!isEach && <div className="min-w-0"><label className="ui-label" htmlFor="eventAt">Date &amp; time</label><input id="eventAt" type="datetime-local" className="field" value={eventAt} onChange={e => setEventAt(e.target.value)} /></div>}
                <div><label className="ui-label" htmlFor="location">Location</label><input id="location" className="field" placeholder="Defaults to your branch" value={locationV} onChange={e => setLocationV(e.target.value)} /></div>
            </div>
            <div><label className="ui-label" htmlFor="remark">Note {req.includes('remark') && <span className="req">*</span>}</label><input id="remark" className="field" placeholder="Optional note for the timeline" value={remark} onChange={e => setRemark(e.target.value)} /></div>
            <p className="text-[12px] text-[#5F6675] leading-relaxed">{isEach ? 'Statuses only move forward here. Holds, failed delivery and other problems need a note.' : 'Statuses only move forward. Managers can move one back. Holds, failed delivery and other problems need a note.'}</p>
        </Details></>}>
            {phone ? <div className="flex-1 overflow-y-auto pr-1 custom-scrollbar" data-status-page>
                <div className="pb-44">
                    {tabs}{line}
                    {isEach && camOn && (eachReady && !details
                        ? <div className="relative h-[184px] rounded-[24px] overflow-hidden bg-black mt-3" data-each-camera><CodeCamera canType onCode={c => { navigator.vibrate?.(60); take(c); }} /></div>
                        : null)}
                    {!isEach && <div className="flex flex-wrap gap-x-5"><button type="button" data-stock-open onClick={() => setStockOpen(true)} className="min-h-[44px] text-[13px] font-bold">From stock</button>
                        <button type="button" aria-expanded={pasting} onClick={() => setPasting(v => !v)} className="min-h-[44px] text-[13px] font-bold text-[#5F6675]">Paste a list</button>
                        <Link to="/phone-scan" className="inline-flex items-center min-h-[44px] text-[13px] font-bold text-[#5F6675]">Scan for a computer</Link></div>}
                    {pasteBox}{body}
                </div>{bar}</div>
                : <div className="flex-1 min-h-0 flex flex-col [&>*]:shrink-0 overflow-auto custom-scrollbar" data-status-page>
                    {tabs}{line}{pasteBox}
                    <div className="relative flex-1 min-h-[260px]"><div tabIndex={0} role="region" aria-label={isEach ? 'Scanned shipments' : 'Shipments to update'} className="absolute inset-0 overflow-auto custom-scrollbar pr-1 pb-28">{body}</div>{bar}</div></div>}
        </AppFrame>
    );
}

/** agent, docket, time, place and note. What is typed stays when it closes, so closing never asks. */
function Details({ open, onClose, title, children }: { open: string; onClose: () => void; title: string; children: ReactNode }) {
    const box = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (open) { const t = setTimeout(() => document.getElementById(open)?.focus(), 60); return () => clearTimeout(t); }
        markClean(box.current);
    }, [open]);
    return <Modal id="detailsModal" open={Boolean(open)} onClose={onClose} panelClassName="max-w-lg" labelledBy="detailsTitle">
        <div ref={box} data-guard data-nodirty><form className="flex flex-col gap-4" onSubmit={e => { e.preventDefault(); onClose(); }}>
            <div className="flex items-center justify-between gap-3"><h3 id="detailsTitle" className="text-lg font-extrabold">{title}</h3>
                <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}><Icon name="x" /></button></div>
            {children}
            <button id="detailsDone" className="btn btn-dark self-end">Done</button>
        </form></div>
    </Modal>;
}

/** updates saved with no signal: they go out by themselves; one the server refused shows why, to send again or remove */
function Waiting({ onRemoved }: { onRemoved: (q: Queued) => void }) {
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
                            onClick={async () => { if (await confirm({ title: 'Remove this saved update?', message: `${q.status}: ${q.awbs.join(', ')}. These shipments will not be updated.`, confirmText: 'Remove' })) { onRemoved(q); removeQueued(q.id); } }}><Icon name="x" cls="w-3.5 h-3.5" /></button>
                    </li>
                ))}
            </ul>
        </section>
    );
}
