// Loads, "Waiting and loading": the cargo waiting in stock on the left, by country; one open load on the right.
// Tick lines and put them in the load, or scan / type an AWB. Choosing a load filters the cargo to its country and cargo
// type (Air, Sea, Road); anything that does not match the load gives an alert before it goes in. Everything else about a load (status, costs, manifest,
// box numbers, taking a shipment out) is in its window: onOpen(id).
// Data: the cargo from GET /api/stock (useStock) · the load from GET /api/consolidation?id= · POST add
import { useCallback, useEffect, useRef, useState } from 'react';
import { BookedDays } from './BookedDays';
import { LoadTabs } from './LoadTabs';
import { wrongLoad, type Facts } from './WrongLoad';
import { Icon } from '../Icon';
import { Modal } from '../Modal';
import { PageLink } from '../PageLink';
import { ScanInput } from '../fields/Scan';
import { api } from '../../lib/api';
import { clean } from '../../lib/format';
import { useLive } from '../../lib/live';
import { MODES, MODE_NAME, modeOf, type Mode } from '../../lib/loadModes';
import { ALL_LANDS, branchLabel, cargoMode, daysSince, landOf, landTabs, leaves, mismatch, shortLand, waitingRows, type StockRow } from '../../lib/loadBoard';
import { pickBoxes } from '../../lib/pickBoxes';
import { loadTrip, plural, type Load } from '../../lib/shipmentRows';
import { beep, toast } from '../../lib/toast';
import { usePhone } from '../../lib/usePhone';

export type BoardLoad = Load & { weight?: number; origin_branch?: string | null; created_at?: string };
type StockLoad = Load & { boxes: number; weight: number; whole: boolean };
export type StockData = { branch: string; can_switch: boolean; branches: { branch_code: string; branch_name: string }[]; rows: StockRow[]; loads: StockLoad[] };
type Item = { awb: string; consignee?: string; dest_city?: string; dest_country?: string; in_pieces?: number; in_weight?: number; boxes_in?: number[] | null; boxes_total?: number; box_labels?: string | null };
type Detail = { consolidation: BoardLoad & { box_range?: string | null; origin_name?: string }; items: Item[] };
type Put = { awb: string; boxes: number[] | null };   // boxes null = all of them

const MOST = 200;
const keyOf = (r: StockRow) => `${r.branch} ${r.awb}`;   // boxes of one shipment can be in two branches
const kgText = (n: number) => (Math.round(n * 10) / 10).toLocaleString('en-US');
const underline = 'font-bold underline underline-offset-4 decoration-[1.5px]';

/** the cargo in stock: one branch, or every branch for head office and unlocked Operations staff (others always get their own) */
export function useStock(place: string, on: boolean, ops: boolean) {
    const [stock, setStock] = useState<StockData | null>(null);
    const [error, setError] = useState('');
    const asked = useRef(0);
    const load = useCallback(async () => {
        if (!on) return;
        const n = ++asked.current;
        try { const d = await api<StockData>(`/api/stock?for=load&branch=${encodeURIComponent(place)}`); if (n === asked.current) { setStock(d); setError(''); } }
        catch (e) { if (n === asked.current) setError((e as Error).message); }
    }, [place, on, ops]);   // eslint-disable-line react-hooks/exhaustive-deps -- ops: read again when they unlock or lock
    useEffect(() => { load(); }, [load]);
    useLive(load);
    return { stock, error };
}

type Props = {
    cons: BoardLoad[] | null; stock: StockData | null; error: string; showFrom: boolean;
    want: number | null; onWanted: () => void;                // a load to bring in front (a link, or just made)
    place: string; onPlace: (branch: string) => void;         // head office: the cargo of one branch, or 'ALL'
    toAdd: string[]; onAdded: () => void;                     // shipments ticked in All shipments
    onNew: (land: string, mode?: Mode) => void; onPlan?: () => void; onOpen: (id: number) => void; onClose: (c: BoardLoad, shipments: number) => void;
};

