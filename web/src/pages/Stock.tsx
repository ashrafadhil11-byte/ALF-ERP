// Stock: the cargo in a branch until it is sent out. Three lists: waiting, in a load, not received yet.
// "Sent out" takes boxes (or a whole load) out of stock, by ourselves or with an agent; the status is a separate choice.
// Head office can look at every branch at once: the lists are then grouped by branch, and one branch at a time is sent out.
// Data: GET /api/stock · POST /api/stock (send_out, still_here, put_back) · POST /api/status (received)
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppFrame } from '../components/frame/AppFrame';
import { Icon } from '../components/Icon';
import { PageLink } from '../components/PageLink';
import { PhoneScanButton } from '../components/fields/PhoneScan';
import { camera } from '../components/fields/Scan';
import { DOT } from '../components/shipments/ShipmentTable';
import { SendOut, type SendChoices, type SendItem, type SendJob, type SendLoad } from '../components/stock/SendOut';
import { SentList } from '../components/stock/SentList';
import { StockMove, type MoveJob } from '../components/stock/StockMove';
import { api } from '../lib/api';
import { clean } from '../lib/format';
import { useLive } from '../lib/live';
import { MODE_NAME, modeOf } from '../lib/loadModes';
import { pickBoxes } from '../lib/pickBoxes';
import { categoryOf, type Status } from '../lib/shipmentCategories';
import { loadTrip, plural, type Load } from '../lib/shipmentRows';
import { beep, toast } from '../lib/toast';
import { usePhone } from '../lib/usePhone';

type Group = 'waiting' | 'load' | 'booked';
type Row = { branch: string; awb: string; consignee?: string; dest_city?: string; dest_country?: string; cargo?: string | null; current_status?: string; grp: Group; load_id?: number | null; boxes: number[]; boxes_total: number; weight: number; seen_at: string };
type StockLoad = Load & SendLoad & { weight: number };
type Data = SendChoices & { branch: string; can_switch: boolean; branches: { branch_code: string; branch_name: string }[]; rows: Row[]; loads: StockLoad[] };

const TABS: [Group, string][] = [['waiting', 'Waiting'], ['load', 'In a load'], ['booked', 'Not received yet']];
const OLD = 14, MOST = 200, KEPT = 'alf_stock_branch', ALL = 'ALL';
const keyOf = (r: Row) => `${r.branch} ${r.awb}`;   // boxes of one shipment can be in two branches
const days = (v: string) => Math.max(0, Math.floor((Date.now() - +new Date(v)) / 864e5));
const today = () => new Date().toLocaleDateString('en-CA');
const kg = (n: number) => `${Math.round(n * 10) / 10} kg`;
/** how long ago a load should have left: 0 = today, negative = still to come, null = no date */
const late = (l: Load) => (l.departure_date ? Math.round((+new Date(today()) - +new Date(l.departure_date.slice(0, 10))) / 864e5) : null);

