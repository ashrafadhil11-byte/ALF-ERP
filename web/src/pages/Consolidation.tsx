// Loads: the board (cargo waiting, and the load it goes into: components/loads/LoadBoard.tsx), Send to a branch (scan /
// select held shipments, manifest to another branch), Receive (scan arrivals, receive all, box checks). A load's own window:
// bulk or single status update, costs split per shipment, box numbers, close / reopen, print manifest.
// Data: /api/transfers, /api/consolidation, /api/status, /api/accounts (parties, cost_bill)
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { hrefFor } from '../lib/pages';
import { markClean } from '../lib/guard';
import { AppFrame } from '../components/frame/AppFrame';
import { Modal, useDismiss } from '../components/Modal';
import { EmptyRow } from '../components/Empty';
import { Icon } from '../components/Icon';
import { PartyPick, courierOptions, partyOptions } from '../components/fields/PartyPick';
import { Combobox, type ComboboxHandle } from '../components/fields/Combobox';
import { ScanInput } from '../components/fields/Scan';
import { api } from '../lib/api';
import { useLive } from '../lib/live';
import { confirm } from '../lib/dialogs';
import { clean } from '../lib/format';
import { countryItems } from '../lib/geo';
import { printManifest } from '../lib/manifest';
import { ManifestExport } from '../components/ManifestExport';
import { LoadBoard, ClosedLoads, useStock } from '../components/loads/LoadBoard';
import { LoadPlanner } from '../components/LoadPlanner';
import { pickBoxes } from '../lib/pickBoxes';
import { session } from '../lib/session';
import { beep, toast } from '../lib/toast';
import './consolidation.css';
import { OpsUnlock } from '../components/OpsUnlock';
import { SendOut, type SendChoices, type SendJob, type SendLoad } from '../components/stock/SendOut';
import { plural } from '../lib/shipmentRows';
import { MODES, KINDS, KIND_NAME, MODE_NAME, modeOf, numberLabel, numberHint, carrierLabel, carrierHint, tripLabel, tripHint, type Mode, type Kind } from '../lib/loadModes';

type Tab = 'outbound' | 'inbound' | 'mawb';
const fmt = (v?: string) => v ? new Date(v).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';
const RESULT: Record<string, [boolean, string]> = {
    received: [true, 'Received'], received_short: [true, 'Received — boxes missing'], no_boxes: [false, 'No boxes ticked'], already_here: [false, 'Already at this branch'], not_found: [false, 'AWB not found'],
    not_expected: [false, 'Not on any manifest to this branch'], wrong_branch: [false, 'Going to another branch']
};

function CloseX() {
    const dismiss = useDismiss();
    return <button type="button" onClick={dismiss} aria-label="Close" className="w-9 h-9 rounded-full bg-gray-50 hover:bg-gray-100 flex items-center justify-center text-gray-500 flex-shrink-0"><Icon name="x" /></button>;
}
function CancelBtn() {
    const dismiss = useDismiss();
    return <button type="button" className="btn btn-light" onClick={dismiss}>Cancel</button>;
}