export function LoadBoard({ cons, stock, error, showFrom, want, onWanted, place, onPlace, toAdd, onAdded, onNew, onPlan, onOpen, onClose }: Props) {
    const phone = usePhone();
    const [land, setLand] = useState<string | null>(null);    // null until the first list is here
    const [cargo, setCargo] = useState<Mode | ''>('');         // '' = every cargo type
    const [find, setFind] = useState('');
    const [ticked, setTicked] = useState<Set<string>>(new Set());
    const [some, setSome] = useState<Record<string, number[]>>({});   // only these boxes of a shipment
    const [sel, setSel] = useState(0);
    const [detail, setDetail] = useState<Detail | null>(null);
    const [gone, setGone] = useState<string[]>([]);           // just put in: off the list at once, until the stock is read again
    useEffect(() => setGone([]), [stock]);
    const [busy, setBusy] = useState(false);
    const scan = useRef<HTMLInputElement>(null);
    const asked = useRef(0);

    const clear = () => { setTicked(new Set()); setSome({}); };

    // ---------- the loads ----------
    const open = (cons || []).filter(c => !c.closed);
    const fits = (c: BoardLoad) => (land === null || land === ALL_LANDS || !landOf(c.dest_country) || landOf(c.dest_country) === land) && (!cargo || modeOf(c) === cargo);
    const loads = [...open.filter(fits), ...open.filter(c => !fits(c))];      // the ones for this cargo first
    // a load in front brings its own country and cargo type to the list
    const toLoad = (c: BoardLoad) => { const l = landOf(c.dest_country) || land || ALL_LANDS; setSel(c.id); if (l !== land || (cargo && cargo !== modeOf(c))) { setFind(''); clear(); } setLand(l); setCargo(modeOf(c)); };
    const toLand = (l: string) => {
        if (l === land) return;
        const c = l === ALL_LANDS ? null : open.find(x => landOf(x.dest_country) === l);
        if (c) { toLoad(c); return; }
        setLand(l); setCargo(''); setFind(''); clear();
    };
    const current = open.find(c => c.id === sel && fits(c)) || open.find(fits) || null;
    const id = current?.id;
    const read = useCallback(async () => {
        const n = ++asked.current;
        if (!id) { setDetail(null); return; }
        try { const d = await api<Detail>(`/api/consolidation?id=${id}`); if (n === asked.current) setDetail(d); }
        catch (e) { if (n === asked.current) toast(false, (e as Error).message); }
    }, [id]);
    useEffect(() => { read(); }, [read]);
    useLive(read);
    const inside = detail?.consolidation.id === id ? detail : null;   // never the numbers of the load shown before
    const items = inside?.items || [];

    useEffect(() => {
        if (!want || !cons) return;
        const c = cons.find(x => x.id === want);
        onWanted();
        if (!c || c.closed) { onOpen(want); return; }
        toLoad(c);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [want, cons]);

    // ---------- what is waiting ----------
    const waiting = waitingRows(stock?.rows || []).filter(r => !gone.includes(r.awb));
    const tabs = landTabs(waiting, open, land);
    useEffect(() => { if (land === null && !want && stock && cons && tabs.length) toLand(tabs[0].land); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [land, want, stock, cons, tabs]);
    const here = waiting.filter(r => land === null || land === ALL_LANDS || landOf(r.dest_country) === land);
    const ofCargo = (r: StockRow, m: Mode | '') => !m || cargoMode(r.cargo) === m;
    const countOf = (m: Mode | '') => new Set(here.filter(r => ofCargo(r, m)).map(r => r.awb)).size;
    const untyped = cargo ? new Set(here.filter(r => !cargoMode(r.cargo)).map(r => r.awb)).size : 0;   // no cargo type on the booking: only under All cargo
    const words = find.toLowerCase().split(/\s+/).filter(Boolean);
    const shown = here.filter(r => ofCargo(r, cargo) && words.every(w => [r.awb, r.consignee, r.dest_city, r.dest_country].join(' ').toLowerCase().includes(w)));
    const booked = new Set((stock?.rows || []).filter(r => r.grp === 'booked' && (land === null || land === ALL_LANDS || landOf(r.dest_country) === land)).map(r => r.awb)).size;
    const chosen = here.filter(r => ticked.has(keyOf(r)));
    const boxesOf = (r: StockRow) => some[keyOf(r)]?.filter(n => r.boxes.includes(n)) || r.boxes;
    const weightOf = (r: StockRow) => (r.weight * boxesOf(r).length) / r.boxes.length;
    const ships = new Set(chosen.map(r => r.awb)).size, boxCount = chosen.reduce((n, r) => n + boxesOf(r).length, 0), weight = chosen.reduce((n, r) => n + weightOf(r), 0);
    const every = stock?.branch === 'ALL';
    const nameOf = (code: string) => branchLabel(stock?.branches.find(b => b.branch_code === code)?.branch_name || code);
    const toggle = (keys: string[], on: boolean) => setTicked(t => { const x = new Set(t); keys.forEach(k => (on ? x.add(k) : x.delete(k))); return x; });
    const boxes = async (r: StockRow) => {
        const p = await pickBoxes(r.awb, { title: 'Which boxes?', confirmText: 'Save', only: r.boxes, load: true });
        if (!p) return;
        setSome(s => { const x = { ...s }; if (p.pieces && p.pieces.length < r.boxes.length) x[keyOf(r)] = p.pieces; else delete x[keyOf(r)]; return x; });
        toggle([keyOf(r)], true);
    };
    // Enter, or a scanned barcode, in Find: tick that line
    const take = (e: React.FormEvent) => {
        e.preventDefault();
        const awb = clean(find), rows = here.filter(r => r.awb === awb);
        if (!rows.length) return;
        beep(true); setFind(''); if (!rows.every(r => ofCargo(r, cargo))) setCargo(''); toggle(rows.map(keyOf), true);
        setTimeout(() => document.querySelector(`[data-wait="${awb}"]`)?.scrollIntoView({ block: 'nearest' }), 50);
    };

    // ---------- into the load ----------
    /** what does not match the load; shipments that are not in this stock are looked up */
    async function check(list: Put[], to: BoardLoad): Promise<Facts[]> {
        const known = new Map<string, Facts>((stock?.rows || []).map(r => [r.awb, r]));
        const ask = list.map(p => p.awb).filter(a => !known.has(a));
        if (ask.length) (await api<{ bookings: Facts[] }>(`/api/consolidation?view=match&awbs=${encodeURIComponent(ask.join(','))}`)).bookings.forEach(b => known.set(b.awb, b));
        return list.map(p => known.get(p.awb)).filter((f): f is Facts => Boolean(f && mismatch(f, to)));
    }
    async function put(list: Put[], to: BoardLoad): Promise<boolean> {
        setBusy(true);
        let wrong: Facts[];
        try { wrong = await check(list, to); } catch (e) { beep(false); toast(false, (e as Error).message); setBusy(false); return false; }
        if (wrong.length) {
            beep(false);
            if (!await wrongLoad(wrong, list.length, to)) { setBusy(false); return false; }
        }
        setBusy(true);
        try {
            const r = await api<{ added: number }>('/api/consolidation', { method: 'POST', body: { action: 'add', id: to.id, awbs: list.map(p => p.awb), pieces: Object.fromEntries(list.filter(p => p.boxes).map(p => [p.awb, p.boxes])) } });
            if (r.added === list.length) setGone(g => [...g, ...list.map(p => p.awb)]);
            const left = list.length - r.added;
            beep(r.added > 0);
            toast(r.added > 0, [r.added > 0 && `${list.length === 1 ? list[0].awb : plural(r.added, 'shipment')} added to ${to.mawb}.`, left > 0 && `${left === 1 && list.length === 1 ? list[0].awb : left} already in this load. To change its boxes, take it out first.`].filter(Boolean).join(' '));
            await read();
            return true;
        } catch (e) { beep(false); toast(false, (e as Error).message); return false; }
        finally { setBusy(false); }
    }
    const putTicked = async () => {
        if (!current || busy) return;
        if (ships > MOST) { toast(false, `${MOST} shipments at a time.`); return; }
        const by = new Map<string, { n: number[]; r: StockRow }>();   // boxes of one shipment ticked in two branches: together
        chosen.forEach(r => by.set(r.awb, { r, n: [...(by.get(r.awb)?.n || []), ...boxesOf(r)] }));
        if (await put([...by.values()].map(({ r, n }) => ({ awb: r.awb, boxes: n.length < r.boxes_total ? n.sort((a, b) => a - b) : null })), current)) clear();
    };
    const putLinked = async () => {
        if (!current || busy) return;
        if (await put(toAdd.map(awb => ({ awb, boxes: null })), current)) onAdded();
    };
    const onScan = async (e: React.FormEvent) => {
        e.preventDefault();
        const list = clean(scan.current!.value).split(/[,\s]+/).filter(Boolean); scan.current!.value = '';
        if (!list.length || !current) return;
        const to = current, puts: Put[] = [];
        for (const a of [...new Set(list)]) {
            const rows = (stock?.rows || []).filter(r => r.awb === a), free = rows.filter(r => r.grp !== 'load');
            if (items.some(i => i.awb === a)) { beep(false); toast(false, `${a} is already in this load.`); continue; }
            const pick = await pickBoxes(a, { title: `Add to ${to.mawb}`, confirmText: 'Add boxes', only: free.length ? free.flatMap(r => r.boxes) : null, load: true });
            if (pick) puts.push({ awb: pick.awb, boxes: pick.pieces });
        }
        if (puts.length) await put(puts, to);
        if (!phone) scan.current?.focus();
    };

    // ---------- the left side ----------
    const box = 'relative z-[1] w-[18px] h-[18px] flex-none accent-[#111827]';
    const boxText = (r: StockRow) => { const n = boxesOf(r).length; return n < r.boxes_total ? `${n} of ${r.boxes_total} boxes` : plural(n, 'box', 'boxes'); };
    const boxCell = (r: StockRow) => (r.boxes.length > 1
        ? <button type="button" data-boxes={r.awb} title="Choose boxes" aria-label={`${boxText(r)}, choose the boxes of ${r.awb}`} onClick={() => boxes(r)} className={`relative z-[1] after:absolute after:-inset-x-2 after:-inset-y-3 underline underline-offset-[3px] decoration-[#C9CCD3] hover:decoration-[#111827] whitespace-nowrap ${some[keyOf(r)] ? 'font-bold text-[#B5432F]' : ''}`}>{boxText(r)}</button>
        : <span className="whitespace-nowrap">{boxText(r)}</span>);
    const line = (r: StockRow) => {
        const on = ticked.has(keyOf(r)), d = r.booked_at ? daysSince(r.booked_at) : null;
        const awb = <PageLink page="shipments.html" search={`?awb=${encodeURIComponent(r.awb)}`} className="relative z-[1] text-[16px] font-extrabold tabular-nums tracking-[-.01em] whitespace-nowrap hover:text-[#B5432F]">{r.awb}</PageLink>;
        const tick = <label className="flex items-center self-stretch after:absolute after:inset-0 after:cursor-pointer"><input type="checkbox" className={box} aria-label={`Tick ${r.awb}`} checked={on} onChange={e => toggle([keyOf(r)], e.target.checked)} /></label>;
        const to = land === ALL_LANDS ? [r.dest_city, shortLand(landOf(r.dest_country))].filter(Boolean).join(', ') : r.dest_city || shortLand(landOf(r.dest_country));
        const mass = `${kgText(weightOf(r))} kg${cargoMode(r.cargo) ? `, ${MODE_NAME[cargoMode(r.cargo)!]}` : ''}`;
        const age = <BookedDays days={d} />;
        return <li key={keyOf(r)} data-wait={r.awb} data-at={r.branch} className={`relative border-b border-[#ECECF0] scroll-mb-40 ${on ? 'bg-[#FEF5F2]' : 'hover:bg-[#FAFAFB]'}`}>{phone
            ? <div className="flex items-center gap-3 px-2 py-2.5">{tick}<div className="flex-1 min-w-0">{awb}<p className="text-[12px] text-[#5F6675] truncate">{[r.consignee, to].filter(Boolean).join(', ')}</p></div>
                <div className="text-right text-[12px] flex-none"><p className="font-bold">{boxCell(r)}</p><p>{mass}</p></div></div>
            : <div className="grid grid-cols-[18px_minmax(108px,1fr)_auto_auto] xl:grid-cols-[18px_118px_minmax(0,1fr)_92px_88px] items-center gap-3 px-2 py-2 min-h-[54px] text-[13px] leading-[1.45]">{tick}<div className="min-w-0 xl:contents">{awb}
                <span className="min-w-0"><b className="block truncate font-bold max-xl:font-normal max-xl:text-[12px] max-xl:text-[#5F6675]" title={r.consignee}>{r.consignee || 'No name'}</b><span className="block truncate text-[12px] text-[#5F6675] max-xl:hidden">{to}</span></span></div>
                <span><span className="block">{boxCell(r)}</span><span className="block text-[12px] text-[#5F6675] whitespace-nowrap">{mass}</span></span>
                <span className="text-right text-[12px] whitespace-nowrap">{age}{every && <span className="block text-[#5F6675] max-w-full truncate" title={nameOf(r.branch)}>{nameOf(r.branch)}</span>}</span></div>}</li>;
    };
    const first = shown.slice(0, MOST), keys = first.map(keyOf);
    const nothing = error || (place !== 'ALL' && stock && !words.length ? `Nothing here is waiting at ${nameOf(place)}.` : !stock ? 'Loading…' : words.length ? 'Nothing matches here.' : cargo ? `No ${MODE_NAME[cargo]} cargo is waiting${land && land !== ALL_LANDS ? ` for ${shortLand(land)}` : ''}.` : land && land !== ALL_LANDS ? `Nothing is waiting for ${shortLand(land)}.` : 'Nothing is waiting for a load.');
    const go = !current && cons ? <button type="button" id="boardNew" className="btn btn-coral flex-none" onClick={() => onNew(landOf(chosen[0]?.dest_country), cargoMode(chosen[0]?.cargo) || undefined)}>Make a load for them</button>
        : <button type="button" id="boardPut" className="btn btn-coral flex-none" disabled={busy || !chosen.length || !current} onClick={putTicked}>{busy ? 'Saving…' : 'Put in the load'}<Icon name="arrowRight" cls="w-4 h-4" /></button>;
    const sums = `${plural(boxCount, 'box', 'boxes')}, ${kgText(weight)} kg`;

    const left = <section aria-label="Waiting for a load" className="min-w-0 lg:min-h-0 flex flex-col">
        <div className="flex items-center justify-between gap-4 min-h-[44px]"><h2 className="text-[18px] font-extrabold tracking-[-.02em]">Waiting for a load</h2>
            {onPlan && <button id="planLoad" type="button" onClick={onPlan} className={`min-h-[44px] text-[13px] whitespace-nowrap hover:text-[#B5432F] ${underline}`}>Plan by weight</button>}</div>
        {toAdd.length > 0 && <div id="toAdd" className="flex flex-wrap items-center gap-x-3 gap-y-1 bg-[#F5F3F8] rounded-[18px] pl-4 pr-2 py-2 mb-2 text-[13px]"><b className="flex-1 min-w-[150px]">{toAdd.length === 1 ? `${toAdd[0]} is ready to add.` : `${toAdd.length} ticked shipments are ready to add.`}</b>
            {current ? <button type="button" id="boardAddTicked" className={`min-h-[44px] text-[#B5432F] ${underline}`} disabled={busy} onClick={putLinked}>{`Put in ${current.mawb}`}</button>
                : <button type="button" className={`min-h-[44px] text-[#B5432F] ${underline}`} onClick={() => onNew(landOf(stock?.rows.find(r => r.awb === toAdd[0])?.dest_country))}>Make a new load</button>}
            <button type="button" className="grid place-items-center w-11 h-11" aria-label="Do not add them" onClick={onAdded}><Icon name="x" cls="w-4 h-4" /></button></div>}
        {tabs.length > 0 && <div role="group" aria-label="Country" className="flex gap-7 max-lg:gap-6 overflow-x-auto custom-scrollbar flex-none">
            {tabs.map(t => <button key={t.land} type="button" data-land={t.land} aria-pressed={land === t.land} onClick={() => toLand(t.land)} className={`flex-none min-h-[44px] text-[14px] font-bold whitespace-nowrap border-b-[3px] ${land === t.land ? 'border-coral-500 text-[#111827]' : 'border-transparent text-[#5F6675] hover:text-[#111827]'}`}>
                {t.land === ALL_LANDS ? 'All' : shortLand(t.land) || 'No country'}<span className="ml-2 tabular-nums">{t.count}</span></button>)}</div>}
        <div role="group" aria-label="Cargo type" className="flex flex-none gap-x-6 max-xl:gap-x-4 overflow-x-auto [scrollbar-width:none] border-t border-[#ECECF0] px-2">
            {([['', 'All cargo'], ...MODES.map(m => [m.key, m.label])] as [Mode | '', string][]).map(([m, name]) => <button key={m} type="button" data-cargo={m || 'all'} aria-pressed={cargo === m} onClick={() => { if (m !== cargo) { setCargo(m); clear(); } }} className={`flex items-center gap-1.5 min-h-[44px] text-[13px] font-bold whitespace-nowrap ${cargo === m ? 'text-[#B5432F]' : 'text-[#5F6675] hover:text-[#111827]'}`}>
                {m && <Icon name={MODES.find(x => x.key === m)!.icon} cls="w-4 h-4" />}<span className={cargo === m ? 'underline underline-offset-4 decoration-[1.5px]' : ''}>{name}</span><span className="tabular-nums">{countOf(m)}</span></button>)}</div>
        <form onSubmit={take} className="flex items-center gap-3 px-2 border-y border-[#ECECF0] min-h-[46px] flex-none">
            {first.length > 0 && <input type="checkbox" id="boardAll" className={box} aria-label={first.length < shown.length ? `Select the first ${MOST}` : `Select all ${first.length}`} title="Select all" checked={keys.every(k => ticked.has(k))} onChange={e => toggle(keys, e.target.checked)} />}
            <Icon name="search" cls="w-4 h-4 flex-none text-[#5F6675]" />
            <input id="boardFind" value={find} onChange={e => setFind(e.target.value)} autoComplete="off" enterKeyHint="search" aria-label="Find in waiting" placeholder="Find" className="flex-1 min-w-0 h-11 bg-transparent border-0 outline-none text-[14px] max-lg:text-[16px] font-bold placeholder:text-[#767C89]" />
            {stock?.can_switch && <label className={`relative flex-none flex items-center gap-1 min-h-[44px] max-w-[45%] text-[12px] rounded-lg focus-within:outline focus-within:outline-2 ${place === 'ALL' ? 'text-[#5F6675] hover:text-[#111827]' : 'font-bold text-[#B5432F]'}`}><span className="truncate">{place === 'ALL' ? 'All branches' : nameOf(place)}</span><Icon name="chevDown" cls="w-3.5 h-3.5 flex-none" />
                <select id="boardBranch" aria-label="Cargo at" className="absolute inset-0 w-full h-full opacity-0 cursor-pointer text-[16px]" value={place} onChange={e => { clear(); onPlace(e.target.value); }}><option value="ALL">All branches</option>{stock.branches.map(b => <option key={b.branch_code} value={b.branch_code}>{b.branch_name}</option>)}</select></label>}
        </form>
        <div tabIndex={phone ? undefined : 0} role="region" aria-label="Shipments waiting" className="lg:flex-1 lg:min-h-0 lg:overflow-auto custom-scrollbar">
            <ul id="boardList" aria-busy={!stock && !error}>{shown.length ? shown.map(line) : <li className="py-14 text-center text-[14px] text-[#5F6675]">{nothing}</li>}</ul>
            {untyped > 0 && !words.length && <p className="px-2 pt-3 text-[12px] text-[#5F6675]">{`${plural(untyped, 'shipment')} without a cargo type. `}<button type="button" data-untyped onClick={() => { setCargo(''); clear(); }} className="font-bold text-[#111827] underline underline-offset-4">Show all cargo</button></p>}
            {booked > 0 && !words.length && <p className="px-2 py-3 text-[12px] text-[#5F6675]">{`${plural(booked, 'more shipment')} booked, not received yet. `}<PageLink page="stock.html" className="font-bold text-[#111827] underline underline-offset-4">Open Stock</PageLink></p>}
        </div>
        {!phone && <div data-board-bar className="flex items-center justify-between gap-4 border-t-2 border-[#111827] pt-3 flex-none min-h-[62px]"><p className="text-[14px]" aria-live="polite">{chosen.length ? <><b className="font-extrabold">{plural(ships, 'shipment')}</b>{`, ${sums}`}</> : <span className="text-[#5F6675]">Tick shipments to put them in the load.</span>}</p>{(chosen.length > 0 || current) && go}</div>}
    </section>;

    // ---------- the right side: the load ----------
    const c = inside?.consolidation || current;
    const when = leaves(current?.departure_date);
    const number = (id: string, n: string | number, name: string) => <div><b id={id} className="block text-[27px] lg:text-[30px] leading-9 font-extrabold tracking-[-.03em] tabular-nums">{inside ? n : '–'}</b><span className="text-[13px] text-[#D9CFE6]">{name}</span></div>;
    const right = <section aria-label="Load" className="min-w-0 lg:min-h-0 flex flex-col max-lg:mb-5">
        <LoadTabs loads={loads} current={current?.id} fits={fits} onPick={l => { toLoad(l); if (!phone) setTimeout(() => scan.current?.focus(), 0); }} onNew={() => onNew(land && land !== ALL_LANDS ? land : '', cargo || undefined)} />
        <div id="loadPanel" className="flex-1 lg:min-h-0 flex flex-col bg-[#2F1B4D] text-white rounded-b-[28px] p-5 lg:p-6">{!current || !c
            ? <div className="flex-1 flex flex-col items-start justify-center gap-4 py-6"><div><p className="text-[20px] font-extrabold tracking-[-.02em]">{cons ? (`No open ${cargo ? MODE_NAME[cargo] + ' ' : ''}load${land && land !== ALL_LANDS ? ` to ${shortLand(land)}` : ''}`) : 'Loading…'}</p>{cons && <p className="text-[13px] text-[#D9CFE6] mt-1">Make one, then tick or scan shipments into it.</p>}</div>
                {cons && <button type="button" className="min-h-[44px] px-6 rounded-full bg-white text-[#111827] text-[14px] font-bold" onClick={() => onNew(land && land !== ALL_LANDS ? land : '', cargo || undefined)}>New load</button>}</div>
            : <>
                <h2 id="loadNo" className="text-[25px] lg:text-[28px] leading-tight font-extrabold tracking-[-.03em] tabular-nums break-all">{current.mawb}</h2>
                <p className="text-[13px] text-[#D9CFE6]">{[`${MODE_NAME[modeOf(current)]}${current.dest_country ? ` to ${shortLand(landOf(current.dest_country))}` : ''}`, current.flight_no || current.vessel || current.carrier].filter(Boolean).join(', ')}{when && <>{', '}<span className={when.late ? 'font-bold text-[#FFB9AB]' : ''}>{when.text}</span></>}
                    {(showFrom || inside?.consolidation.box_range) && <span className="block">{[showFrom && current.origin_branch && `From ${inside?.consolidation.origin_name || nameOf(current.origin_branch)}`, inside?.consolidation.box_range && `boxes numbered ${inside.consolidation.box_range}`].filter(Boolean).join(', ').replace(/^b/, 'B')}</span>}</p>
                <div className="flex gap-9 max-xl:gap-6 mt-3 mb-4">{number('loadShip', items.length, items.length === 1 ? 'shipment' : 'shipments')}{number('loadBoxes', items.reduce((n, i) => n + (+(i.in_pieces || 0)), 0), 'boxes')}{number('loadKg', kgText(items.reduce((n, i) => n + (+(i.in_weight || 0)), 0)), 'kg')}</div>
                <form id="loadScan" className="flex items-center gap-2" onSubmit={onScan}><ScanInput ref={scan} mode="submit" continuous inputProps={{ id: 'loadInput', className: 'field scan !text-[#111827]', placeholder: 'Scan or enter AWB', autoComplete: 'off', enterKeyHint: 'go', 'aria-label': 'AWB into this load' }} /><button className="flex-none min-h-[48px] px-5 rounded-full bg-[#E86D58] text-[#111827] text-[14px] font-bold disabled:opacity-50" disabled={busy}>Add</button></form>
                <div className="max-lg:hidden flex-1 min-h-[72px] flex flex-col mt-4">{!inside ? null : !items.length ? <p className="text-[13px] text-[#D9CFE6]">Empty. Scan or enter an AWB, or tick shipments on the left.</p> : <>
                    <p className="text-[12px] text-[#D9CFE6] pb-1.5 border-b border-white/15">Last added</p>
                    <ul id="loadLast" className="flex-1 min-h-0 overflow-auto custom-scrollbar">{[...items].reverse().slice(0, 30).map(i => <li key={i.awb} data-in={i.awb} className="grid grid-cols-[112px_minmax(0,1fr)_auto] items-center gap-3 min-h-[40px] py-1.5 border-b border-white/15 text-[13px]">
                        <b className="font-extrabold tabular-nums">{i.awb}</b><span className="truncate text-[#D9CFE6]">{i.dest_city || i.dest_country}</span><span className="text-right whitespace-nowrap">{i.boxes_in ? `${i.in_pieces} of ${i.boxes_total} boxes` : plural(+(i.in_pieces || 0), 'box', 'boxes')}</span></li>)}</ul></>}</div>
                <div className="flex items-center justify-between gap-3 mt-4 pt-3 border-t border-white/15 flex-none">
                    <button type="button" id="loadAll" className={`min-h-[44px] text-[14px] text-left ${underline}`} onClick={() => onOpen(current.id)}>Open load<span className="sr-only">{`, ${current.mawb}`}</span></button>
                    <button type="button" id="loadClose" className="min-h-[44px] px-5 rounded-full bg-white text-[#111827] text-[14px] font-bold disabled:opacity-40" disabled={!inside || !items.length || busy} onClick={() => onClose(current, items.length)}>Close load</button></div>
            </>}</div>
    </section>;

    if (phone) return <div data-load-board className={chosen.length ? 'pb-40' : ''}>{right}{left}
        {chosen.length > 0 && <div data-step-bar data-board-bar className="fixed inset-x-3 z-40 flex items-center justify-between gap-3 bg-[#111827] text-white rounded-[24px] px-4 py-3 shadow-[0_18px_40px_-16px_rgba(17,24,39,.55)]" style={{ bottom: 'calc(5.25rem + env(safe-area-inset-bottom, 0px))' }}>
            <div className="min-w-0"><b className="block text-[17px] font-extrabold tracking-[-.02em] leading-snug" aria-live="polite">{plural(ships, 'shipment')}</b><span className="block text-[12px] text-[#C5CAD4]">{sums}</span></div>{go}</div>}</div>;
    return <div data-load-board className="flex-1 min-h-[520px] grid grid-cols-[minmax(0,1.2fr)_minmax(290px,1fr)] xl:grid-cols-[minmax(0,1.2fr)_minmax(330px,1fr)] xl:gap-11 gap-5 pt-3">{left}{right}</div>;
}

/** the closed loads of the last 90 days: which are still here, and which have left */
export function ClosedLoads({ open, cons, stock, onClose, onOpen, onSend }: { open: boolean; cons: BoardLoad[]; stock: StockData | null; onClose: () => void; onOpen: (id: number) => void; onSend: (id: number) => void }) {
    const [find, setFind] = useState('');
    useEffect(() => { if (open) setFind(''); }, [open]);
    const still = new Map((stock?.loads || []).map(l => [l.id, l]));
    const w = find.trim().toLowerCase();
    const list = cons.filter(c => c.closed && (!w || [c.mawb, c.dest_country, c.flight_no, c.vessel, c.carrier].join(' ').toLowerCase().includes(w))).sort((a, b) => Number(still.has(b.id)) - Number(still.has(a.id)));
    return <Modal id="closedLoads" open={open} onClose={onClose} panelClassName="max-w-2xl" labelledBy="closedTitle">
        <div className="flex items-start justify-between gap-3"><div><h3 id="closedTitle" className="text-lg font-extrabold">Closed loads</h3><p className="text-[12px] text-[#5F6675]">Open one to print it, change its status or reopen it.</p></div>
            <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}><Icon name="x" /></button></div>
        <input id="closedFind" className="field mt-4" placeholder="Find a load" aria-label="Find a load" autoComplete="off" value={find} onChange={e => setFind(e.target.value)} />
        <ul className="mt-2 max-h-[55vh] overflow-y-auto custom-scrollbar">{list.length ? list.map(c => { const s = still.get(c.id); return <li key={c.id} data-closed={c.id} className="flex items-center gap-4 py-3 border-b border-[#ECECF0] text-[13px]">
            <button type="button" className="flex-1 min-w-0 text-left min-h-[44px]" onClick={() => onOpen(c.id)}><b className="block text-[16px] font-extrabold tracking-[-.02em] text-[#703280] break-all hover:underline">{c.mawb}</b>
                <span className="text-[12px] text-[#5F6675]">{[shortLand(landOf(c.dest_country)), loadTrip(c), plural(c.shipments || 0, 'shipment')].filter(Boolean).join(', ')}</span></button>
            <span className={`text-right font-bold ${s ? 'text-[#B5432F]' : 'text-[#5F6675]'}`}>{s ? 'Closed, still here' : stock ? 'Not in stock' : ''}</span>
            {s?.whole && <button type="button" className="btn btn-light flex-none" onClick={() => onSend(c.id)}>Sent out</button>}</li>; }) : <li className="py-12 text-center text-[14px] text-[#5F6675]">{w ? 'Nothing matches here.' : 'No closed load in the last 90 days.'}</li>}</ul>
    </Modal>;
}
