// Stock: the cargo in a branch until it is sent out. Three lists: waiting, in a load, not received yet.
// "Sent out" takes boxes (or a whole load) out of stock, by ourselves or with an agent; the status is a separate choice.
// Data: GET /api/stock · POST /api/stock (send_out, still_here, put_back) · POST /api/status (received)
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppFrame } from '../components/frame/AppFrame';
import { Icon } from '../components/Icon';
import { PageLink } from '../components/PageLink';
import { PhoneScanButton } from '../components/fields/PhoneScan';
import { camera } from '../components/fields/Scan';
import { DOT } from '../components/shipments/ShipmentTable';
import { SendOut, type SendChoices, type SendJob, type SendLoad } from '../components/stock/SendOut';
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
type Row = { awb: string; consignee?: string; dest_city?: string; dest_country?: string; current_status?: string; grp: Group; load_id?: number | null; boxes: number[]; boxes_total: number; weight: number; seen_at: string };
type StockLoad = Load & SendLoad & { weight: number };
type Data = SendChoices & { branch: string; can_switch: boolean; branches: { branch_code: string; branch_name: string }[]; rows: Row[]; loads: StockLoad[] };

const TABS: [Group, string][] = [['waiting', 'Waiting'], ['load', 'In a load'], ['booked', 'Not received yet']];
const OLD = 14, MOST = 200, KEPT = 'alf_stock_branch';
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
    const [onlyOld, setOnlyOld] = useState(false);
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
    const go = (t: Group) => { setTab(t); setOnlyOld(false); clear(); };
    const toBranch = (b: string) => { localStorage.setItem(KEPT, b); setBranch(b); setData(null); setFind(''); setOnlyOld(false); clear(); };

    const all = data?.rows || [], here = all.filter(r => r.grp === tab);
    const words = find.toLowerCase().split(/\s+/).filter(Boolean);
    const hit = (r: Row) => words.every(w => [r.awb, r.consignee, r.dest_city, r.dest_country, r.current_status].join(' ').toLowerCase().includes(w));
    const old = tab === 'load' ? [] : here.filter(r => days(r.seen_at) >= OLD);
    const shown = (onlyOld ? old : here).filter(hit);
    const chosen = here.filter(r => ticked.has(r.awb));
    const boxesOf = (r: Row) => some[r.awb]?.filter(n => r.boxes.includes(n)) || r.boxes;
    const boxCount = chosen.reduce((n, r) => n + boxesOf(r).length, 0);
    const weight = chosen.reduce((n, r) => n + (r.weight * boxesOf(r).length) / r.boxes.length, 0);
    const items = () => chosen.map(r => ({ awb: r.awb, boxes: boxesOf(r), boxes_total: r.boxes_total }));
    const branchName = data?.branches.find(b => b.branch_code === data.branch)?.branch_name || data?.branch || '';
    const known = Boolean(data?.branches.some(b => b.branch_code === data.branch));
    const toggle = (awbs: string[], on: boolean) => setTicked(t => { const x = new Set(t); awbs.forEach(a => (on ? x.add(a) : x.delete(a))); return x; });
    const most = shown.slice(0, MOST), allOn = most.length > 0 && most.every(r => ticked.has(r.awb));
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
        setFind('');
        if (row.grp === 'load') { beep(true); go('load'); setFind(awb); toast(true, `${awb} is in load ${data.loads.find(l => l.id === row.load_id)?.mawb || ''}.`); return; }
        if (row.grp !== tab) { go(row.grp); setTicked(new Set([awb])); } else toggle([awb], true);
        beep(true);
        setTimeout(() => document.querySelector(`[data-stock="${awb}"]`)?.scrollIntoView({ block: 'nearest' }), 50);
    };
    const boxes = async (r: Row) => {
        const p = await pickBoxes(r.awb, { title: 'Which boxes?', confirmText: 'Save', only: r.boxes });
        if (!p) return;
        setSome(s => { const x = { ...s }; if (p.pieces && p.pieces.length < r.boxes.length) x[r.awb] = p.pieces; else delete x[r.awb]; return x; });
        toggle([r.awb], true);
    };
    const run = async (work: () => Promise<string>) => {
        setBusy(true);
        try { const text = await work(); beep(true); toast(true, text); done(); } catch (e) { beep(false); toast(false, (e as Error).message); }
        setBusy(false);
    };
    const received = () => run(async () => {
        const list = items();
        await api('/api/status', { method: 'POST', body: { awbs: list.map(i => i.awb), code: 'RECEIVED_BRANCH', pieces: Object.fromEntries(list.filter(i => i.boxes.length < i.boxes_total).map(i => [i.awb, i.boxes])) } });
        return `${plural(list.length, 'shipment')} received.`;
    });
    const stillHere = () => run(async () => {
        const r = await api<{ checked: number }>('/api/stock', { method: 'POST', body: { action: 'still_here', branch: data!.branch, awbs: chosen.map(c => c.awb) } });
        return `${plural(r.checked, 'shipment')} checked. You are asked again in ${OLD} days.`;
    });

    // ---------- the lists ----------
    const box = 'relative z-[1] w-[18px] h-[18px] flex-none accent-[#E86D58]';
    const age = (r: Row) => { const d = days(r.seen_at); return <span className={d >= OLD ? 'font-extrabold text-[#B5432F]' : 'text-[#5F6675]'}>{d ? plural(d, 'day') : 'Today'}</span>; };
    const boxText = (r: Row) => { const n = boxesOf(r).length; return n < r.boxes_total ? `${n} of ${r.boxes_total} boxes` : plural(n, 'box', 'boxes'); };
    const boxCell = (r: Row) => (r.boxes.length > 1
        ? <button type="button" data-boxes={r.awb} title="Choose boxes" aria-label={`${boxText(r)}, choose the boxes of ${r.awb}`} onClick={() => boxes(r)} className={`relative z-[1] after:absolute after:-inset-x-2 after:-inset-y-3 underline underline-offset-[3px] decoration-[#C9CCD3] hover:decoration-[#111827] ${some[r.awb] ? 'font-bold text-[#B5432F]' : ''}`}>{boxText(r)}</button>
        : <span>{boxText(r)}</span>);
    const awbOf = (r: Row, size: string) => <PageLink page="shipments.html" search={`?awb=${encodeURIComponent(r.awb)}`} className={`relative z-[1] font-extrabold tabular-nums tracking-[-.01em] ${size} hover:text-[#B5432F]`}>{r.awb}</PageLink>;
    const dot = (r: Row) => <i className="w-2 h-2 rounded-full flex-none" style={{ background: DOT[categoryOf(statuses.find(s => s.label === r.current_status))] || '#6B7280' }} />;
    const line = (r: Row) => {
        const on = ticked.has(r.awb);
        // the whole line ticks: the checkbox's label covers it, links and box buttons sit above
        const tick = <label className="flex items-center self-stretch after:absolute after:inset-0 after:cursor-pointer"><input type="checkbox" className={box} aria-label={`Tick ${r.awb}`} checked={on} onChange={e => toggle([r.awb], e.target.checked)} /></label>;
        return <li key={r.awb} data-stock={r.awb} className={`relative border-b border-[#ECECF0] scroll-mb-40 ${on ? 'bg-[#FEF5F2]' : 'hover:bg-[#FAFAFB]'}`}>{phone
            ? <div className="flex items-center gap-3 px-2 py-2.5">{tick}<div className="flex-1 min-w-0">{awbOf(r, 'text-[18px]')}<p className="text-[12px] text-[#5F6675] truncate">{[r.consignee, r.dest_city || r.dest_country].filter(Boolean).join(', ')}</p></div>
                <div className="text-right text-[12px] flex-none"><p className="font-bold">{boxCell(r)}</p><p>{age(r)}</p></div></div>
            : <div className="grid grid-cols-[20px_132px_minmax(0,1.25fr)_minmax(0,.8fr)_minmax(0,1.2fr)_64px] items-center gap-3 px-2 py-2 min-h-[54px] text-[13px] leading-[1.45]">{tick}{awbOf(r, 'text-[16px]')}
                <span className="min-w-0"><b className="block truncate font-bold">{r.consignee || '—'}</b><span className="block truncate text-[12px] text-[#5F6675]">{r.dest_city || r.dest_country}</span></span>
                <span className="min-w-0"><span className="block">{boxCell(r)}</span><span className="block text-[12px] text-[#5F6675]">{kg((r.weight * boxesOf(r).length) / r.boxes.length)}</span></span>
                <span className="flex items-baseline gap-2 min-w-0">{dot(r)}<span className="min-w-0">{r.current_status || 'New'}</span></span><span className="text-right" title="Since the last update">{age(r)}</span></div>}</li>;
    };
    const loadRows = (data?.loads || []).filter(l => !words.length || words.every(w => l.mawb.toLowerCase().includes(w)) || all.some(r => r.load_id === l.id && hit(r)));
    const loadLine = (l: StockLoad) => {
        const n = late(l), put = localStorage.getItem(`alf_not_yet_${l.id}`) === today(), due = n !== null && n > 0 && !put;
        const text = due ? `Was due ${n === 1 ? 'yesterday' : `${n} days ago`}. Has it left?` : n === 0 ? 'Leaves today' : l.closed ? 'Closed, still here' : 'Open, still adding';
        const inside = words.length ? all.filter(r => r.load_id === l.id && hit(r)).slice(0, 3).map(r => r.awb).join(', ') : '';
        return <li key={l.id} data-load={l.id} className="border-b border-[#ECECF0] py-3.5 lg:px-1 lg:grid lg:grid-cols-[minmax(0,1.2fr)_minmax(0,.9fr)_minmax(0,1.2fr)_190px] lg:items-center lg:gap-4 text-[13px]">
            <div className="min-w-0"><PageLink page="consolidation.html" search={`?tab=mawb&load=${l.id}`} className="block text-[18px] font-extrabold tracking-[-.02em] text-[#703280] hover:underline break-all">{l.mawb}</PageLink>
                <span className="text-[12px] text-[#5F6675]">{[MODE_NAME[modeOf(l)], loadTrip(l)].filter(Boolean).join(', ')}</span></div>
            <p className="max-lg:mt-1">{`${plural(l.shipments, 'shipment')}, ${plural(l.boxes, 'box', 'boxes')}`}{!l.whole && <span className="block text-[12px] text-[#5F6675]">of your branch</span>}{inside && <span className="block text-[12px] font-bold text-[#B5432F]">{inside}</span>}</p>
            <p className={`font-bold max-lg:mt-0.5 ${due ? 'text-[#B5432F]' : 'text-[#5F6675]'}`}>{text}</p>
            <div className="flex items-center justify-end gap-2 max-lg:mt-2 max-lg:justify-start max-lg:flex-row-reverse">
                {due && <button type="button" data-not-yet onClick={() => { localStorage.setItem(`alf_not_yet_${l.id}`, today()); redraw(x => x + 1); }} className="min-h-[44px] px-3 font-bold">Not yet</button>}
                <button type="button" data-send-load onClick={() => setJob({ branch: data!.branch, branchName, load: l })} className={`btn ${due ? 'btn-coral' : 'btn-light'} max-lg:flex-1 max-lg:justify-center`}>Sent out</button></div></li>;
    };
    const empty = (text: string) => <li className="py-14 text-center text-[14px] text-[#5F6675]">{text}</li>;
    const nothing = error || (!data ? 'Loading…' : !known ? 'Choose the branch to see its stock.' : words.length ? 'Nothing matches here.'
        : tab === 'waiting' ? 'Nothing is waiting here.' : tab === 'load' ? 'No load with cargo here.' : 'Everything booked here is received.');
    const tickAll = tab !== 'load' && shown.length > 1 && <label className="ml-auto flex items-center gap-2 min-h-[44px] font-bold cursor-pointer">{most.length < shown.length ? `Select the first ${MOST}` : `Select all ${most.length}`}<input type="checkbox" id="stockTickAll" className={box} checked={allOn} onChange={e => toggle(most.map(r => r.awb), e.target.checked)} /></label>;
    const list = tab === 'load' ? <>
        <ul id="stockLoads">{loadRows.length ? loadRows.map(loadLine) : empty(nothing)}</ul>
        {loadRows.length > 0 && <p className="mt-4 max-w-[620px] text-[13px] text-[#5F6675]">Sent out takes every box in the load out of stock. The status is your choice, so it can stay the same. Closing a load only stops adding to it.</p>}
    </> : <>
        {(old.length > 0 || (!phone && shown.length > 1)) && <div className="flex items-center gap-x-2 max-lg:justify-between min-h-[44px] text-[12px] lg:text-[13px]">
            {old.length > 0 && <><span className="text-[#5F6675]">{phone ? `${old.length} not updated for ${OLD} days` : <><b className="font-extrabold text-[#111827]">{plural(old.length, 'shipment')}</b>{` had no update for ${OLD} days.`}</>}</span>
                <button type="button" data-old aria-pressed={onlyOld} onClick={() => { setOnlyOld(v => !v); clear(); }} className="min-h-[44px] px-1 font-bold text-[#B5432F] underline underline-offset-4">{onlyOld ? 'Show all' : phone ? 'Check them' : 'Check if they are here'}</button></>}
            {!phone && tickAll}
        </div>}
        <ul id="stockList" aria-busy={!data && !error}>{shown.length ? shown.map(line) : empty(nothing)}</ul>
    </>;

    // ---------- the dark bar: what is ticked, and where it goes ----------
    const link = (id: string, name: string, act: () => void) => <button key={id} type="button" data-act={id} disabled={busy} onClick={act} className="min-h-[44px] text-[13px] font-bold"><span className="border-b-[1.5px] border-white/35 pb-0.5 whitespace-nowrap">{name}</span></button>;
    const sendOut = () => { if (chosen.length > MOST) { toast(false, `${MOST} shipments at a time.`); return; } setJob({ branch: data!.branch, branchName, items: items() }); };
    const links = <>
        {onlyOld && link('here', 'Still here', stillHere)}
        {tab === 'waiting' && link('load', 'Add to a load', () => setMove({ to: 'load', branch: data!.branch, items: items() }))}
        {tab === 'waiting' && link('branch', 'Move to a branch', () => setMove({ to: 'branch', branch: data!.branch, items: items() }))}
        {tab === 'booked' && link('out', 'Sent out', sendOut)}
    </>;
    const main = tab === 'booked' ? <button type="button" id="stockReceived" className="btn btn-coral flex-none" disabled={busy} onClick={received}>Received</button>
        : <button type="button" id="stockSend" className="btn btn-coral flex-none" disabled={busy} onClick={sendOut}>Sent out</button>;
    const sums = <div className="min-w-0"><b className="block text-[19px] font-extrabold tracking-[-.02em] leading-snug" aria-live="polite">{plural(chosen.length, 'shipment')}</b><span className="block text-[12px] text-[#C5CAD4]">{`${plural(boxCount, 'box', 'boxes')}, ${kg(weight)}`}</span></div>;
    const bar = !chosen.length || tab === 'load' ? null : phone
        ? <div data-step-bar data-stock-bar className="fixed inset-x-3 z-40 bg-[#111827] text-white rounded-[24px] px-4 py-3 shadow-[0_18px_40px_-16px_rgba(17,24,39,.55)]" style={{ bottom: 'calc(5.25rem + env(safe-area-inset-bottom, 0px))' }}>
            <div className="flex items-center justify-between gap-3">{sums}{main}</div><div className="flex flex-wrap gap-x-5">{links}</div></div>
        : <div data-stock-bar role="region" aria-label="Ticked shipments" className="absolute bottom-4 inset-x-0 z-10 flex items-center gap-6 bg-[#111827] text-white rounded-[24px] pl-6 pr-3.5 py-2.5 shadow-[0_8px_16px_-10px_rgba(17,24,39,.5)]">{sums}<div className="ml-auto flex gap-x-6">{links}</div>{main}</div>;

    const pickBranch = data?.can_switch && <label className="relative flex items-center gap-1.5 min-h-[44px] max-w-full text-[15px] font-extrabold tracking-[-.01em] rounded-xl focus-within:outline focus-within:outline-2 focus-within:outline-offset-2">
        <span className="truncate">{known ? `${branchName} (${data.branch})` : 'Choose the branch'}</span><Icon name="chevDown" cls="w-4 h-4 flex-none" />
        <select id="stockBranch" aria-label="Branch" className="absolute inset-0 w-full h-full opacity-0 cursor-pointer text-[16px]" value={known ? data.branch : ''} onChange={e => toBranch(e.target.value)}>
            {!known && <option value="">Choose the branch…</option>}{data.branches.map(b => <option key={b.branch_code} value={b.branch_code}>{`${b.branch_name} (${b.branch_code})`}</option>)}</select></label>;
    const tabs = <div className="flex items-start gap-9 max-lg:gap-0 max-lg:justify-between border-b border-[#ECECF0]" role="group" aria-label="Stock">
        {TABS.map(([k, name]) => <button key={k} type="button" data-tab={k} aria-pressed={tab === k} onClick={() => go(k)} className={`text-left pb-2 -mb-px border-b-[3px] text-[13px] font-bold ${tab === k ? 'border-coral-500 text-[#111827]' : 'border-transparent text-[#5F6675] hover:text-[#111827]'}`}>
            <b className="block text-[28px] lg:text-[30px] leading-9 font-extrabold tracking-[-.03em] tabular-nums">{data ? new Set(all.filter(r => r.grp === k).map(r => r.awb)).size : '–'}</b>{name}</button>)}
        {!phone && <div className="ml-auto mt-2 min-w-0">{pickBranch}</div>}</div>;
    const sentBtn = <button type="button" data-sent-open disabled={!data?.branch} onClick={() => setSent('')} className="min-h-[44px] px-2 max-lg:px-0 text-[13px] font-bold whitespace-nowrap hover:text-[#B5432F]">Sent out lately</button>;
    const top = <>
        {phone && pickBranch}{tabs}
        <form id="stockForm" onSubmit={e => { e.preventDefault(); if (phone) scan.current?.blur(); take(find); }} className="flex items-center gap-3 border-b-2 border-[#111827] mt-1.5 pt-1 pb-2">
            <Icon name="barcode" cls="w-[22px] h-[22px] flex-none" />
            <input ref={scan} id="stockScan" value={find} onChange={e => setFind(e.target.value)} autoComplete="off" enterKeyHint="go" placeholder="Scan or find in stock" aria-label="Scan or find in stock"
                className="flex-1 min-w-0 bg-transparent border-0 outline-none text-[19px] lg:text-[22px] font-bold tracking-[-.02em] placeholder:text-[#767C89]" />
            {find && <button type="button" aria-label="Clear" onClick={() => setFind('')} className="grid place-items-center w-11 h-11 rounded-full text-[#5F6675] flex-none"><Icon name="x" cls="w-4 h-4" /></button>}
            {!phone && sentBtn}
            {!phone && <PhoneScanButton label="AWB" onCode={take} place="flex flex-none w-11 h-11" />}
            <button type="button" aria-label="Scan with the camera" title="Scan with the camera" onClick={() => camera({ title: 'Scan stock', continuous: true, onScan: c => takeRef.current(c) })} className={`grid place-items-center w-11 h-11 rounded-full flex-none ${phone ? 'bg-[#111827] text-white' : 'bg-[#F7F6F9] hover:bg-[#ECEAF0]'}`}><Icon name="camera" cls="w-[18px] h-[18px]" /></button>
        </form>
        {phone && <div className="flex items-center justify-between text-[12px]">{sentBtn}{tickAll}</div>}
    </>;
    const takeRef = useRef(take);   // the camera stays open while the list changes
    takeRef.current = take;

    return (
        <AppFrame after={<>
            <SendOut job={job} agents={data?.agents || []} statuses={data?.statuses || []} onClose={() => setJob(null)} onDone={done} />
            <StockMove job={move} branches={data?.branches || []} onClose={() => setMove(null)} onDone={done} />
            <SentList find={sent} branch={data?.branch || ''} onClose={() => setSent(null)} onBack={load} /></>}>
            {phone ? <div className="flex-1 overflow-y-auto pr-1 custom-scrollbar" data-stock-page><div className="pb-52">{top}{list}</div>{bar}</div>
                : <div className="flex-1 min-h-0 flex flex-col [&>*]:shrink-0 overflow-auto custom-scrollbar" data-stock-page>{top}
                    <div className="relative flex-1 min-h-[260px]"><div tabIndex={0} role="region" aria-label="Cargo in stock" className="absolute inset-0 overflow-auto custom-scrollbar pr-1 pb-28">{list}</div>{bar}</div></div>}
        </AppFrame>
    );
}