export function Consolidation() {
    const [params, setParams] = useSearchParams();
    const [tab, setTabState] = useState<Tab>(() => { const t = params.get('tab') as Tab; return ['outbound', 'inbound', 'mawb'].includes(t) ? t : 'mawb'; });
    const [fade, setFade] = useState(0);
    const showTab = (t: Tab) => { setTabState(t); setFade(n => n + 1); setParams({ tab: t }, { replace: true }); };
    // A link to another tab (a notification, a quick action) while already on this page: follow it.
    const urlTab = params.get('tab') as Tab | null;
    useEffect(() => { if (urlTab && urlTab !== tab && ['outbound', 'inbound', 'mawb'].includes(urlTab)) { setTabState(urlTab); setFade(n => n + 1); } }, [urlTab]);   // eslint-disable-line react-hooks/exhaustive-deps
    const [T, setT] = useState<any>({ held: [], incoming: [], outgoing: [], branches: [] });
    const [actBranch, setActBranch] = useState('');
    const [cons, setCons] = useState<any[] | null>(null);
    const [fromBranches, setFromBranches] = useState<{ code: string; name: string; main_office: boolean }[]>([]);   // admins: where a new load leaves from
    const navigate = useNavigate();
    const [statuses, setStatuses] = useState<any[]>([]);
    const [agents, setAgents] = useState<any[]>([]);
    const [place, setPlace] = useState('ALL');                // Loads: the branch whose waiting cargo is listed (head office: every branch)
    const { stock, error: stockError } = useStock(place, tab === 'mawb');
    const [want, setWant] = useState<number | null>(null);    // the load to bring in front on the board
    const [closedOpen, setClosedOpen] = useState(false);
    const [batch, setBatch] = useState<Set<string>>(new Set());
    const [obPieces, setObPieces] = useState<Record<string, number[]>>({});
    const [obFilter, setObFilter] = useState('');
    const [ob, setOb] = useState({ to: '', vehicle: '', driver: '', seal: '', notes: '' });
    const [obBusy, setObBusy] = useState(false);
    const [ibNote, setIbNote] = useState('');
    const [ibLast, setIbLast] = useState<{ k: number; awb: string; ok: boolean; text: string }[]>([]);
    const ibKey = useRef(0);
    const obInput = useRef<HTMLInputElement>(null), ibInput = useRef<HTMLInputElement>(null), dInput = useRef<HTMLInputElement>(null);
    const bname = (c?: string) => (T.branches.find((b: any) => b.branch_code === c) || {}).branch_name || c;

    useLive(() => { loadCons(); loadTransfers(); });   // reload when data changes (here, by Farah, another tab) — lib/live.ts
    async function loadTransfers(want = actBranch) {
        let d: any;
        try { d = await api('/api/transfers' + (want ? `?branch=${encodeURIComponent(want)}` : '')); } catch (e) { toast(false, (e as Error).message); return; }
        setT(d); setActBranch(d.branch);
        setBatch(b => new Set([...b].filter(a => d.held.some((h: any) => h.awb === a))));
    }
    async function loadCons() {
        try { const d = await api('/api/consolidation'); setCons(d.consolidations); setFromBranches(d.branches || []); } catch (e) { toast(false, (e as Error).message); }
    }
    async function loadStatuses() {
        try { const st = await api('/api/status'); setStatuses(st.statuses); setAgents(st.agents || []); }
        catch { setStatuses([]); }
    }
    useEffect(() => { loadTransfers(''); loadCons(); loadStatuses(); /* eslint-disable-next-line */ }, []);
    const pendingIn = T.incoming.reduce((s: number, m: any) => s + m.transfers.filter((t: any) => t.status === 'pending').length, 0);

    // ---------- outbound ----------
    async function addOutbound(awb: string) {
        const h = T.held.find((x: any) => x.awb === awb);
        const here = (x: any) => x && x.boxes && x.boxes.length < +x.boxes_total ? x.boxes : null;   // only the boxes at this branch
        if (h && +h.pieces > 1) {
            const pick = await pickBoxes(awb, { title: 'Boxes to send', confirmText: 'Add', only: here(h) });
            if (!pick) return false;
            setObPieces(p => { const x = { ...p }; if (pick.pieces) x[awb] = pick.pieces; else delete x[awb]; return x; });
        }
        setBatch(b => new Set(b).add(awb)); return true;
    }
    const reBoxOut = async (awb: string) => {
        const h = T.held.find((x: any) => x.awb === awb);
        const pick = await pickBoxes(awb, { title: 'Boxes to send', confirmText: 'Save', only: h && h.boxes && h.boxes.length < +h.boxes_total ? h.boxes : null });
        if (pick) setObPieces(p => { const x = { ...p }; if (pick.pieces) x[awb] = pick.pieces; else delete x[awb]; return x; });
    };
    const q = obFilter.trim().toLowerCase();
    const obRows = T.held.filter((b: any) => !q || [b.awb, b.consignee, b.dest_city, b.dest_country].some(v => String(v || '').toLowerCase().includes(q)));
    const obScan = async (e: React.FormEvent) => {
        e.preventDefault();
        const a = clean(obInput.current!.value); obInput.current!.value = '';
        if (!a) return;
        if (T.held.some((h: any) => h.awb === a)) { if (await addOutbound(a)) { beep(true); toast(true, `${a} added`); } }
        else { beep(false); toast(false, `${a} is not held at ${bname(T.branch)} (or is already in transit).`); }
    };
    const obSend = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!ob.to) return toast(false, 'Choose the branch to send to.');
        if (!await confirm({ title: `Send ${batch.size} shipment(s) to ${bname(ob.to)}?`, message: 'A transfer manifest is created. The receiving branch scans them in on arrival.', confirmText: 'Send' })) return;
        setObBusy(true);
        try {
            const r = await api('/api/transfers', { method: 'POST', body: { action: 'outbound', branch: T.branch, awbs: [...batch], pieces: Object.fromEntries([...batch].filter(a => obPieces[a]).map(a => [a, obPieces[a]])), to_branch: ob.to, vehicle: ob.vehicle, driver: ob.driver, seal: ob.seal, notes: ob.notes } });
            toast(true, `${r.manifest_no}: ${r.count} shipment(s) sent.`);
            setBatch(new Set()); setObPieces({}); setOb(o => ({ ...o, vehicle: '', driver: '', seal: '', notes: '' }));
            await loadTransfers();
            printTransfer(r.id);
        } catch (err) { toast(false, (err as Error).message); }
        setObBusy(false);
    };

    // ---------- inbound ----------
    async function receive(awbs: string[], pieces: Record<string, number[]> = {}) {
        try {
            const r = await api('/api/transfers', { method: 'POST', body: { action: 'inbound', branch: T.branch, awbs, pieces, note: ibNote } });
            const lines = r.results.map((x: any) => {
                const [ok, label] = RESULT[x.result] || [false, x.result];
                beep(ok);
                if (x.result === 'received_short') toast(false, `${x.awb}: box ${x.missing.join(', ')} not received — recorded as missing.`);
                return { k: ++ibKey.current, awb: x.awb, ok, text: label + (x.result === 'wrong_branch' && x.to_branch ? ' (' + bname(x.to_branch) + ')' : '') + (x.missing ? ': box ' + x.missing.join(', ') : '') };
            });
            setIbLast(l => [...lines.reverse(), ...l]);
            const got = r.results.filter((x: any) => x.result === 'received' || x.result === 'received_short').length;
            if (awbs.length > 1) toast(got > 0, `${got} of ${awbs.length} received.`);
            await loadTransfers();
        } catch (err) { beep(false); toast(false, (err as Error).message); }
    }
    // scanned / typed AWB: show the boxes that were sent, all ticked; untick what did not arrive
    const ibScan = async (e: React.FormEvent) => {
        e.preventDefault();
        const a = clean(ibInput.current!.value); ibInput.current!.value = '';
        if (!a) return;
        const t = T.incoming.flatMap((m: any) => m.transfers).find((x: any) => x.status === 'pending' && x.bookings?.awb === a);
        const sent: number[] | null = t ? (t.pieces || (+t.bookings.pieces > 1 ? Array.from({ length: +t.bookings.pieces }, (_, i) => i + 1) : null)) : null;
        if (sent && sent.length > 1) {
            const pick = await pickBoxes(a, { title: 'Boxes that arrived', confirmText: 'Receive', only: sent });
            if (!pick) return;
            const got = pick.pieces || sent;
            return receive([a], got.length < sent.length ? { [a]: got } : {});
        }
        receive([a]);
    };
    const receiveAll = async (m: any) => {
        const left = m.transfers.filter((t: any) => t.status === 'pending').map((t: any) => t.bookings.awb);
        if (await confirm({ title: `Receive all ${left.length} on ${m.manifest_no}?`, message: 'Only do this after counting the boxes. Scanning each one is safer.', confirmText: 'Receive all' })) receive(left);
    };

    // ---------- new consolidation ----------
    const [cOpen, setCOpen] = useState(false);
    const [mode, setMode] = useState<Mode>('air');
    const [kind, setKind] = useState<Kind>('mawb');
    const pickMode = (m: Mode) => { setMode(m); setKind(KINDS[m][0][0]); };
    const blankC = { no: '', carrier: '', flight: '', size: '20GP', seal: '', voy: '', bl: '', eta: '', date: '', notes: '', boxStart: '', origin: '' };
    const [opsOn, setOpsOn] = useState(false);   // Operations staff unlocked with their PIN: loads for all branches
    const isHO = ['super_admin', 'head_office'].includes(session.role()) || opsOn;
    const [planOpen, setPlanOpen] = useState(() => isHO && params.get('plan') === '1');   // Home → "Plan a load"
    // "Plan a load" from the quick actions while already on this page: the page stays mounted, so open it here.
    const planAsked = params.get('plan') === '1';
    useEffect(() => {
        if (!planAsked || !isHO) return;
        if (tab !== 'mawb') showTab('mawb'); else setParams({ tab: 'mawb' }, { replace: true });
        setPlanOpen(true);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [planAsked]);
    const [cf, setCf] = useState(blankC);
    const cDest = useRef<ComboboxHandle>(null);
    const setC = (k: keyof typeof cf) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setCf(v => ({ ...v, [k]: e.target.value }));
    const newLoad = (land = '', m: Mode = mode) => { setCf(blankC); if (m !== mode) pickMode(m); setCOpen(true); void (land ? cDest.current?.setValue(land) : cDest.current?.clear()); };
    const createCons = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!cDest.current?.text.trim()) { toast(false, 'Choose the destination country.'); document.getElementById('cDest')?.focus(); return; }
        try {
            const origin = cf.origin || fromBranches.find(x => x.main_office)?.code || '';
            const r = await api('/api/consolidation', { method: 'POST', body: { action: 'create', ...(fromBranches.length && origin ? { origin_branch: origin } : {}), mode, kind, mawb: cf.no, box_start: cf.boxStart || undefined, carrier: cf.carrier, flight_no: cf.flight, departure_date: cf.date || null, dest_country: cDest.current?.text || '', notes: cf.notes,
                ...(kind === 'container' ? { container_size: cf.size, seal_no: cf.seal, vessel: cf.flight, voyage: cf.voy, bl_no: cf.bl, eta: cf.eta || null } : {}) } });
            setCOpen(false); toast(true, `${r.consolidation.mawb} created. Tick or scan shipments into it.`);
            await loadCons(); setWant(r.consolidation.id);
        } catch (err) { toast(false, (err as Error).message); }
    };

    // ---------- detail ----------
    const [toAdd, setToAdd] = useState<string[]>(() => [...new Set((params.get('add') || '').split(',').map(clean).filter(Boolean))]);   // ticked in All shipments
    const [adding, setAdding] = useState(false);
    useEffect(() => {
        const id = params.get('load'), add = params.get('add');
        if (id) setWant(Number(id));
        if (add) setToAdd([...new Set(add.split(',').map(clean).filter(Boolean))]);
        if (id || add) setParams({ tab: 'mawb' }, { replace: true });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [params.get('load'), params.get('add')]);   // also from the shipment card opened on this page
    const addTicked = async () => {
        const c = detail.consolidation;
        setAdding(true);
        try {
            const r = await api('/api/consolidation', { method: 'POST', body: { action: 'add', id: c.id, awbs: toAdd, pieces: {} } });
            beep(true); toast(true, r.added ? `${toAdd.length} shipment${toAdd.length === 1 ? '' : 's'} added to ${c.mawb}.` : 'Already inside.'); setToAdd([]);
            await openDetail(c.id, true); loadCons();
        } catch (e) { beep(false); toast(false, (e as Error).message); }
        setAdding(false);
    };
    const [detail, setDetail] = useState<any>(null);
    const detailRef = useRef<any>(null); detailRef.current = detail;
    const [dOpen, setDOpen] = useState(false);
    const [bulkOpen, setBulkOpen] = useState(false);
    const [bTarget, setBTarget] = useState(''), [bTicks, setBTicks] = useState<number[]>([]);
    const [bStatus, setBStatus] = useState('');
    const [bf, setBf] = useState({ agent: '', docket: '', loc: '', remark: '', at: '' });
    const bulkRef = useRef<HTMLDetailsElement>(null);
    async function openDetail(id: number | string, keepOpen = false) {
        let d: any;
        try { d = await api(`/api/consolidation?id=${encodeURIComponent(id)}`); } catch (e) { return toast(false, (e as Error).message); }
        d.costs = d.costs || []; d.allocation = d.allocation || [];
        setDetail(d); setBTarget(''); setBTicks([]);
        if (!keepOpen) { setDOpen(true); setTimeout(() => !d.consolidation.closed && dInput.current?.focus(), 50); }
    }
    const dScan = async (e: React.FormEvent) => {
        e.preventDefault();
        const list = clean(dInput.current!.value).split(/[,\s]+/).filter(Boolean); dInput.current!.value = '';
        if (!list.length) return;
        const d = detailRef.current, awbs: string[] = [], pieces: Record<string, number[]> = {};
        for (const a of list) {
            const pick = await pickBoxes(a, { title: `Add to ${d.consolidation.mawb}`, confirmText: 'Add boxes' });
            if (!pick) continue;
            awbs.push(pick.awb);
            if (pick.pieces) pieces[pick.awb] = pick.pieces;
        }
        if (!awbs.length) return;
        try {
            const r = await api('/api/consolidation', { method: 'POST', body: { action: 'add', id: d.consolidation.id, awbs, pieces } });
            beep(true); toast(true, r.added ? `${awbs.join(', ')} added.` : 'Already inside.');
            await openDetail(d.consolidation.id, true); loadCons();
        } catch (err) { beep(false); toast(false, (err as Error).message); }
    };
    const removeItem = async (awb: string) => {
        if (!await confirm({ title: `Remove ${awb}?`, message: `It is taken out of ${detail.consolidation.mawb}.`, confirmText: 'Remove' })) return;
        try { await api('/api/consolidation', { method: 'POST', body: { action: 'remove', id: detail.consolidation.id, awb } }); await openDetail(detail.consolidation.id, true); loadCons(); }
        catch (err) { toast(false, (err as Error).message); }
    };
    const closeToggle = async (c: { id: number; mawb: string; closed?: boolean } = detail.consolidation, count: number = detail.items.length) => {
        const closing = !c.closed;
        if (closing && !await confirm({ title: `Close ${c.mawb}?`, message: `${plural(count, 'shipment')}. Nothing can be added or removed until it is reopened.`, confirmText: 'Close' })) return;
        try { await api('/api/consolidation', { method: 'POST', body: { action: closing ? 'close' : 'reopen', id: c.id } }); if (dOpen) await openDetail(c.id, true); loadCons(); toast(true, closing ? 'Closed.' : 'Reopened.'); }
        catch (err) { return toast(false, (err as Error).message); }
        if (closing) askLeft(c.id);
    };
    // closing only stops adding: the boxes stay in stock until the load is sent out
    const [leaving, setLeaving] = useState<SendJob | null>(null);
    const [choices, setChoices] = useState<SendChoices>({ agents: [], statuses: [] });
    const askLeft = async (id: number, ask = true) => {
        let r: SendChoices & { load: (SendLoad & { origin_branch?: string }) | null };
        try { r = await api(`/api/stock?load=${id}`); } catch { return; }   // the load is closed; it can be sent out from Stock
        if (!r.load) return;
        if (ask && !await confirm({ title: 'Has it left?', message: `${r.load.mawb} is still in stock: ${plural(r.load.shipments, 'shipment')}, ${plural(r.load.boxes, 'box', 'boxes')}.`, confirmText: 'Sent out', cancelText: 'Not yet' })) return;
        setChoices(r); setLeaving({ branch: r.load.origin_branch, load: r.load });
    };
    // box numbers: where they start (401, D1…); boxes loaded get the next numbers. Renumber only before they are written on.
    const setBoxNumbers = async () => {
        const c = detail.consolidation;
        const start = window.prompt(c.box_start ? `Box numbers start at ${c.box_start}. New start (e.g. 401 or D1):` : 'Box numbers start at (e.g. 401 or D1):', c.box_start || '')?.trim();
        if (!start) return;
        let renumber = false;
        if (c.boxes_numbered > 0) {
            renumber = await confirm({ title: `Renumber all ${c.boxes_numbered} boxes from ${start.toUpperCase()}?`, message: 'Only if the numbers are not written on the boxes yet — every box gets a new number.', confirmText: 'Renumber', danger: true });
            if (!renumber) return;
        }
        try {
            const r = await api<{ numbered: number }>('/api/consolidation', { method: 'POST', body: { action: 'boxes', id: c.id, box_start: start, renumber } });
            toast(true, r.numbered ? `${r.numbered} boxes numbered from ${start.toUpperCase()}.` : `Box numbers will start at ${start.toUpperCase()}.`);
            await openDetail(c.id, true);
        } catch (err) { toast(false, (err as Error).message); }
    };
    const printDetail = () => {
        const c = detail.consolidation;
        printManifest(`${KIND_NAME[c.kind] || 'MAWB'} manifest — ${c.mawb}`,
            [['Shipping by', MODE_NAME[modeOf(c)]], ['Carrier', c.carrier], [tripLabel(modeOf(c)).replace(' no.', ''), c.flight_no || c.vessel], ['Voyage', c.voyage], ['B/L', c.bl_no], ['Size', c.container_size], ['Seal', c.seal_no], ['Departure', c.departure_date], ['ETA', c.eta], ['Destination', c.dest_country], ['Origin branch', c.origin_branch], ['Status', c.closed ? 'Closed' : 'Open']],
            detail.items.map((i: any) => ({ ...i, pieces: i.boxes_in ? `${i.in_pieces} of ${i.boxes_total}` : i.in_pieces, weight: i.in_weight || i.weight })));
    };
    // ---------- export with chosen columns (components/ManifestExport.tsx) ----------
    const [exp, setExp] = useState<{ title: string; fileName: string; meta: [string, unknown][]; rows: any[] } | null>(null);
    const exportDetail = () => {
        const c = detail.consolidation;
        setExp({ title: `${KIND_NAME[c.kind] || 'MAWB'} manifest — ${c.mawb}`, fileName: `manifest-${String(c.mawb).replace(/[^A-Za-z0-9-]+/g, '_')}`,
            meta: [['Shipping by', MODE_NAME[modeOf(c)]], ['Carrier', c.carrier], [tripLabel(modeOf(c)).replace(' no.', ''), c.flight_no || c.vessel], ['Departure', c.departure_date], ['Destination', c.dest_country], ['Origin branch', c.origin_branch]],
            rows: detail.items.map((i: any) => ({ ...i, load_kind: c.kind, load_mode: c.mode, pieces: i.boxes_in ? i.in_pieces : i.pieces, weight: i.in_weight || i.weight })) });
    };
    async function exportTransfer(id: number | string) {
        try {
            const { manifest: m, items } = await api(`/api/transfers?id=${encodeURIComponent(id)}`);
            setExp({ title: `Transfer manifest — ${m.manifest_no}`, fileName: `manifest-${String(m.manifest_no).replace(/[^A-Za-z0-9-]+/g, '_')}`,
                meta: [['From', bname(m.from_branch)], ['To', bname(m.to_branch)], ['Sent', fmt(m.created_at)], ['Vehicle', m.vehicle], ['Driver', m.driver], ['Seal', m.seal_no]],
                rows: items.map((t: any) => ({ ...t.bookings, current_status: t.status === 'received' ? 'Received' : 'In transit' })) });
        } catch (e) { toast(false, (e as Error).message); }
    }
    async function printTransfer(id: number | string) {
        try {
            const { manifest: m, items } = await api(`/api/transfers?id=${encodeURIComponent(id)}`);
            printManifest(`Transfer manifest — ${m.manifest_no}`,
                [['From', bname(m.from_branch)], ['To', bname(m.to_branch)], ['Sent', fmt(m.created_at) + (m.created_by_name ? ' by ' + m.created_by_name : '')], ['Vehicle', m.vehicle], ['Driver', m.driver], ['Seal', m.seal_no], ['Notes', m.notes]],
                items.map((t: any) => ({ ...t.bookings, current_status: t.status === 'received' ? 'Received' : 'In transit' })), true);
        } catch (e) { toast(false, (e as Error).message); }
    }
    // status for everything inside, or one shipment (its boxes inside ticked)
    const st = statuses.find(x => x.code === (bStatus || statuses[0]?.code)) || { requires: [] };
    const pickTarget = (awb: string) => {
        setBTarget(awb);
        const it = detail.items.find((i: any) => i.awb === awb);
        setBTicks(it && it.boxes_total > 1 ? it.boxes.filter((b: any) => !it.boxes_in || it.boxes_in.includes(b.piece_no)).map((b: any) => b.piece_no) : []);
    };
    const rowUpdate = (awb: string) => { pickTarget(awb); setBulkOpen(true); setTimeout(() => bulkRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 0); };
    const applyStatus = async () => {
        const s = statuses.find(x => x.code === (bStatus || statuses[0]?.code)); if (!s) return;
        const items = bTarget ? detail.items.filter((i: any) => i.awb === bTarget) : detail.items;
        const awbs = items.map((i: any) => i.awb), pieces: Record<string, number[]> = {};
        if (bTarget) {
            if (items[0].boxes_total > 1) { if (!bTicks.length) return toast(false, 'Tick at least one box.'); if (bTicks.length < items[0].boxes_total) pieces[bTarget] = [...bTicks].sort((a, b) => a - b); }
        } else items.forEach((i: any) => { if (i.boxes_in) pieces[i.awb] = i.boxes_in; });   // only the boxes inside move
        if (!await confirm({ title: `Set ${bTarget ? bTarget : awbs.length + ' shipment(s)'} to “${s.label}”?`, message: bTarget ? (pieces[bTarget] ? `Boxes ${pieces[bTarget].join(', ')} only.` : 'All boxes.') : `Everything in ${detail.consolidation.mawb}.`, confirmText: 'Update' })) return;
        try {
            const r = await api('/api/status', { method: 'POST', body: { awbs, pieces, code: s.code, location: bf.loc, remark: [bf.remark, `${detail.consolidation.kind.toUpperCase()}: ${detail.consolidation.mawb}`].filter(Boolean).join(' • '), fwd_agent: bf.agent, fwd_docket: bf.docket, mawb: detail.consolidation.mawb, event_at: bf.at ? new Date(bf.at).toISOString() : undefined } });
            toast(true, `${r.updated ?? awbs.length} updated to ${s.label}.`);
            await openDetail(detail.consolidation.id, true);
        } catch (err) { toast(false, (err as Error).message); }
    };

    // ---------- costs ----------
    const canCost = session.role() !== 'staff';
    const [parties, setParties] = useState<any[] | null>(null);
    const [costOpen, setCostOpen] = useState(false);
    const blankK = { type: 'freight', party: '', amt: '', pay: 'credit', ref: '', desc: '' };
    const [kf, setKf] = useState(blankK);
    const kAmt = useRef<HTMLInputElement>(null);
    const setK = (k: keyof typeof kf) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setKf(v => ({ ...v, [k]: e.target.value }));
    const costAdd = async () => {
        if (!parties) { try { setParties((await api('/api/accounts?view=parties')).parties.filter((p: any) => p.active)); } catch { setParties([]); } }
        setCostOpen(true); setTimeout(() => kAmt.current?.focus(), 0);
    };
    const saveCost = async (e: React.FormEvent) => {
        e.preventDefault();
        // a Main Office load: its bill is a Main Office bill, split across the branches there (with the Main Office PIN)
        if (detail.consolidation.main_office) {
            const t = hrefFor('main-office.html');
            const qs = '?' + new URLSearchParams({ split: String(detail.consolidation.id), amount: kf.amt, type: kf.type, supplier: kf.party, ref: kf.ref, desc: kf.desc }).toString();
            setKf(blankK); setCostOpen(false); setDOpen(false);
            document.querySelectorAll('[data-dirty="1"]').forEach(markClean);   // the amount goes with it: nothing is lost
            if ('to' in t) navigate(t.to + qs); else location.assign(t.href + qs);
            return;
        }
        try {
            const r = await api('/api/accounts', { method: 'POST', body: { action: 'cost_bill', branch: detail.consolidation.origin_branch, consolidation_id: detail.consolidation.id, cost_type: kf.type, supplier_id: kf.party || null, amount: kf.amt, pay_method: kf.pay, bill_ref: kf.ref, description: kf.desc } });
            const sh: any[] = r.shares || [];
            toast(true, sh.length > 1 ? `${r.bill_no} saved — shared: ${sh.map(x => `${x.branch} ${(+x.amount).toFixed(3)}`).join(' · ')}. Each branch carries its share.` : `${r.bill_no} saved — split across ${detail.items.length} shipment(s).`);
            setKf(blankK); setCostOpen(false);
            await openDetail(detail.consolidation.id, true);
        } catch (err) { toast(false, (err as Error).message); }
    };
    const money = (cur: string, v: unknown) => `${cur} ${(+(v as number) || 0).toFixed(3)}`;

    const c = detail?.consolidation, items: any[] = detail?.items || [];
    const curTarget = items.find(i => i.awb === bTarget);
    const costTotal = (detail?.costs || []).reduce((s: number, k: any) => s + +k.amount, 0);
    const isSea = kind === 'container';

    const popups = <>
        <ClosedLoads open={closedOpen} cons={cons || []} stock={stock} onClose={() => setClosedOpen(false)} onOpen={openDetail} onSend={id => askLeft(id, false)} />
        <Modal id="consModal" open={cOpen} onClose={() => setCOpen(false)} panelClassName="max-w-lg" form={{ id: 'consForm', onSubmit: createCons }}>
            <div className="flex justify-between items-start pb-4 border-b border-gray-100 gap-4">
                <div><h3 className="text-lg font-extrabold">New load</h3><p className="text-xs text-gray-400 mt-0.5">Group shipments under one MAWB, container, truck or bag.</p></div>
                <CloseX />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 my-5 overflow-y-auto custom-scrollbar">
                <div className="sm:col-span-2"><p className="ui-label">Shipping by</p>
                    <div id="cMode" role="radiogroup" aria-label="Shipping by" className="grid grid-cols-3 gap-1.5 bg-[#F8F8FA] p-1.5 rounded-full">
                        {MODES.map(m => <button key={m.key} type="button" role="radio" aria-checked={mode === m.key} data-mode={m.key} onClick={() => pickMode(m.key)}
                            className={`py-2 rounded-full text-xs font-extrabold inline-flex items-center justify-center gap-1.5 ${mode === m.key ? 'bg-[#111827] text-white' : 'text-gray-500'}`}><Icon name={m.icon} cls="w-4 h-4" />{m.label}</button>)}
                    </div></div>
                <div className="sm:col-span-2"><p className="ui-label">Load type</p>
                    <div className="grid grid-cols-2 gap-1.5 bg-[#F8F8FA] p-1.5 rounded-full">
                        {KINDS[mode].map(([k, l]) => <button key={k} type="button" className="opt py-2 rounded-full text-xs font-extrabold" data-kind={k} aria-pressed={kind === k} onClick={() => setKind(k)}>{l}</button>)}
                    </div></div>
                {fromBranches.length > 0 && <div className="sm:col-span-2"><label className="ui-label" htmlFor="cOrigin">From branch</label>
                    <select id="cOrigin" className="field" value={cf.origin || fromBranches.find(x => x.main_office)?.code || ''} onChange={setC('origin')}>
                        {!fromBranches.some(x => x.main_office) && <option value="">Choose</option>}
                        {fromBranches.map(x => <option key={x.code} value={x.code}>{`${x.name}${x.main_office ? ' (Main Office)' : ''}`}</option>)}
                    </select>
                    <p className="text-[11px] text-gray-400 mt-1">The branch the load leaves from. A Main Office load's costs are entered on the Main Office page.</p></div>}
                <div className="sm:col-span-2"><label className="ui-label" htmlFor="cNo" id="cNoLabel">{numberLabel(kind)} <span className="req">*</span></label>
                    <input id="cNo" className="field font-mono uppercase" placeholder={numberHint(kind)} required value={cf.no} onChange={setC('no')} /></div>
                <div><label className="ui-label" htmlFor="cBoxStart">Box numbers start at</label><input id="cBoxStart" className="field font-mono uppercase" placeholder="e.g. 401 or D1 (optional)" maxLength={12} value={cf.boxStart} onChange={setC('boxStart')} /></div>
                <div><label className="ui-label" htmlFor="cCarrier" id="cCarrierLabel">{carrierLabel(mode)}</label><input id="cCarrier" className="field" placeholder={carrierHint(mode)} value={cf.carrier} onChange={setC('carrier')} /></div>
                <div><label className="ui-label" htmlFor="cFlight" id="cFlightLabel">{tripLabel(mode)}</label><input id="cFlight" className="field" placeholder={tripHint(mode)} value={cf.flight} onChange={setC('flight')} /></div>
                <div data-sea="" className={isSea ? '' : 'hidden'}><label className="ui-label" htmlFor="cSize">Container size</label><select id="cSize" className="field" value={cf.size} onChange={setC('size')}><option>20GP</option><option>40GP</option><option>40HC</option><option>45HC</option><option>LCL</option></select></div>
                <div data-sea="" className={isSea ? '' : 'hidden'}><label className="ui-label" htmlFor="cSeal">Seal no.</label><input id="cSeal" className="field" value={cf.seal} onChange={setC('seal')} /></div>
                <div data-sea="" className={isSea ? '' : 'hidden'}><label className="ui-label" htmlFor="cVoy">Voyage</label><input id="cVoy" className="field" value={cf.voy} onChange={setC('voy')} /></div>
                <div data-sea="" className={isSea ? '' : 'hidden'}><label className="ui-label" htmlFor="cBl">B/L no.</label><input id="cBl" className="field" value={cf.bl} onChange={setC('bl')} /></div>
                <div data-sea="" className={isSea ? '' : 'hidden'}><label className="ui-label" htmlFor="cEta">ETA</label><input id="cEta" type="date" className="field" value={cf.eta} onChange={setC('eta')} /></div>
                <div><label className="ui-label" htmlFor="cDate">Departure</label><input id="cDate" type="date" className="field" value={cf.date} onChange={setC('date')} /></div>
                <div><label className="ui-label" htmlFor="cDest">Destination country <span className="req">*</span></label><Combobox ref={cDest} load={countryItems} inputProps={{ id: 'cDest', className: 'field', placeholder: 'Select' }} /></div>
                <div className="sm:col-span-2"><label className="ui-label" htmlFor="cNotes">Notes</label><input id="cNotes" className="field" placeholder="Optional" value={cf.notes} onChange={setC('notes')} /></div>
            </div>
            <div className="flex justify-end gap-2 pt-4 border-t border-gray-100">
                <CancelBtn />
                <button className="btn btn-dark">Create</button>
            </div>
        </Modal>

        <Modal id="detailModal" open={dOpen} onClose={() => setDOpen(false)} panelClassName="max-w-3xl">
            <div className="flex justify-between items-start pb-4 border-b border-gray-100 gap-4">
                <div className="min-w-0"><p id="dKind" className="sd-label">{c ? `${MODE_NAME[modeOf(c)]} · ${c.kind === 'bag' ? 'Bag' : c.kind === 'container' ? `Container${c.container_size ? ' · ' + c.container_size : ''}` : c.kind === 'truck' ? 'Truck' : 'Master airway bill'}` : ''}</p>
                    <h3 id="dNo" className="text-xl font-extrabold font-mono truncate">{c?.mawb}</h3>
                    {c && <p id="dBoxes" className="text-xs mt-0.5"><span className="font-bold text-gray-600">{c.box_range ? `Box nos. ${c.box_range}` : c.box_start ? `Box numbers from ${c.box_start}` : 'No box numbers'}</span>
                        {!c.closed && <button type="button" id="dBoxBtn" className="ml-2 font-extrabold text-[#E86D58] hover:underline" onClick={setBoxNumbers}>{c.box_start ? 'Change' : 'Set box numbers'}</button>}</p>}
                    <p id="dMeta" className="text-xs text-gray-400 mt-0.5">{c ? [c.carrier, c.flight_no || c.vessel, c.voyage && 'Voy ' + c.voyage, c.bl_no && 'B/L ' + c.bl_no, c.seal_no && 'Seal ' + c.seal_no, c.departure_date, c.eta && 'ETA ' + c.eta, c.dest_country, c.origin_branch].filter(Boolean).join(' · ') || '—' : ''}</p></div>
                <CloseX />
            </div>
            <div className="my-5 space-y-4 overflow-y-auto custom-scrollbar pr-1">
                <div className="grid grid-cols-3 gap-3">
                    <div className="bg-[#F8F8FA] rounded-2xl p-3"><p className="sd-label">Shipments</p><p id="dShip" className="text-xl font-extrabold">{items.length}</p></div>
                    <div className="bg-[#F8F8FA] rounded-2xl p-3"><p className="sd-label">Pieces</p><p id="dPcs" className="text-xl font-extrabold">{items.reduce((s, i) => s + (+i.in_pieces || 0), 0)}</p></div>
                    <div className="bg-[#F8F8FA] rounded-2xl p-3"><p className="sd-label">Weight</p><p id="dKg" className="text-xl font-extrabold">{`${Math.round(items.reduce((s, i) => s + (+i.in_weight || 0), 0) * 100) / 100} kg`}</p></div>
                </div>
                {toAdd.length > 0 && c && !c.closed && <button type="button" id="dAddTicked" className="btn btn-coral w-full" disabled={adding} onClick={addTicked}><Icon name="plus" />{`Add ${toAdd.length === 1 ? toAdd[0] : `the ${toAdd.length} ticked shipments`}, all boxes`}</button>}
                <form id="dScan" className={`flex flex-col sm:flex-row gap-2${c?.closed ? ' hidden' : ''}`} onSubmit={dScan}>
                    <ScanInput ref={dInput} mode="submit" continuous inputProps={{ id: 'dInput', className: 'field scan', placeholder: 'Scan AWB to add', autoComplete: 'off', 'aria-label': 'AWB to add' }} />
                    <button className="btn btn-dark">Add</button>
                </form>
                <div className="bg-white rounded-[1.5rem] border border-gray-100 overflow-hidden">
                    <table className="rtable w-full text-xs">
                        <thead><tr className="text-[10px] text-gray-400 uppercase text-left border-b border-gray-100">
                            <th className="p-3 pl-4 font-extrabold">AWB</th><th className="p-3 font-extrabold">Receiver</th><th className="p-3 font-extrabold">Dest.</th><th className="p-3 font-extrabold">Boxes / kg</th><th className="p-3 font-extrabold">Status</th><th className="p-3 w-10"></th>
                        </tr></thead>
                        <tbody id="dRows" className="divide-y divide-gray-100">
                            {detail && (items.length ? items.map(i => (
                                <tr key={i.awb}>
                                    <td className="p-3 pl-4 font-extrabold font-mono" data-label="AWB">{i.awb}</td>
                                    <td className="p-3" data-label="Receiver">{i.consignee || '—'}</td>
                                    <td className="p-3" data-label="Dest.">{i.dest_city || i.dest_country || '—'}</td>
                                    <td className="p-3" data-label="Boxes / kg">{i.box_labels && <span className="block font-mono font-extrabold text-[11px] text-[#111827]" data-box-labels>{`#${i.box_labels}`}</span>}<span className={i.boxes_in ? 'text-[#D55C48] font-extrabold' : ''}>{`${i.in_pieces}${i.boxes_in ? ` of ${i.boxes_total}` : ''}`}</span>{` / ${i.in_weight || i.weight || '—'}`}{i.boxes_in && <span className="block text-[10px] text-gray-400">{`Box ${i.boxes_in.join(', ')}`}</span>}</td>
                                    <td className="p-3" data-label="Status"><span className="pill-tag pill-gray">{i.current_status || ''}</span></td>
                                    <td className="p-3 pr-4 text-right whitespace-nowrap" data-label=""><button type="button" className="btn btn-light btn-sm" data-row-update={i.awb} onClick={() => rowUpdate(i.awb)}>Update</button>{!c.closed && <>{' '}<button type="button" className="icon-btn" title="Remove" data-remove={i.awb} onClick={() => removeItem(i.awb)}><Icon name="x" cls="w-3.5 h-3.5" /></button></>}</td></tr>
                            )) : <tr><td colSpan={6} className="p-8 text-center text-gray-400">Empty — scan shipments to add them.</td></tr>)}
                        </tbody>
                    </table>
                </div>
                <details id="bulkBox" ref={bulkRef} open={bulkOpen} onToggle={e => setBulkOpen((e.target as HTMLDetailsElement).open)} className={`bg-[#F8F8FA] rounded-[1.5rem] p-4${detail && !items.length ? " hidden" : ""}`}>
                    <summary className="cursor-pointer text-xs font-extrabold">Update status — everything inside, or one shipment</summary>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3">
                        <div className="sm:col-span-2"><label className="ui-label" htmlFor="bTarget">Apply to</label><select id="bTarget" className="field" value={bTarget} onChange={e => pickTarget(e.target.value)}>
                            <option value="">{`Everything inside (${items.length} shipments)`}</option>{items.map(i => <option key={i.awb} value={i.awb}>{`${i.awb} only · ${i.consignee || ''}`}</option>)}</select></div>
                        <div id="bBoxes" className={`sm:col-span-2 ${curTarget && curTarget.boxes_total > 1 ? '' : 'hidden '}flex flex-wrap gap-2`}>
                            {curTarget && curTarget.boxes_total > 1 && curTarget.boxes.map((b: any) => <label key={b.piece_no} className="flex items-center gap-2 bg-white rounded-xl px-3 py-2 text-xs font-bold border border-gray-100 cursor-pointer"><input type="checkbox" className="w-4 h-4 accent-[#E86D58]" value={b.piece_no} checked={bTicks.includes(b.piece_no)} onChange={e => setBTicks(t => e.target.checked ? [...t, b.piece_no] : t.filter(x => x !== b.piece_no))} />{`Box ${b.piece_no}`}<span className="text-[10px] text-gray-400 font-medium">{b.status || ''}</span></label>)}
                        </div>
                        <div className="sm:col-span-2"><label className="ui-label" htmlFor="bStatus">New status</label><select id="bStatus" className="field" value={bStatus || statuses[0]?.code || ''} onChange={e => setBStatus(e.target.value)}>
                            {statuses.map(s => <option key={s.code} value={s.code}>{(s.is_exception ? '⚠ ' : '') + s.label}</option>)}</select></div>
                        <div data-need="agent_docket" className={st.requires.includes('agent_docket') ? '' : 'hidden'}><label className="ui-label" htmlFor="bAgent">Forwarding agent</label><PartyPick id="bAgent" title="Forwarding agent" placeholder="Choose or type" allowCustom value={bf.agent} onChange={v => setBf(x => ({ ...x, agent: v }))} options={courierOptions(agents, ['SMSA', 'Aramex', 'DHL', 'FedEx', 'UPS'])} /></div>
                        <div data-need="agent_docket" className={st.requires.includes('agent_docket') ? '' : 'hidden'}><label className="ui-label" htmlFor="bDocket">Agent docket no.</label>
                            <ScanInput mode="fill" inputProps={{ id: 'bDocket', className: 'field', 'aria-label': 'agent docket number', autoComplete: 'off', placeholder: 'Scan or type', value: bf.docket, onChange: e => setBf({ ...bf, docket: e.target.value }) }} /></div>
                        <div className="sm:col-span-2"><label className="ui-label" htmlFor="bAt">Date &amp; time</label><input id="bAt" type="datetime-local" className="field" value={bf.at} max={new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 16)} onChange={e => setBf({ ...bf, at: e.target.value })} /><p className="text-[10px] text-gray-400 mt-1">Leave empty for now.</p></div>
                        <div><label className="ui-label" htmlFor="bLoc">Location</label><input id="bLoc" className="field" placeholder="Optional" value={bf.loc} onChange={e => setBf({ ...bf, loc: e.target.value })} /></div>
                        <div><label className="ui-label" htmlFor="bRemark">Note</label><input id="bRemark" className="field" placeholder="Optional" value={bf.remark} onChange={e => setBf({ ...bf, remark: e.target.value })} /></div>
                        <button id="bApply" type="button" className="btn btn-dark sm:col-span-2" onClick={applyStatus}><Icon name="refresh" />Update</button>
                    </div>
                </details>
                <section id="costBox" className={`${canCost && detail ? '' : 'hidden '}bg-white rounded-[1.5rem] border border-gray-100 p-4 space-y-3`}>
                    <div className="flex items-center justify-between gap-2"><span className="sd-label">Costs · split by <span id="costBasis">{c ? (c.kind === 'container' ? 'CBM (box dimensions)' : 'chargeable weight') : ''}</span></span>
                        <button id="costAdd" type="button" className="btn btn-light btn-sm" onClick={costAdd}><Icon name="plus" />Add cost</button></div>
                    {detail && canCost && (detail.branch_shares || []).length > 1 && <p id="branchShares" className="text-[11px] text-gray-500">{'Shipments from several branches — each bill here is shared: '}{detail.branch_shares.map((s: any, i: number) => <span key={s.branch}>{i ? ' · ' : ''}<b>{s.name}</b>{` ${Math.round(s.share * 1000) / 10}%`}</span>)}{'. Each branch carries its share as its own cost.'}</p>}
                    <form id="costForm" className={`${costOpen ? '' : 'hidden '}grid grid-cols-1 sm:grid-cols-3 gap-3 bg-[#F8F8FA] rounded-2xl p-3`} onSubmit={saveCost}>
                        <div><label className="ui-label" htmlFor="kType">Cost</label><select id="kType" className="field" value={kf.type} onChange={setK('type')}><option value="freight">Freight (airline / shipping line)</option><option value="customs">Customs &amp; clearance</option><option value="trucking">Trucking / transport</option><option value="handling">Handling / terminal</option><option value="other">Other</option></select></div>
                        <div><label className="ui-label" htmlFor="kParty">Agent</label><PartyPick id="kParty" none="No agent" value={kf.party} onChange={v => setKf(x => ({ ...x, party: v }))} options={partyOptions((parties || []).filter(p => p.kind !== 'supplier'))} /></div>
                        <div><label className="ui-label" htmlFor="kAmt">Amount</label><input id="kAmt" ref={kAmt} type="number" min="0" step="0.001" className="field" required value={kf.amt} onChange={setK('amt')} /></div>
                        {c?.main_office
                            ? <div><p className="ui-label">Paid by</p><p className="field flex items-center text-gray-500 !text-xs">Main Office, on credit</p></div>
                            : <div><label className="ui-label" htmlFor="kPay">Paid by</label><select id="kPay" className="field" value={kf.pay} onChange={setK('pay')}><option value="credit">On credit (pay agent later)</option><option value="bank">Bank</option><option value="cash">Cash</option><option value="card">Card</option></select></div>}
                        <div><label className="ui-label" htmlFor="kRef">Their bill no.</label><input id="kRef" className="field" value={kf.ref} onChange={setK('ref')} /></div>
                        <div><label className="ui-label" htmlFor="kDesc">Note</label><input id="kDesc" className="field" value={kf.desc} onChange={setK('desc')} /></div>
                        <div className="sm:col-span-3 flex justify-end gap-2"><button type="button" className="btn btn-light btn-sm" id="costCancel" onClick={() => setCostOpen(false)}>Cancel</button><button className="btn btn-dark btn-sm">{c?.main_office ? 'Continue on Main Office page' : 'Save cost'}</button></div>
                    </form>
                    <div id="costList" className="space-y-1.5">
                        {detail && canCost && (detail.costs.length ? detail.costs.map((k: any) => (
                            <div key={k.bill_no} className="flex items-center justify-between gap-3 text-xs bg-[#F8F8FA] rounded-xl px-3 py-2">
                                <span><b>{k.bill_no}</b>{` · ${k.cost_type}${k.suppliers?.name ? ' · ' + k.suppliers.name : ''}${k.bill_ref ? ' · bill ' + k.bill_ref : ''}${k.description ? ' · ' + k.description : ''}`}{k.split && (k.cost_bill_shares || []).length > 0 && <span className="block text-gray-400 mt-0.5">{'shared: ' + k.cost_bill_shares.map((x: any) => `${x.branch_code} ${(+x.amount).toFixed(3)}`).join(' · ')}</span>}</span>
                                <span className="font-extrabold tabular-nums whitespace-nowrap">{money(k.currency, k.amount) + ' '}<span className={`pill-tag ${k.status === 'paid' ? 'pill-green' : 'pill-amber'}`}>{k.expense ? 'expense' : k.status === 'unpaid' ? 'owed' : k.status}</span></span></div>
                        )) : <p className="text-xs text-gray-400">No costs yet — add the airline / shipping line, customs, trucking bills here.</p>)}
                    </div>
                    <div id="allocBox">
                        {detail && canCost && detail.allocation.length > 0 && <>
                            <p className="sd-label mt-2 mb-1">{`Cost per shipment (total ${money(detail.costs[0]?.currency || '', costTotal)})`}</p>
                            <table className="w-full text-xs"><tbody>{detail.allocation.map((a: any) => (
                                <tr key={a.awb} className="border-t border-gray-100"><td className="py-1.5 font-mono font-bold">{a.awb}</td>
                                    <td className="py-1.5 text-gray-500">{`${(+a.basis).toFixed(c.kind === 'container' ? 3 : 2)} ${c.kind === 'container' ? 'CBM' : 'kg'}`}</td><td className="py-1.5 text-gray-500">{`${(a.share * 100).toFixed(1)}%`}</td>
                                    <td className="py-1.5 text-right font-extrabold tabular-nums">{money(a.currency, a.allocated)}</td></tr>
                            ))}</tbody></table></>}
                    </div>
                </section>
            </div>
            <div className="flex flex-wrap justify-between gap-2 pt-4 border-t border-gray-100">
                <button id="dPrint" type="button" className="btn btn-light" onClick={printDetail}><Icon name="clipboard" />Print manifest</button>
                <button id="dExport" type="button" className="btn btn-light" onClick={exportDetail}><Icon name="download" />Export</button>
                <button id="dClose" type="button" className="btn btn-dark" onClick={() => closeToggle()}>{c && (c.closed ? <><Icon name="refresh" />Reopen</> : <><Icon name="check" />{`Close ${(KIND_NAME[c.kind] || 'MAWB').toLowerCase()}`}</>)}</button>
            </div>
        </Modal>
        
        {isHO && <LoadPlanner open={planOpen} onClose={() => setPlanOpen(false)} onCreated={async (id) => { await loadCons(); setWant(id); }} />}
        {/* last, so it opens above the consolidation window */}
        {exp && <ManifestExport open onClose={() => setExp(null)} title={exp.title} fileName={exp.fileName} meta={exp.meta} rows={exp.rows} />}
        <SendOut job={leaving} {...choices} onClose={() => setLeaving(null)} onDone={() => { setLeaving(null); if (dOpen && detail) openDetail(detail.consolidation.id, true); loadCons(); }} />
    </>;

    const board = tab === 'mawb';
    const pageTab = (t: Tab, name: string, n = 0) => <button type="button" className={`flex-none min-h-[44px] -mb-px border-b-[3px] text-[14px] font-bold whitespace-nowrap ${tab === t ? 'border-coral-500 text-[#111827]' : 'border-transparent text-[#5F6675] hover:text-[#111827]'}`} data-tab={t} role="tab" aria-selected={tab === t} onClick={() => showTab(t)}>{name}{n > 0 && <span data-count={t} className="ml-2 text-[#B5432F] tabular-nums">{n}</span>}</button>;
    const branchName = board ? (place === 'ALL' ? 'All branches' : bname(place)) : bname(actBranch) || 'Choose the branch';
    return (
        <AppFrame after={popups}>
            <div data-loads-page className={`flex-1 min-h-0 pr-1 custom-scrollbar ${board ? 'overflow-auto max-lg:pb-28 lg:flex lg:flex-col [&>*]:shrink-0' : 'overflow-y-auto pb-24 lg:pb-4'}`}>
                <div className="flex flex-wrap items-end gap-x-6 border-b border-[#ECECF0] mb-1"><div role="tablist" aria-label="Loads" className="flex gap-8 max-lg:gap-5">{pageTab('mawb', 'Loads')}{pageTab('outbound', 'Send to a branch')}{pageTab('inbound', 'Receive', pendingIn)}</div>
                    {board && <button type="button" id="closedOpen" onClick={() => setClosedOpen(true)} className="ml-auto max-lg:order-last flex-none min-h-[44px] text-[13px] font-bold text-[#5F6675] hover:text-[#111827] whitespace-nowrap">Closed loads</button>}
                    {T.can_switch && <label id="branchPick" className={`${board ? '' : 'lg:ml-auto '}relative flex items-center gap-1.5 min-h-[44px] min-w-0 text-[14px] font-extrabold rounded-xl focus-within:outline focus-within:outline-2`}><span className="truncate">{branchName}</span><Icon name="chevDown" cls="w-4 h-4 flex-none" />
                        <select id="actBranch" aria-label="Working at" className="absolute inset-0 w-full h-full opacity-0 cursor-pointer text-[16px]" value={board ? place : actBranch} onChange={e => { if (board) { setPlace(e.target.value); return; } setBatch(new Set()); setActBranch(e.target.value); loadTransfers(e.target.value); }}>
                            {board && <option value="ALL">All branches</option>}{T.branches.map((b: any) => <option key={b.branch_code} value={b.branch_code}>{`${b.branch_name} (${b.branch_code})`}</option>)}
                        </select></label>}</div>

                {(() => {   // cargo stock at this location, box level: on hand, on the way in, on the way out
                    const boxesOf = (t: any) => t.pieces ? t.pieces.length : +t.bookings?.pieces || 1;
                    const onHand = T.held.reduce((n: number, h: any) => n + (+h.pieces || 0), 0), kg = T.held.reduce((n: number, h: any) => n + (+h.weight || 0), 0);
                    const inBoxes = T.incoming.reduce((n: number, m: any) => n + (m.transfers || []).filter((t: any) => t.status === 'pending').reduce((k: number, t: any) => k + boxesOf(t), 0), 0);
                    const outShip = T.outgoing.reduce((n: number, m: any) => n + (m.transfers || []).filter((t: any) => t.status === 'pending').length, 0);
                    const cell = (label: string, value: string, sub: string) => <div className="bg-white rounded-2xl border border-gray-100 px-4 py-3"><p className="sd-label">{label}</p><p className="text-xl font-extrabold tabular-nums">{value}</p><p className="text-[11px] text-gray-400">{sub}</p></div>;
                    return <div id="cargoStock" className={`${board ? 'hidden ' : ''}grid grid-cols-1 sm:grid-cols-3 gap-3 my-5`}>
                        {cell(`Cargo on hand · ${bname(T.branch) || T.branch || ''}`, `${onHand} box${onHand === 1 ? '' : 'es'}`, `${T.held.length} shipment${T.held.length === 1 ? '' : 's'} · ${Math.round(kg * 100) / 100} kg`)}
                        {cell('Coming in', `${inBoxes} box${inBoxes === 1 ? '' : 'es'}`, `${T.incoming.length} manifest${T.incoming.length === 1 ? '' : 's'} on the way here`)}
                        {cell('Sent, not yet received', `${outShip} shipment${outShip === 1 ? '' : 's'}`, 'Left this stock when sent')}
                    </div>;
                })()}
                <OpsUnlock onChange={(on) => { if (on !== opsOn) { setOpsOn(on); loadCons(); } }} />
                <section key={'o' + (tab === 'outbound' ? fade : '')} data-panel="outbound" className={`${tab === 'outbound' ? '' : 'hidden '}grid grid-cols-1 xl:grid-cols-5 gap-5 ui-fade`}>
                    <div className="xl:col-span-3 space-y-4">
                        <div className="bg-[#F8F8FA] rounded-[2rem] p-5 lg:p-6 space-y-4">
                            <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-2"><span className="w-6 h-6 rounded-full bg-[#111827] text-white text-[11px] font-extrabold flex items-center justify-center">1</span><span className="font-extrabold text-xs uppercase tracking-wider">Scan shipments to send</span></div>
                                <span id="obCount" className="pill-tag pill-dark">{`${batch.size} selected`}</span>
                            </div>
                            <form id="obScan" className="flex flex-col sm:flex-row gap-2" onSubmit={obScan}>
                                <ScanInput ref={obInput} mode="submit" continuous inputProps={{ id: 'obInput', className: 'field scan', placeholder: 'Scan or type AWB', autoComplete: 'off', 'aria-label': 'AWB', enterKeyHint: 'go' }} />
                                <button className="btn btn-dark">Add</button>
                            </form>
                            <div className="bg-white rounded-[1.5rem] border border-gray-100 overflow-hidden">
                                <div className="flex items-center justify-between px-4 py-3 border-b border-gray-100">
                                    <span className="sd-label">Held at this branch</span>
                                    <input id="obFilter" className="field !py-1.5 !w-44 text-xs" placeholder="Filter…" aria-label="Filter" value={obFilter} onChange={e => setObFilter(e.target.value)} />
                                </div>
                                <div className="max-h-[420px] overflow-y-auto custom-scrollbar">
                                    <table className="rtable w-full text-xs">
                                        <thead><tr className="text-[10px] text-gray-400 uppercase text-left border-b border-gray-100">
                                            <th className="p-3 pl-4 w-10"><input id="obAll" type="checkbox" className="w-4 h-4" aria-label="Select all" checked={obRows.length > 0 && obRows.every((b: any) => batch.has(b.awb))}
                                                onChange={e => { const on = e.target.checked; setBatch(s => { const x = new Set(s); obRows.forEach((b: any) => on ? x.add(b.awb) : x.delete(b.awb)); return x; }); }} /></th>
                                            <th className="p-3 font-extrabold">AWB</th><th className="p-3 font-extrabold">Receiver</th><th className="p-3 font-extrabold">Destination</th><th className="p-3 font-extrabold">Status</th>
                                        </tr></thead>
                                        <tbody id="obRows" className="divide-y divide-gray-100">
                                            {obRows.length ? obRows.map((b: any) => (
                                                <tr key={b.awb} className={batch.has(b.awb) ? 'bg-[#FFF5F3]' : ''}>
                                                    <td className="p-3 pl-4" data-label=""><input type="checkbox" className="w-4 h-4" data-ob={b.awb} checked={batch.has(b.awb)} aria-label={`Select ${b.awb}`}
                                                        onChange={async e => { if (e.target.checked) await addOutbound(b.awb); else { setBatch(s => { const x = new Set(s); x.delete(b.awb); return x; }); setObPieces(p => { const x = { ...p }; delete x[b.awb]; return x; }); } }} /></td>
                                                    <td className="p-3 font-extrabold font-mono" data-label="AWB">{b.awb}</td>
                                                    <td className="p-3" data-label="Receiver">{b.consignee || '—'}{+b.pieces > 1 && <button type="button" onClick={() => reBoxOut(b.awb)} className={`block text-[10px] font-extrabold ${obPieces[b.awb] ? 'text-[#D55C48]' : 'text-gray-400'} hover:underline`}>{(obPieces[b.awb] ? `Boxes ${obPieces[b.awb].join(', ')} of ${b.boxes_total || b.pieces}` : +b.boxes_total > +b.pieces ? `Boxes ${b.boxes.join(', ')} here (of ${b.boxes_total})` : `${b.pieces} boxes`) + (batch.has(b.awb) ? ' · change' : '')}</button>}</td>
                                                    <td className="p-3" data-label="Destination">{[b.dest_city, b.dest_country].filter(Boolean).join(', ') || '—'}</td>
                                                    <td className="p-3" data-label="Status"><span className="pill-tag pill-gray">{b.current_status || ''}</span></td></tr>
                                            )) : <EmptyRow cols={5} icon="box" title={q ? 'No match.' : 'No shipments at this branch right now.'} hint={q ? 'Check the number or clear the search.' : 'Booked shipments wait here until they go into a load or a transfer.'} />}
                                        </tbody>
                                    </table>
                                </div>
                            </div>
                        </div>
                    </div>
                    <div className="xl:col-span-2 space-y-4">
                        <form id="obForm" className="bg-[#F8F8FA] rounded-[2rem] p-5 lg:p-6 space-y-4" onSubmit={obSend}>
                            <div className="flex items-center gap-2"><span className="w-6 h-6 rounded-full bg-[#111827] text-white text-[11px] font-extrabold flex items-center justify-center">2</span><span className="font-extrabold text-xs uppercase tracking-wider">Manifest details</span></div>
                            <div><label className="ui-label" htmlFor="obTo">Send to branch <span className="req">*</span></label><select id="obTo" className="field" value={ob.to} onChange={e => setOb({ ...ob, to: e.target.value })}>
                                {T.branch && <><option value="">Choose branch…</option>{T.branches.filter((b: any) => b.branch_code !== T.branch).map((b: any) => <option key={b.branch_code} value={b.branch_code}>{b.branch_name + (b.is_hub ? ' · hub' : '')}</option>)}</>}</select></div>
                            <div className="grid grid-cols-2 gap-3">
                                <div><label className="ui-label" htmlFor="obVehicle">Vehicle</label><input id="obVehicle" className="field" placeholder="e.g. Van 12" value={ob.vehicle} onChange={e => setOb({ ...ob, vehicle: e.target.value })} /></div>
                                <div><label className="ui-label" htmlFor="obDriver">Driver / courier</label><input id="obDriver" className="field" placeholder="Name" value={ob.driver} onChange={e => setOb({ ...ob, driver: e.target.value })} /></div>
                            </div>
                            <div><label className="ui-label" htmlFor="obSeal">Seal no.</label><input id="obSeal" className="field" placeholder="Optional" value={ob.seal} onChange={e => setOb({ ...ob, seal: e.target.value })} /></div>
                            <div><label className="ui-label" htmlFor="obNotes">Notes</label><textarea id="obNotes" rows={2} className="field" placeholder="Optional" value={ob.notes} onChange={e => setOb({ ...ob, notes: e.target.value })}></textarea></div>
                            <button id="obSend" className="btn btn-coral w-full" disabled={obBusy || !batch.size}><Icon name="truck" />{`Send ${batch.size} shipment${batch.size === 1 ? '' : 's'}`}</button>
                        </form>
                        <div className="bg-white rounded-[2rem] border border-gray-100 p-5">
                            <div className="flex items-center justify-between mb-3"><span className="sd-label">Sent in the last 30 days</span></div>
                            <div id="obRecent" className="space-y-2">
                                {T.outgoing.length ? T.outgoing.map((m: any) => {
                                    const total = m.transfers.length, got = m.transfers.filter((t: any) => t.status === 'received').length;
                                    const pill = m.status === 'received' ? 'pill-green' : m.status === 'partial' ? 'pill-amber' : 'pill-dark';
                                    return (
                                        <div key={m.id} className="flex items-center gap-1"><button type="button" data-print-tr={m.id} onClick={() => printTransfer(m.id)} className="flex-1 min-w-0 flex items-center justify-between gap-3 p-3 rounded-2xl hover:bg-[#F8F8FA] text-left">
                                            <span className="min-w-0"><span className="block text-xs font-extrabold font-mono truncate">{m.manifest_no}</span>
                                                <span className="block text-[10px] text-gray-400">{`→ ${bname(m.to_branch)} · ${fmt(m.created_at)}`}</span></span>
                                            <span className="text-right"><span className={`pill-tag ${pill}`}>{`${got}/${total} ${m.status === 'in_transit' ? 'in transit' : m.status}`}</span>{m.transfers.some((t: any) => t.missing_pieces) && <span className="block pill-tag pill-coral mt-1">boxes missing</span>}</span></button><button type="button" className="icon-btn flex-shrink-0" aria-label={`Export ${m.manifest_no}`} title="Export with chosen columns" data-export-tr={m.id} onClick={() => exportTransfer(m.id)}><Icon name="download" cls="w-4 h-4" /></button></div>
                                    );
                                }) : <p className="text-xs text-gray-400 text-center py-4">Nothing sent yet.</p>}
                            </div>
                        </div>
                    </div>
                </section>

                <section key={'i' + (tab === 'inbound' ? fade : '')} data-panel="inbound" className={`${tab === 'inbound' ? '' : 'hidden '}grid grid-cols-1 xl:grid-cols-5 gap-5 ui-fade`}>
                    <div className="xl:col-span-2 space-y-4">
                        <div className="bg-[#111827] text-white rounded-[2rem] p-5 lg:p-6 space-y-4">
                            <p className="font-extrabold text-xs uppercase tracking-wider text-white/60">Receive at <span id="ibBranch" className="text-white">{T.branch ? bname(T.branch) : ''}</span></p>
                            <form id="ibScan" className="flex flex-col sm:flex-row gap-2" onSubmit={ibScan}>
                                <ScanInput ref={ibInput} mode="submit" continuous inputProps={{ id: 'ibInput', className: 'field scan !bg-white/10 !text-white !border-white/10 placeholder:!text-white/40', placeholder: 'Scan arriving AWB', autoComplete: 'off', 'aria-label': 'AWB' }} />
                                <button className="btn btn-coral">Receive</button>
                            </form>
                            <input id="ibNote" className="field !bg-white/10 !text-white !border-white/10 placeholder:!text-white/40 text-xs" placeholder="Note for this scan (e.g. box damaged) — optional" aria-label="Note" value={ibNote} onChange={e => setIbNote(e.target.value)} />
                            <div id="ibLast" className="space-y-1.5 max-h-60 overflow-y-auto custom-scrollbar">
                                {ibLast.map(x => (
                                    <div key={x.k} className={`ui-fade flex items-center justify-between gap-2 rounded-xl px-3 py-2 ${x.ok ? 'bg-emerald-500/15' : 'bg-coral-500/20'}`}>
                                        <span className="font-mono text-xs font-extrabold">{x.awb}</span><span className={`text-[11px] font-bold ${x.ok ? 'text-emerald-300' : 'text-coral-200'}`}>{x.text}</span></div>
                                ))}
                            </div>
                        </div>
                    </div>
                    <div className="xl:col-span-3"><div id="ibManifests" className="space-y-4">
                        {T.incoming.length ? T.incoming.map((m: any) => {
                            const its = m.transfers || [], left = its.filter((t: any) => t.status === 'pending');
                            return (
                                <article key={m.id} className="bg-[#F8F8FA] rounded-[2rem] p-5">
                                    <div className="flex flex-wrap items-start justify-between gap-2">
                                        <div><p className="font-extrabold font-mono">{m.manifest_no}</p>
                                            <p className="text-[11px] text-gray-500">From <b>{bname(m.from_branch)}</b>{` · ${fmt(m.created_at)}${m.vehicle ? ' · ' + m.vehicle : ''}${m.driver ? ' · ' + m.driver : ''}${m.seal_no ? ' · seal ' + m.seal_no : ''}`}</p></div>
                                        <span className={`pill-tag ${left.length ? 'pill-amber' : 'pill-green'}`}>{`${its.length - left.length}/${its.length} received`}</span>
                                    </div>
                                    <div className="w-full h-1.5 bg-white rounded-full mt-3 overflow-hidden"><div className="h-full bg-coral-500 rounded-full transition-all duration-500" style={{ width: `${its.length ? Math.round((its.length - left.length) / its.length * 100) : 0}%` }}></div></div>
                                    <div className="flex flex-wrap gap-1.5 mt-3">{its.map((t: any, i: number) => <span key={i} className={`pill-tag ${t.missing_pieces ? 'pill-coral' : t.status === 'received' ? 'pill-green' : 'pill-gray'} font-mono`}>
                                        {`${t.status === 'received' ? '✓ ' : ''}${t.bookings?.awb ?? ''}${t.pieces ? ` · box ${t.pieces.join(',')}` : +t.bookings?.pieces > 1 ? ` · ${t.bookings.pieces} boxes` : ''}${t.missing_pieces ? ` · missing ${t.missing_pieces.join(',')}` : ''}`}</span>)}</div>
                                    <div className="flex flex-wrap gap-2 mt-4">
                                        {left.length > 0 && <button type="button" className="btn btn-dark btn-sm" data-recv-all={m.id} onClick={() => receiveAll(m)}><Icon name="checkCircle" />{`Receive all ${left.length}`}</button>}
                                        <button type="button" className="btn btn-light btn-sm" data-print-tr={m.id} onClick={() => printTransfer(m.id)}><Icon name="clipboard" />Manifest</button>
                                        <button type="button" className="btn btn-light btn-sm" data-export-tr={m.id} onClick={() => exportTransfer(m.id)}><Icon name="download" />Export</button>
                                    </div></article>
                            );
                        }) : T.branch ? <p className="p-10 text-center text-xs text-gray-400 bg-[#F8F8FA] rounded-[2rem]">Nothing on the way to this branch.</p> : null}
                    </div></div>
                </section>

                {board && <LoadBoard cons={cons} stock={stock} error={stockError} showFrom={fromBranches.length > 0} want={want} onWanted={() => setWant(null)} toAdd={toAdd} onAdded={() => setToAdd([])}
                    onNew={newLoad} onPlan={isHO ? () => setPlanOpen(true) : undefined} onOpen={openDetail} onClose={(x, n) => closeToggle(x, n)} />}
            </div>
        </AppFrame>
    );
}