export function Stock() {
    const phone = usePhone();
    const [data, setData] = useState<Data | null>(null);
    const [error, setError] = useState('');
    const [branch, setBranch] = useState(() => localStorage.getItem(KEPT) || '');
    const [tab, setTab] = useState<Group>('waiting');
    const [find, setFind] = useState('');
    const [country, setCountry] = useState('');
    const [cargo, setCargo] = useState('');                           // Air, Sea, Road
    const [state, setState] = useState('');
    const [since, setSince] = useState(0);                            // at least so many days without an update
    const onlyOld = since === OLD;
    const [ticked, setTicked] = useState<Set<string>>(new Set());
    const [some, setSome] = useState<Record<string, number[]>>({});   // only these boxes of a shipment
    const [job, setJob] = useState<SendJob | null>(null);
    const [move, setMove] = useState<MoveJob | null>(null);
    const [sent, setSent] = useState<string | null>(null);
    const [statuses, setStatuses] = useState<(Status & { label: string })[]>([]);
    const [busy, setBusy] = useState(false);
    const [, redraw] = useState(0);
    const scan = useRef<HTMLInputElement>(null);
    const asked = useRef(0);

    const load = useCallback(async () => {
        const n = ++asked.current;
        try { const d = await api<Data>('/api/stock' + (branch ? `?branch=${encodeURIComponent(branch)}` : '')); if (n === asked.current) { setData(d); setError(''); } }
        catch (e) { if (n === asked.current) setError((e as Error).message); }
    }, [branch]);
    useEffect(() => { load(); }, [load]);
    useLive(load);
    useEffect(() => { api<{ statuses: (Status & { label: string })[] }>('/api/status').then(d => setStatuses(d.statuses || []), () => { /* only the colours of the dots */ }); }, []);

    const clear = () => { setTicked(new Set()); setSome({}); };
    const go = (t: Group) => { setTab(t); setSince(0); clear(); };
    const noFilter = () => { setCountry(''); setCargo(''); setState(''); setSince(0); };
    const toBranch = (b: string) => { localStorage.setItem(KEPT, b); setBranch(b); setData(null); setFind(''); noFilter(); clear(); };

    const all = data?.rows || [], here = all.filter(r => r.grp === tab);
    const words = find.toLowerCase().split(/\s+/).filter(Boolean);
    const hit = (r: Row) => words.every(w => [r.awb, r.consignee, r.dest_city, r.dest_country, r.current_status].join(' ').toLowerCase().includes(w));
    // the filters; `but` leaves one out, to count what each choice in its own menu would show
    const passes = (r: Row, but = '') => (but === 'country' || !country || r.dest_country === country) && (but === 'cargo' || !cargo || r.cargo === cargo) && (but === 'status' || !state || r.current_status === state)
        && (but === 'days' || r.grp === 'load' || days(r.seen_at) >= since);
    const old = tab === 'load' ? [] : here.filter(r => days(r.seen_at) >= OLD && passes(r, 'days'));
    const shown = here.filter(r => passes(r) && hit(r));
    const filtered = Boolean(country || cargo || state || (since && tab !== 'load')), narrowed = filtered || words.length > 0;
    const chosen = here.filter(r => ticked.has(keyOf(r)));
    const boxesOf = (r: Row) => some[keyOf(r)]?.filter(n => r.boxes.includes(n)) || r.boxes;
    const boxCount = chosen.reduce((n, r) => n + boxesOf(r).length, 0);
    const weight = chosen.reduce((n, r) => n + (r.weight * boxesOf(r).length) / r.boxes.length, 0);
    const items = () => chosen.map(r => ({ awb: r.awb, boxes: boxesOf(r), boxes_total: r.boxes_total }));
    const every = data?.branch === ALL;
    const nameOf = (code: string) => data?.branches.find(b => b.branch_code === code)?.branch_name || code;
    const known = every || Boolean(data?.branches.some(b => b.branch_code === data.branch));
    const from = [...new Set(chosen.map(r => r.branch))], at = from[0] || '';   // the branch of what is ticked
    const toggle = (keys: string[], on: boolean) => setTicked(t => { const x = new Set(t); keys.forEach(k => (on ? x.add(k) : x.delete(k))); return x; });
    const done = () => { setJob(null); setMove(null); clear(); load(); };

    // a scanned or typed AWB ticks its line; one that is not in stock opens what was sent out
    const take = (v: string) => {
        const awb = clean(v);
        if (!awb || !data) return;
        const found = all.filter(r => r.awb === awb), row = found.find(r => r.grp === tab) || found[0];
        if (!row) {
            if (all.some(hit) && find) return;                  // it is a name or a city: the list is already filtered
            beep(false); setFind(''); setSent(awb); return;
        }
        setFind(''); if (!passes(row)) noFilter();          // never tick a line that the filter hides
        if (row.grp === 'load') { beep(true); go('load'); setFind(awb); toast(true, `${awb} is in load ${data.loads.find(l => l.id === row.load_id)?.mawb || ''}.`); return; }
        const keys = found.filter(r => r.grp === row.grp).map(keyOf);
        if (row.grp !== tab) { go(row.grp); setTicked(new Set(keys)); } else toggle(keys, true);
        beep(true);
        setTimeout(() => document.querySelector(`[data-stock="${awb}"]`)?.scrollIntoView({ block: 'nearest' }), 50);
    };
    const boxes = async (r: Row) => {
        const p = await pickBoxes(r.awb, { title: 'Which boxes?', confirmText: 'Save', only: r.boxes });
        if (!p) return;
        setSome(s => { const x = { ...s }; if (p.pieces && p.pieces.length < r.boxes.length) x[keyOf(r)] = p.pieces; else delete x[keyOf(r)]; return x; });
        toggle([keyOf(r)], true);
    };
    const run = async (work: () => Promise<string>) => {
        setBusy(true);
        try { const text = await work(); beep(true); toast(true, text); done(); } catch (e) { beep(false); toast(false, (e as Error).message); }
        setBusy(false);
    };
    const received = () => run(async () => {
        const by = new Map<string, SendItem>();   // boxes of one shipment ticked in two branches: together
        items().forEach(i => by.set(i.awb, { ...i, boxes: [...(by.get(i.awb)?.boxes || []), ...i.boxes] }));
        const list = [...by.values()];
        await api('/api/status', { method: 'POST', body: { awbs: list.map(i => i.awb), code: 'RECEIVED_BRANCH', pieces: Object.fromEntries(list.filter(i => i.boxes.length < i.boxes_total).map(i => [i.awb, i.boxes])) } });
        return `${plural(list.length, 'shipment')} received.`;
    });
    const stillHere = () => run(async () => {
        const r = await Promise.all(from.map(b => api<{ checked: number }>('/api/stock', { method: 'POST', body: { action: 'still_here', branch: b, awbs: chosen.filter(c => c.branch === b).map(c => c.awb) } })));
        return `${plural(r.reduce((n, x) => n + x.checked, 0), 'shipment')} checked. You are asked again in ${OLD} days.`;
    });

    // ---------- the lists ----------
    const box = 'relative z-[1] w-[18px] h-[18px] flex-none accent-[#E86D58]';
    const age = (r: Row) => { const d = days(r.seen_at); return <span className={d >= OLD ? 'font-extrabold text-[#B5432F]' : 'text-[#5F6675]'}>{d ? plural(d, 'day') : 'Today'}</span>; };
    const boxText = (r: Row) => { const n = boxesOf(r).length; return n < r.boxes_total ? `${n} of ${r.boxes_total} boxes` : plural(n, 'box', 'boxes'); };
    const boxCell = (r: Row) => (r.boxes.length > 1
        ? <button type="button" data-boxes={r.awb} title="Choose boxes" aria-label={`${boxText(r)}, choose the boxes of ${r.awb}`} onClick={() => boxes(r)} className={`relative z-[1] after:absolute after:-inset-x-2 after:-inset-y-3 underline underline-offset-[3px] decoration-[#C9CCD3] hover:decoration-[#111827] ${some[keyOf(r)] ? 'font-bold text-[#B5432F]' : ''}`}>{boxText(r)}</button>
        : <span>{boxText(r)}</span>);
    const awbOf = (r: Row, size: string) => <PageLink page="shipments.html" search={`?awb=${encodeURIComponent(r.awb)}`} className={`relative z-[1] font-extrabold tabular-nums tracking-[-.01em] ${size} hover:text-[#B5432F]`}>{r.awb}</PageLink>;
    const dot = (r: Row) => <i className="w-2 h-2 rounded-full flex-none" style={{ background: DOT[categoryOf(statuses.find(s => s.label === r.current_status))] || '#6B7280' }} />;
    const line = (r: Row) => {
        const on = ticked.has(keyOf(r));
        // the whole line ticks: the checkbox's label covers it, links and box buttons sit above
        const tick = <label className="flex items-center self-stretch after:absolute after:inset-0 after:cursor-pointer"><input type="checkbox" className={box} aria-label={`Tick ${r.awb}`} checked={on} onChange={e => toggle([keyOf(r)], e.target.checked)} /></label>;
        return <li key={keyOf(r)} data-stock={r.awb} data-at={r.branch} className={`relative border-b border-[#ECECF0] scroll-mb-40 ${on ? 'bg-[#FEF5F2]' : 'hover:bg-[#FAFAFB]'}`}>{phone
            ? <div className="flex items-center gap-3 px-2 py-2.5">{tick}<div className="flex-1 min-w-0">{awbOf(r, 'text-[18px]')}<p className="text-[12px] text-[#5F6675] truncate">{[r.consignee, r.dest_city || r.dest_country].filter(Boolean).join(', ')}</p></div>
                <div className="text-right text-[12px] flex-none"><p className="font-bold">{boxCell(r)}</p><p>{age(r)}</p></div></div>
            : <div className="grid grid-cols-[20px_132px_minmax(0,1.25fr)_minmax(0,.8fr)_minmax(0,1.2fr)_64px] items-center gap-3 px-2 py-2 min-h-[54px] text-[13px] leading-[1.45]">{tick}{awbOf(r, 'text-[16px]')}
                <span className="min-w-0"><b className="block truncate font-bold">{r.consignee || '—'}</b><span className="block truncate text-[12px] text-[#5F6675]">{r.dest_city || r.dest_country}</span></span>
                <span className="min-w-0"><span className="block">{boxCell(r)}</span><span className="block text-[12px] text-[#5F6675]">{kg((r.weight * boxesOf(r).length) / r.boxes.length)}</span></span>
                <span className="flex items-baseline gap-2 min-w-0">{dot(r)}<span className="min-w-0">{r.current_status || 'New'}</span></span><span className="text-right" title="Since the last update">{age(r)}</span></div>}</li>;
    };
    const loadRows = (data?.loads || []).filter(l => !narrowed || (!filtered && words.every(w => l.mawb.toLowerCase().includes(w))) || all.some(r => r.load_id === l.id && passes(r) && (hit(r) || words.every(w => l.mawb.toLowerCase().includes(w)))));
    const loadLine = (l: StockLoad) => {
        const n = late(l), put = localStorage.getItem(`alf_not_yet_${l.id}`) === today(), due = n !== null && n > 0 && !put;
        const text = due ? `Was due ${n === 1 ? 'yesterday' : `${n} days ago`}. Has it left?` : n === 0 ? 'Leaves today' : l.closed ? 'Closed, still here' : 'Open, still adding';
        const places = every ? [...new Set(all.filter(r => r.load_id === l.id).map(r => nameOf(r.branch)))].join(', ') : '';
        const inside = words.length ? all.filter(r => r.load_id === l.id && hit(r)).slice(0, 3).map(r => r.awb).join(', ') : '';
        return <li key={l.id} data-load={l.id} className="border-b border-[#ECECF0] py-3.5 lg:px-1 lg:grid lg:grid-cols-[minmax(0,1.2fr)_minmax(0,.9fr)_minmax(0,1.2fr)_190px] lg:items-center lg:gap-4 text-[13px]">
            <div className="min-w-0"><PageLink page="consolidation.html" search={`?tab=mawb&load=${l.id}`} className="block text-[18px] font-extrabold tracking-[-.02em] text-[#703280] hover:underline break-all">{l.mawb}</PageLink>
                <span className="text-[12px] text-[#5F6675]">{[MODE_NAME[modeOf(l)], loadTrip(l)].filter(Boolean).join(', ')}</span></div>
            <p className="max-lg:mt-1">{`${plural(l.shipments, 'shipment')}, ${plural(l.boxes, 'box', 'boxes')}`}{places && <span className="block text-[12px] text-[#5F6675]">{places}</span>}{!l.whole && <span className="block text-[12px] text-[#5F6675]">of your branch</span>}{inside && <span className="block text-[12px] font-bold text-[#B5432F]">{inside}</span>}</p>
            <p className={`font-bold max-lg:mt-0.5 ${due ? 'text-[#B5432F]' : 'text-[#5F6675]'}`}>{text}</p>
            <div className="flex items-center justify-end gap-2 max-lg:mt-2 max-lg:justify-start max-lg:flex-row-reverse">
                {due && <button type="button" data-not-yet onClick={() => { localStorage.setItem(`alf_not_yet_${l.id}`, today()); redraw(x => x + 1); }} className="min-h-[44px] px-3 font-bold">Not yet</button>}
                <button type="button" data-send-load onClick={() => setJob(every ? { branch: l.origin_branch || all.find(r => r.load_id === l.id)?.branch, load: l } : { branch: data!.branch, branchName: nameOf(data!.branch), load: l })} className={`btn ${due ? 'btn-coral' : 'btn-light'} max-lg:flex-1 max-lg:justify-center`}>Sent out</button></div></li>;
    };
    const empty = (text: string) => <li className="py-14 text-center text-[14px] text-[#5F6675]">{text}</li>;
    const nothing = error || (!data ? 'Loading…' : !known ? 'Choose the branch to see its stock.' : narrowed ? 'Nothing matches here.'
        : tab === 'waiting' ? 'Nothing is waiting here.' : tab === 'load' ? 'No load with cargo here.' : 'Everything booked here is received.');
    const tickThese = (rows: Row[], id: string) => {
        const most = rows.slice(0, MOST), keys = most.map(keyOf);
        return rows.length > 1 && <label className="ml-auto flex-none flex items-center gap-2 min-h-[44px] text-[12px] lg:text-[13px] font-bold cursor-pointer">{most.length < rows.length ? `Select the first ${MOST}` : `Select all ${most.length}`}<input type="checkbox" id={id} className={box} checked={keys.every(k => ticked.has(k))} onChange={e => toggle(keys, e.target.checked)} /></label>;
    };
    const tickAll = tab !== 'load' && !every && tickThese(shown, 'stockTickAll');
    // every branch: one list, a heading for each branch with cargo here
    const groups = every ? [...new Set([...data!.branches.map(b => b.branch_code), ...shown.map(r => r.branch)])].map(b => ({ b, rows: shown.filter(r => r.branch === b) })).filter(g => g.rows.length) : [];
    const grouped = groups.map(({ b, rows }) => <li key={b} data-branch={b} className="mt-5 first:mt-2">
        <div className="flex items-center gap-3 px-2 border-b-2 border-[#111827] min-h-[48px]"><div className="min-w-0 py-1.5"><h2 className="text-[15px] lg:text-[17px] font-extrabold tracking-[-.02em] truncate">{nameOf(b)}</h2>
            <p className="text-[12px] text-[#5F6675]">{`${plural(rows.length, 'shipment')}, ${plural(rows.reduce((n, r) => n + r.boxes.length, 0), 'box', 'boxes')}`}</p></div>{tickThese(rows, `stockTick-${b}`)}</div>
        <ul>{rows.map(line)}</ul></li>);
    const list = tab === 'load' ? <>
        <ul id="stockLoads">{loadRows.length ? loadRows.map(loadLine) : empty(nothing)}</ul>
        {loadRows.length > 0 && <p className="mt-4 max-w-[620px] text-[13px] text-[#5F6675]">Sent out takes every box in the load out of stock. The status is your choice, so it can stay the same. Closing a load only stops adding to it.</p>}
    </> : <>
        {(old.length > 0 || (!phone && !every && shown.length > 1)) && <div className="flex items-center gap-x-2 max-lg:justify-between min-h-[44px] text-[12px] lg:text-[13px]">
            {old.length > 0 && <><span className="text-[#5F6675]">{phone ? `${old.length} not updated for ${OLD} days` : <><b className="font-extrabold text-[#111827]">{plural(old.length, 'shipment')}</b>{` had no update for ${OLD} days.`}</>}</span>
                <button type="button" data-old aria-pressed={onlyOld} onClick={() => { setSince(onlyOld ? 0 : OLD); clear(); }} className="min-h-[44px] px-1 font-bold text-[#B5432F] underline underline-offset-4">{onlyOld ? 'Show all' : phone ? 'Check them' : 'Check if they are here'}</button></>}
            {!phone && tickAll}
        </div>}
        <ul id="stockList" aria-busy={!data && !error}>{shown.length ? (every ? grouped : shown.map(line)) : empty(nothing)}</ul>
    </>;

    // ---------- the dark bar: what is ticked, and where it goes ----------
    const link = (id: string, name: string, act: () => void) => <button key={id} type="button" data-act={id} disabled={busy} onClick={act} className="min-h-[44px] text-[13px] font-bold"><span className="border-b-[1.5px] border-white/35 pb-0.5 whitespace-nowrap">{name}</span></button>;
    const sendOut = () => { if (chosen.length > MOST) { toast(false, `${MOST} shipments at a time.`); return; } setJob({ branch: at, branchName: nameOf(at), items: items() }); };
    const links = <>
        {onlyOld && link('here', 'Still here', stillHere)}
        {from.length > 1 && <span data-one-branch className="self-center text-[13px] font-bold text-[#C5CAD4]">{`From ${from.length} branches. To ${tab === 'waiting' ? 'send out or move' : 'send out'}, tick one branch.`}</span>}
        {from.length < 2 && tab === 'waiting' && link('load', 'Add to a load', () => setMove({ to: 'load', branch: at, items: items() }))}
        {from.length < 2 && tab === 'waiting' && link('branch', 'Move to a branch', () => setMove({ to: 'branch', branch: at, items: items() }))}
        {from.length < 2 && tab === 'booked' && link('out', 'Sent out', sendOut)}
    </>;
    const main = tab === 'booked' ? <button type="button" id="stockReceived" className="btn btn-coral flex-none" disabled={busy} onClick={received}>Received</button>
        : <button type="button" id="stockSend" className="btn btn-coral flex-none" disabled={busy || from.length > 1} onClick={sendOut}>Sent out</button>;
    const sums = <div className="min-w-0"><b className="block text-[19px] font-extrabold tracking-[-.02em] leading-snug" aria-live="polite">{plural(chosen.length, 'shipment')}</b><span className="block text-[12px] text-[#C5CAD4]">{`${plural(boxCount, 'box', 'boxes')}, ${kg(weight)}`}</span></div>;
    const bar = !chosen.length || tab === 'load' ? null : phone
        ? <div data-step-bar data-stock-bar className="fixed inset-x-3 z-40 bg-[#111827] text-white rounded-[24px] px-4 py-3 shadow-[0_18px_40px_-16px_rgba(17,24,39,.55)]" style={{ bottom: 'calc(5.25rem + env(safe-area-inset-bottom, 0px))' }}>
            <div className="flex items-center justify-between gap-3">{sums}{main}</div><div className="flex flex-wrap gap-x-5">{links}</div></div>
        : <div data-stock-bar role="region" aria-label="Ticked shipments" className="absolute bottom-4 inset-x-0 z-10 flex items-center gap-6 bg-[#111827] text-white rounded-[24px] pl-6 pr-3.5 py-2.5 shadow-[0_8px_16px_-10px_rgba(17,24,39,.5)]">{sums}<div className="ml-auto flex gap-x-6">{links}</div>{main}</div>;

    const pickBranch = data?.can_switch && <label className="relative flex items-center gap-1.5 min-h-[44px] max-w-full text-[15px] font-extrabold tracking-[-.01em] rounded-xl focus-within:outline focus-within:outline-2 focus-within:outline-offset-2">
        <span className="truncate">{every ? 'All branches' : known ? nameOf(data.branch) + (phone ? '' : ` (${data.branch})`) : 'Choose the branch'}</span><Icon name="chevDown" cls="w-4 h-4 flex-none" />
        <select id="stockBranch" aria-label="Branch" className="absolute inset-0 w-full h-full opacity-0 cursor-pointer text-[16px]" value={known ? data.branch : ''} onChange={e => toBranch(e.target.value)}>
            {!known && <option value="">Choose the branch…</option>}<option value={ALL}>All branches</option>{data.branches.map(b => <option key={b.branch_code} value={b.branch_code}>{`${b.branch_name} (${b.branch_code})`}</option>)}</select></label>;
    const tabs = <div className="flex items-start gap-9 max-lg:gap-0 max-lg:justify-between border-b border-[#ECECF0]" role="group" aria-label="Stock">
        {TABS.map(([k, name]) => <button key={k} type="button" data-tab={k} aria-pressed={tab === k} onClick={() => go(k)} className={`text-left pb-2 -mb-px border-b-[3px] text-[13px] font-bold ${tab === k ? 'border-coral-500 text-[#111827]' : 'border-transparent text-[#5F6675] hover:text-[#111827]'}`}>
            <b className="block text-[28px] lg:text-[30px] leading-9 font-extrabold tracking-[-.03em] tabular-nums">{data ? new Set(all.filter(r => r.grp === k).map(r => r.awb)).size : '–'}</b>{name}</button>)}
        {!phone && <div className="ml-auto mt-2 min-w-0">{pickBranch}</div>}</div>;
    // the filters: small menus, each choice with how many it shows; changing one unticks, so nothing hidden is sent out
    const menu = (id: string, name: string, short: string, value: string, set: (v: string) => void, choices: [string, string][]) => <label className={`relative flex items-center gap-1 min-h-[44px] min-w-0 text-[13px] font-bold rounded-lg focus-within:outline focus-within:outline-2 ${value ? 'text-[#B5432F]' : 'text-[#5F6675] hover:text-[#111827]'}`}>
        <span className="truncate">{(value && choices.find(c => c[0] === value)?.[1]) || (phone ? short : name)}</span><Icon name="chevDown" cls="w-3.5 h-3.5 flex-none" />
        <select id={id} aria-label={name} className="absolute inset-0 w-full h-full opacity-0 cursor-pointer text-[16px]" value={value} onChange={e => { set(e.target.value); clear(); }}>
            <option value="">{name}</option>{choices.map(([v, label]) => <option key={v} value={v}>{`${label} (${count(id, v)})`}</option>)}</select></label>;
    const pool = (but: string) => here.filter(r => passes(r, but) && hit(r));
    const count = (id: string, v: string) => new Set((id === 'fCountry' ? pool('country').filter(r => r.dest_country === v) : id === 'fCargo' ? pool('cargo').filter(r => r.cargo === v) : id === 'fStatus' ? pool('status').filter(r => r.current_status === v)
        : pool('days').filter(r => days(r.seen_at) >= +v)).map(keyOf)).size;
    const valuesOf = (rows: Row[], of: (r: Row) => string | null | undefined, now: string): [string, string][] => {
        const n = new Map<string, number>(now ? [[now, 0]] : []);
        rows.forEach(r => { const v = of(r); if (v) n.set(v, (n.get(v) || 0) + 1); });
        return [...n].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([v]) => [v, v]);
    };
    const filters = <div data-filters role="group" aria-label="Filter" className="flex flex-wrap items-center gap-x-5 max-lg:gap-x-3 min-h-[44px]">
        {menu('fCountry', 'All countries', 'Country', country, setCountry, valuesOf(pool('country'), r => r.dest_country, country))}
        {menu('fCargo', 'All cargo types', 'Cargo', cargo, setCargo, valuesOf(pool('cargo'), r => r.cargo, cargo))}
        {menu('fStatus', 'All statuses', 'Status', state, setState, valuesOf(pool('status'), r => r.current_status, state))}
        {tab !== 'load' && menu('fDays', 'Any time', 'Days', since ? String(since) : '', v => setSince(+v), [3, 7, OLD, 30].map(d => [String(d), `${d}+ days`]))}
        {filtered && <button type="button" data-nofilter onClick={() => { noFilter(); clear(); }} className="ml-auto lg:ml-0 flex-none min-h-[44px] text-[13px] font-bold underline underline-offset-4">Clear</button>}</div>;
    const sentBtn = <button type="button" data-sent-open disabled={!data?.branch} onClick={() => setSent('')} className="min-h-[44px] px-2 max-lg:px-0 text-[13px] font-bold whitespace-nowrap hover:text-[#B5432F]">Sent out lately</button>;
    const top = <>
        {phone && <div className="flex items-center justify-between gap-3"><div className="min-w-0">{pickBranch}</div>{sentBtn}</div>}{tabs}
        <form id="stockForm" onSubmit={e => { e.preventDefault(); if (phone) scan.current?.blur(); take(find); }} className="flex items-center gap-3 border-b-2 border-[#111827] mt-1.5 pt-1 pb-2">
            <Icon name="barcode" cls="w-[22px] h-[22px] flex-none" />
            <input ref={scan} id="stockScan" value={find} onChange={e => setFind(e.target.value)} autoComplete="off" enterKeyHint="go" placeholder="Scan or find in stock" aria-label="Scan or find in stock"
                className="flex-1 min-w-0 bg-transparent border-0 outline-none text-[19px] lg:text-[22px] font-bold tracking-[-.02em] placeholder:text-[#767C89]" />
            {find && <button type="button" aria-label="Clear" onClick={() => setFind('')} className="grid place-items-center w-11 h-11 rounded-full text-[#5F6675] flex-none"><Icon name="x" cls="w-4 h-4" /></button>}
            {!phone && sentBtn}
            {!phone && <PhoneScanButton label="AWB" onCode={take} place="flex flex-none w-11 h-11" />}
            <button type="button" aria-label="Scan with the camera" title="Scan with the camera" onClick={() => camera({ title: 'Scan stock', continuous: true, onScan: c => takeRef.current(c) })} className={`grid place-items-center w-11 h-11 rounded-full flex-none ${phone ? 'bg-[#111827] text-white' : 'bg-[#F7F6F9] hover:bg-[#ECEAF0]'}`}><Icon name="camera" cls="w-[18px] h-[18px]" /></button>
        </form>
        {filters}
        {phone && tickAll && <div className="flex">{tickAll}</div>}
    </>;
    const takeRef = useRef(take);   // the camera stays open while the list changes
    takeRef.current = take;

    return (
        <AppFrame after={<>
            <SendOut job={job} agents={data?.agents || []} statuses={data?.statuses || []} onClose={() => setJob(null)} onDone={done} />
            <StockMove job={move} branches={data?.branches || []} onClose={() => setMove(null)} onDone={done} />
            <SentList find={sent} branch={data?.branch || ''} nameOf={every ? nameOf : undefined} onClose={() => setSent(null)} onBack={load} /></>}>
            {phone ? <div className="flex-1 overflow-y-auto pr-1 custom-scrollbar" data-stock-page><div className="pb-52">{top}{list}</div>{bar}</div>
                : <div className="flex-1 min-h-0 flex flex-col [&>*]:shrink-0 overflow-auto custom-scrollbar" data-stock-page>{top}
                    <div className="relative flex-1 min-h-[260px]"><div tabIndex={0} role="region" aria-label="Cargo in stock" className="absolute inset-0 overflow-auto custom-scrollbar pr-1 pb-28">{list}</div>{bar}</div></div>}
        </AppFrame>
    );
}
