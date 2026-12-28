// Between branches, on the Loads page. SendBoard: the cargo here on the left, tick or scan what goes, the branch it goes to
// and the vehicle on the right. ReceiveBoard: what is on the way here on the left, scan it in on the right.
// SentManifests: what left in the last 30 days, and whether it has arrived. Data: /api/transfers (the page reads it).
import { useEffect, useRef, useState } from 'react';
import { BookedDays } from './BookedDays';
import { Icon } from '../Icon';
import { Modal } from '../Modal';
import { PageLink } from '../PageLink';
import { ScanInput } from '../fields/Scan';
import { api } from '../../lib/api';
import { confirm } from '../../lib/dialogs';
import { clean } from '../../lib/format';
import { ALL_LANDS, branchLabel, daysSince, landOf, landTabs, shortLand, type StockRow } from '../../lib/loadBoard';
import { pickBoxes } from '../../lib/pickBoxes';
import { plural } from '../../lib/shipmentRows';
import { beep, toast } from '../../lib/toast';
import { usePhone } from '../../lib/usePhone';

export type Held = { awb: string; booked_at?: string | null; consignee?: string; dest_city?: string; dest_country?: string; current_status?: string; pieces: number; boxes: number[] | null; boxes_total: number; weight: number };
type Transfer = { status: string; pieces?: number[] | null; missing_pieces?: number[] | null; bookings?: { awb: string; consignee?: string; pieces?: number | string } };
export type Trip = { id: number; manifest_no: string; from_branch: string; to_branch: string; status: string; vehicle?: string; driver?: string; seal_no?: string; created_at: string; transfers: Transfer[] };
export type TransferData = { branch?: string; can_switch?: boolean; held: Held[]; incoming: Trip[]; outgoing: Trip[]; branches: { branch_code: string; branch_name: string; is_hub?: boolean }[] };
type Common = { data: TransferData; reload: () => Promise<void>; onPrint: (id: number) => void; onExport: (id: number) => void };

const MOST = 300;   // the server takes this many at a time
const link = 'font-bold underline underline-offset-4 decoration-[1.5px]';
const board = 'lg:flex-1 lg:min-h-[560px] lg:grid lg:grid-cols-[minmax(0,1.2fr)_minmax(290px,1fr)] xl:grid-cols-[minmax(0,1.2fr)_minmax(330px,1fr)] xl:gap-11 lg:gap-5 lg:pt-3';
const card = 'flex-1 lg:min-h-0 flex flex-col bg-[#2F1B4D] text-white rounded-b-[28px] p-5 lg:p-6';
const kgText = (n: number) => (Math.round(n * 10) / 10).toLocaleString('en-US');
const when = (v: string) => new Date(v).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const nameIn = (d: TransferData, code?: string) => branchLabel(d.branches.find(b => b.branch_code === code)?.branch_name || code || '');
const Strip = ({ children }: { children: React.ReactNode }) => <div className="flex-none flex items-center gap-2 h-12 px-5 lg:px-6 rounded-t-[28px] bg-[#EFEBF4] text-[13px] font-bold text-[#4A4258]">{children}</div>;
const Total = ({ id, n, name }: { id: string; n: string | number; name: string }) => <div><b id={id} className="block text-[27px] lg:text-[30px] leading-9 font-extrabold tracking-[-.03em] tabular-nums">{n}</b><span className="text-[13px] text-[#D9CFE6]">{name}</span></div>;

// ---------- send ----------
export function SendBoard({ data, reload, onPrint }: Omit<Common, 'onExport'>) {
    const phone = usePhone();
    const [land, setLand] = useState(ALL_LANDS);
    const [find, setFind] = useState('');
    const [ticked, setTicked] = useState<string[]>([]);                 // in the order they were added
    const [some, setSome] = useState<Record<string, number[]>>({});     // only these boxes of a shipment
    const [to, setTo] = useState('');
    const [trip, setTrip] = useState({ vehicle: '', driver: '', seal: '', notes: '' });
    const [more, setMore] = useState(false);                            // phone: the vehicle fields are folded away
    const [busy, setBusy] = useState(false);
    const scan = useRef<HTMLInputElement>(null), dest = useRef<HTMLSelectElement>(null);
    const { held } = data;
    useEffect(() => setTicked(t => t.filter(a => held.some(h => h.awb === a))), [held]);

    const tabs = landTabs(held as unknown as StockRow[], [], land);
    const words = find.toLowerCase().split(/\s+/).filter(Boolean);
    const rows = held.filter(h => (land === ALL_LANDS || landOf(h.dest_country) === land) && words.every(w => [h.awb, h.consignee, h.dest_city, h.dest_country].join(' ').toLowerCase().includes(w)))
        .sort((a, b) => (a.booked_at || '9').localeCompare(b.booked_at || '9'));   // the oldest booking first
    const going = ticked.flatMap(a => held.find(h => h.awb === a) || []);
    const countOf = (h: Held) => some[h.awb]?.length || +h.pieces || 1;
    const weightOf = (h: Held) => (+h.weight || 0) * countOf(h) / (+h.pieces || 1);
    const boxCount = going.reduce((n, h) => n + countOf(h), 0), kg = going.reduce((n, h) => n + weightOf(h), 0);
    const boxText = (h: Held) => (countOf(h) < +h.boxes_total ? `${countOf(h)} of ${h.boxes_total} boxes` : plural(countOf(h), 'box', 'boxes'));
    const drop = (awbs: string[]) => { setTicked(t => t.filter(a => !awbs.includes(a))); setSome(s => Object.fromEntries(Object.entries(s).filter(([a]) => !awbs.includes(a)))); };
    const toggle = (awbs: string[], on: boolean) => (on ? setTicked(t => [...t, ...awbs.filter(a => !t.includes(a))]) : drop(awbs));
    const choose = async (h: Held, confirmText: string) => {
        if (+h.pieces > 1) {
            const p = await pickBoxes(h.awb, { title: 'Boxes to send', confirmText, only: h.boxes && h.boxes.length < +h.boxes_total ? h.boxes : null });
            if (!p) return false;
            setSome(s => { const x = { ...s }; if (p.pieces && p.pieces.length < +h.pieces) x[h.awb] = p.pieces; else delete x[h.awb]; return x; });
        }
        toggle([h.awb], true);
        return true;
    };
    const onScan = async (e: React.FormEvent) => {
        e.preventDefault();
        const a = clean(scan.current!.value); scan.current!.value = '';
        if (!a) return;
        const h = held.find(x => x.awb === a);
        if (!h) { beep(false); toast(false, `${a} is not at ${nameIn(data, data.branch)}, or is already on the way.`); }
        else if (await choose(h, 'Add')) { beep(true); toast(true, `${a} added.`); }
        if (!phone) scan.current?.focus();
    };
    const send = async () => {
        if (busy || !going.length) return;
        if (!to) { toast(false, 'Choose the branch to send to.'); dest.current?.scrollIntoView({ block: 'center' }); dest.current?.focus(); return; }
        if (going.length > MOST) { toast(false, `${MOST} shipments at a time.`); return; }
        if (!await confirm({ title: `Send ${plural(going.length, 'shipment')} to ${nameIn(data, to)}?`, message: 'A transfer manifest is created. The receiving branch scans them in on arrival.', confirmText: 'Send' })) return;
        setBusy(true);
        try {
            const r = await api<{ id: number; manifest_no: string; count: number }>('/api/transfers', { method: 'POST', body: { action: 'outbound', branch: data.branch, awbs: going.map(h => h.awb), pieces: Object.fromEntries(going.filter(h => some[h.awb]).map(h => [h.awb, some[h.awb]])), to_branch: to, ...trip } });
            toast(true, `${r.manifest_no}: ${plural(r.count, 'shipment')} sent.`);
            setTicked([]); setSome({}); setTrip({ vehicle: '', driver: '', seal: '', notes: '' });
            await reload();
            onPrint(r.id);
        } catch (e) { toast(false, (e as Error).message); }
        setBusy(false);
    };

    const box = 'relative z-[1] w-[18px] h-[18px] flex-none accent-[#111827]';
    const line = (h: Held) => {
        const on = ticked.includes(h.awb), age = <BookedDays days={h.booked_at ? daysSince(h.booked_at) : null} />;
        const awb = <PageLink page="shipments.html" search={`?awb=${encodeURIComponent(h.awb)}`} className="relative z-[1] text-[16px] font-extrabold tabular-nums tracking-[-.01em] whitespace-nowrap hover:text-[#B5432F]">{h.awb}</PageLink>;
        const place = [h.dest_city, shortLand(landOf(h.dest_country))].filter(Boolean).join(', ');
        const boxes = +h.pieces > 1 ? <button type="button" data-boxes={h.awb} title="Choose boxes" aria-label={`${boxText(h)}, choose the boxes of ${h.awb}`} onClick={() => choose(h, 'Save')} className={`relative z-[1] after:absolute after:-inset-x-2 after:-inset-y-3 underline underline-offset-[3px] decoration-[#C9CCD3] hover:decoration-[#111827] whitespace-nowrap ${some[h.awb] ? 'font-bold text-[#B5432F]' : ''}`}>{boxText(h)}</button> : <span className="whitespace-nowrap">{boxText(h)}</span>;
        return <li key={h.awb} data-held={h.awb} className={`relative flex items-center gap-3 px-2 py-2 min-h-[54px] border-b border-[#ECECF0] text-[13px] leading-[1.45] ${on ? 'bg-[#FEF5F2]' : 'hover:bg-[#FAFAFB]'}`}>
            <label className="flex items-center self-stretch after:absolute after:inset-0 after:cursor-pointer"><input type="checkbox" data-ob={h.awb} className={box} aria-label={`Tick ${h.awb}`} checked={on} onChange={e => toggle([h.awb], e.target.checked)} /></label>
            <div className="flex-1 min-w-0 xl:grid xl:grid-cols-[118px_minmax(0,1fr)] 2xl:grid-cols-[118px_minmax(0,1fr)_minmax(0,.8fr)] xl:gap-3 xl:items-center">{awb}
                <span className="block min-w-0 truncate max-xl:text-[12px] max-xl:text-[#5F6675]"><b className="font-normal xl:font-bold xl:block xl:truncate" title={h.consignee}>{h.consignee || 'No name'}</b><span className="xl:hidden">{place && `, ${place}`}</span><span className="max-xl:hidden block truncate text-[12px] text-[#5F6675]">{place}</span></span>
                <span className="max-2xl:hidden text-[12px] text-[#5F6675] line-clamp-2">{h.current_status}</span></div>
            <span className="flex-none xl:w-[92px] text-right"><span className="block">{boxes}</span><span className="block text-[12px] text-[#5F6675] whitespace-nowrap">{`${kgText(weightOf(h))} kg`}<span className="xl:hidden">{h.booked_at && ', '}{age}</span></span></span><span className="max-xl:hidden flex-none w-[56px] text-right text-[12px]">{age}</span></li>;
    };
    const keys = rows.map(h => h.awb);
    const left = <section aria-label="Ready to send" className="min-w-0 lg:min-h-0 flex flex-col">
        <div className="flex items-baseline justify-between gap-4 min-h-[44px] pt-2"><h2 className="text-[18px] font-extrabold tracking-[-.02em]">Ready to send</h2>
            {held.length > 0 && <p id="heldSum" className="text-[13px] text-[#5F6675]">{`${plural(held.reduce((n, h) => n + (+h.pieces || 0), 0), 'box', 'boxes')}, ${kgText(held.reduce((n, h) => n + (+h.weight || 0), 0))} kg here`}</p>}</div>
        {tabs.length > 1 && <div role="group" aria-label="Country" className="flex gap-7 max-lg:gap-6 overflow-x-auto custom-scrollbar flex-none">{[...tabs.slice(-1), ...tabs.slice(0, -1)].map(t => <button key={t.land} type="button" data-land={t.land} aria-pressed={land === t.land} onClick={() => setLand(t.land)}
            className={`flex-none min-h-[44px] text-[14px] font-bold whitespace-nowrap border-b-[3px] ${land === t.land ? 'border-coral-500 text-[#111827]' : 'border-transparent text-[#5F6675] hover:text-[#111827]'}`}>{t.land === ALL_LANDS ? 'All' : shortLand(t.land) || 'No country'}<span className="ml-2 tabular-nums">{t.count}</span></button>)}</div>}
        <div className="flex items-center gap-3 px-2 border-y border-[#ECECF0] min-h-[46px] flex-none">
            {rows.length > 0 && <input id="obAll" type="checkbox" className={box} title="Select all" aria-label={`Select all ${rows.length}`} checked={keys.every(a => ticked.includes(a))} onChange={e => toggle(keys, e.target.checked)} />}
            <Icon name="search" cls="w-4 h-4 flex-none text-[#5F6675]" />
            <input id="obFilter" value={find} onChange={e => setFind(e.target.value)} autoComplete="off" aria-label="Find a shipment here" placeholder="Find" className="flex-1 min-w-0 h-11 bg-transparent border-0 outline-none text-[14px] max-lg:text-[16px] font-bold placeholder:text-[#767C89]" /></div>
        <div tabIndex={phone ? undefined : 0} role="region" aria-label="Shipments here" className="lg:flex-1 lg:min-h-0 lg:overflow-auto custom-scrollbar">
            <ul id="obRows">{rows.length ? rows.map(line) : <li className="py-14 text-center text-[14px] text-[#5F6675]">{!data.branch ? 'Loading…' : held.length ? 'Nothing matches here.' : 'No shipment is here right now.'}</li>}</ul></div>
    </section>;

    const field = (k: keyof typeof trip, name: string, hint: string) => <label className="block min-w-0"><span className="block text-[12px] text-[#D9CFE6]">{name}</span>
        <input id={`ob${name.split(' ')[0]}`} value={trip[k]} onChange={e => setTrip({ ...trip, [k]: e.target.value })} placeholder={hint} autoComplete="off" className="w-full h-10 bg-transparent border-0 border-b border-white/30 focus:border-white outline-none text-[14px] max-lg:text-[16px] font-bold text-white placeholder:font-normal placeholder:text-[#A99BBD]" /></label>;
    const go = <button type="button" id="obSend" className="btn btn-coral flex-none" disabled={busy || !going.length} onClick={send}>{busy ? 'Sending…' : phone ? 'Send' : going.length ? `Send ${plural(going.length, 'shipment')}` : 'Send'}<Icon name="arrowRight" cls="w-4 h-4" /></button>;
    const right = <section aria-label="Send to a branch" className="min-w-0 lg:min-h-0 flex flex-col max-lg:mb-5 max-lg:mt-3">
        <Strip><Icon name="truck" cls="w-4 h-4 flex-none" /><span id="obFrom" className="truncate">{`From ${nameIn(data, data.branch)}`}</span></Strip>
        <div id="sendPanel" className={card}>
            <label className="relative block rounded-lg focus-within:outline focus-within:outline-2 focus-within:outline-offset-4"><span className="block text-[13px] text-[#D9CFE6]">Send to</span>
                <span className="flex items-center gap-2 text-[25px] lg:text-[28px] leading-tight font-extrabold tracking-[-.03em]"><span id="obToName" className="truncate">{to ? nameIn(data, to) : 'Choose branch'}</span><Icon name="chevDown" cls="w-5 h-5 flex-none" /></span>
                <select id="obTo" ref={dest} aria-label="Send to branch" value={to} onChange={e => setTo(e.target.value)} className="absolute inset-0 w-full h-full opacity-0 cursor-pointer text-[16px] text-[#111827]"><option value="">Choose the branch</option>
                    {data.branches.filter(b => b.branch_code !== data.branch).map(b => <option key={b.branch_code} value={b.branch_code}>{`${b.branch_name}${b.is_hub ? ' (hub)' : ''}`}</option>)}</select></label>
            <div className="flex gap-9 max-xl:gap-6 mt-3 mb-4"><Total id="obCount" n={going.length} name={going.length === 1 ? 'shipment' : 'shipments'} /><Total id="obBoxes" n={boxCount} name={boxCount === 1 ? 'box' : 'boxes'} /><Total id="obKg" n={kgText(kg)} name="kg" /></div>
            <form id="obScan" className="flex items-center gap-2" onSubmit={onScan}><ScanInput ref={scan} mode="submit" continuous inputProps={{ id: 'obInput', className: 'field scan !text-[#111827]', placeholder: 'Scan or enter AWB', autoComplete: 'off', enterKeyHint: 'go', 'aria-label': 'AWB to send' }} /><button className="flex-none min-h-[48px] px-5 rounded-full bg-[#E86D58] text-[#111827] text-[14px] font-bold">Add</button></form>
            <div className="max-lg:hidden flex-1 min-h-[88px] flex flex-col mt-4">{!going.length ? <p className="text-[13px] text-[#D9CFE6]">Scan or enter an AWB, or tick shipments on the left.</p>
                : <ul id="obGoing" className="flex-1 min-h-0 overflow-auto custom-scrollbar border-t border-white/15">{[...going].reverse().map(h => <li key={h.awb} data-going={h.awb} className="grid grid-cols-[112px_minmax(0,1fr)_auto_32px] items-center gap-3 min-h-[42px] border-b border-white/15 text-[13px]">
                    <b className="font-extrabold tabular-nums">{h.awb}</b><span className="truncate text-[#D9CFE6]">{h.dest_city || h.dest_country}</span><span className="text-right whitespace-nowrap">{boxText(h)}</span>
                    <button type="button" className="grid place-items-center w-8 h-10 text-[#D9CFE6] hover:text-white" aria-label={`Take out ${h.awb}`} title="Take out" onClick={() => drop([h.awb])}><Icon name="x" cls="w-3.5 h-3.5" /></button></li>)}</ul>}</div>
            {phone && <button type="button" aria-expanded={more} onClick={() => setMore(!more)} className={`self-start min-h-[44px] mt-2 text-[14px] ${link}`}>{more ? 'Hide vehicle and driver' : 'Add vehicle and driver'}</button>}
            {(!phone || more) && <div className="grid grid-cols-2 gap-x-5 gap-y-2.5 mt-3">{field('vehicle', 'Vehicle', 'Van 12')}{field('driver', 'Driver or courier', 'Name')}{field('seal', 'Seal no.', 'Optional')}{field('notes', 'Notes', 'Optional')}</div>}
            {!phone && <div className="flex justify-end mt-4 flex-none">{go}</div>}
        </div></section>;

    if (phone) return <div data-send-board className={going.length ? 'pb-40' : ''}>{right}{left}
        {going.length > 0 && <div data-step-bar className="fixed inset-x-3 z-40 flex items-center justify-between gap-3 bg-[#111827] text-white rounded-[24px] px-4 py-3 shadow-[0_18px_40px_-16px_rgba(17,24,39,.55)]" style={{ bottom: 'calc(5.25rem + env(safe-area-inset-bottom, 0px))' }}>
            <div className="min-w-0"><b className="block text-[17px] font-extrabold tracking-[-.02em] leading-snug" aria-live="polite">{plural(going.length, 'shipment')}</b><span className="block text-[12px] text-[#C5CAD4] truncate">{to ? `To ${nameIn(data, to)}` : `${plural(boxCount, 'box', 'boxes')}, ${kgText(kg)} kg`}</span></div>{go}</div>}</div>;
    return <div data-send-board className={board}>{left}{right}</div>;
}

// ---------- receive ----------
const RESULT: Record<string, [boolean, string]> = {
    received: [true, 'Received'], received_short: [true, 'Received, boxes missing'], no_boxes: [false, 'No boxes ticked'], already_here: [false, 'Already at this branch'], not_found: [false, 'AWB not found'],
    not_expected: [false, 'Not on any manifest to this branch'], wrong_branch: [false, 'Going to another branch']
};
const sentBoxes = (t: Transfer) => t.pieces || (+(t.bookings?.pieces || 1) > 1 ? Array.from({ length: +t.bookings!.pieces! }, (_, i) => i + 1) : [1]);

export function ReceiveBoard({ data, reload, onPrint, onExport }: Common) {
    const phone = usePhone();
    const [note, setNote] = useState('');
    const [last, setLast] = useState<{ k: number; awb: string; ok: boolean; text: string }[]>([]);
    const [busy, setBusy] = useState(false);
    const key = useRef(0), scan = useRef<HTMLInputElement>(null);
    const coming = data.incoming.flatMap(m => m.transfers.filter(t => t.status === 'pending'));

    async function receive(awbs: string[], pieces: Record<string, number[]> = {}) {
        setBusy(true);
        try {
            const r = await api<{ results: { awb: string; result: string; missing?: number[]; to_branch?: string }[] }>('/api/transfers', { method: 'POST', body: { action: 'inbound', branch: data.branch, awbs, pieces, note } });
            const lines = r.results.map(x => {
                const [ok, label] = RESULT[x.result] || [false, x.result];
                if (awbs.length === 1) beep(ok);
                if (x.result === 'received_short') toast(false, `${x.awb}: box ${x.missing?.join(', ')} not received, recorded as missing.`);
                return { k: ++key.current, awb: x.awb, ok, text: x.result === 'wrong_branch' && x.to_branch ? `Going to ${nameIn(data, x.to_branch)}` : x.missing ? `Box ${x.missing.join(', ')} missing` : label };
            });
            setLast(l => [...lines.reverse(), ...l]);
            const got = lines.filter(x => x.ok).length;
            if (awbs.length > 1) { beep(got > 0); toast(got > 0, `${got} of ${awbs.length} received.`); }
            if (got) setNote('');   // the note was for this scan
            await reload();
        } catch (e) { beep(false); toast(false, (e as Error).message); }
        setBusy(false);
    }
    /** the boxes that were sent, all ticked: untick what did not arrive */
    const take = async (a: string, tapped = false) => {
        const t = coming.find(x => x.bookings?.awb === a), sent = t ? sentBoxes(t) : [];
        if (sent.length > 1) {
            const p = await pickBoxes(a, { title: 'Boxes that arrived', confirmText: 'Receive', only: sent });
            if (!p) return;
            const got = p.pieces || sent;
            return receive([a], got.length < sent.length ? { [a]: got } : {});
        }
        if (tapped && !await confirm({ title: `Receive ${a}?`, message: 'Only when the box is here.', confirmText: 'Receive' })) return;
        return receive([a]);
    };
    const onScan = async (e: React.FormEvent) => {
        e.preventDefault();
        const a = clean(scan.current!.value); scan.current!.value = '';
        if (a) await take(a);
        if (!phone) scan.current?.focus();
    };
    const all = async (m: Trip) => {
        const list = m.transfers.filter(t => t.status === 'pending').flatMap(t => t.bookings?.awb || []);
        if (await confirm({ title: `Receive all ${list.length} on ${m.manifest_no}?`, message: 'Only do this after counting the boxes. Scanning each one is safer.', confirmText: 'Receive all' })) receive(list);
    };

    const left = <section aria-label="On the way here" className="min-w-0 lg:min-h-0 flex flex-col">
        <h2 className="text-[18px] font-extrabold tracking-[-.02em] min-h-[44px] pt-2">On the way here</h2>
        <div id="ibManifests" tabIndex={phone ? undefined : 0} role="region" aria-label="Manifests on the way" className="lg:flex-1 lg:min-h-0 lg:overflow-auto custom-scrollbar border-t border-[#ECECF0]">
            {data.incoming.length ? data.incoming.map(m => {
                const wait = m.transfers.filter(t => t.status === 'pending'), done = m.transfers.filter(t => t.status !== 'pending');
                return <article key={m.id} data-trip={m.id} className="pb-6">
                    <header className="lg:sticky lg:top-0 z-[2] bg-white pt-4 pb-3 border-b-2 border-[#111827]"><div className="flex items-start justify-between gap-4"><div className="min-w-0"><h3 className="text-[20px] font-extrabold tracking-[-.02em] leading-tight">{`From ${nameIn(data, m.from_branch)}`}</h3>
                            <p className="text-[12px] text-[#5F6675] mt-0.5">{[m.manifest_no, `sent ${when(m.created_at)}`, m.vehicle, m.driver, m.seal_no && `seal ${m.seal_no}`].filter(Boolean).join(', ')}</p></div>
                            <p data-trip-count className="flex-none text-right text-[12px] text-[#5F6675]"><b className="block text-[20px] leading-tight font-extrabold tracking-[-.02em] text-[#111827] tabular-nums">{`${done.length} of ${m.transfers.length}`}</b>received</p></div>
                        <div className="flex items-center gap-6 text-[13px]">{wait.length > 0 && <button type="button" data-recv-all={m.id} disabled={busy} className={`min-h-[44px] text-[#B5432F] ${link}`} onClick={() => all(m)}>{`Receive all ${wait.length}`}</button>}
                            <button type="button" data-print-tr={m.id} className="min-h-[44px] font-bold text-[#5F6675] hover:text-[#111827]" onClick={() => onPrint(m.id)}>Print</button><button type="button" data-export-tr={m.id} className="min-h-[44px] font-bold text-[#5F6675] hover:text-[#111827]" onClick={() => onExport(m.id)}>Export</button></div></header>
                    <ul>{[...wait, ...done].map((t, i) => { const a = t.bookings?.awb || '', in_ = t.status !== 'pending', total = +(t.bookings?.pieces || 1), sent = sentBoxes(t); return <li key={a || i} data-coming={a} className="flex items-center gap-3 px-2 min-h-[54px] py-1.5 border-b border-[#ECECF0] text-[13px]">
                        <span className="flex-1 min-w-0 xl:grid xl:grid-cols-[118px_minmax(0,1fr)] xl:gap-3 xl:items-center"><b className={`block text-[16px] font-extrabold tabular-nums tracking-[-.01em] ${in_ ? 'text-[#5F6675]' : ''}`}>{a}</b><span className={`block truncate max-xl:text-[12px] ${in_ ? 'text-[#5F6675]' : ''}`}>{t.bookings?.consignee || 'No name'}</span></span>
                        <span className="flex-none text-right text-[#5F6675]">{sent.length < total ? `Box ${sent.join(', ')} of ${total}` : plural(total, 'box', 'boxes')}</span>
                        <span className="flex-none w-[92px] text-right">{in_ ? (t.missing_pieces ? <b className="text-[#B5432F]">{`Box ${t.missing_pieces.join(', ')} missing`}</b> : <span className="inline-flex items-center gap-1.5 text-[#5F6675]"><Icon name="check" cls="w-3.5 h-3.5" />Received</span>)
                            : <button type="button" data-recv={a} disabled={busy} className={`min-h-[44px] ${link}`} onClick={() => take(a, true)}>Receive<span className="sr-only">{` ${a}`}</span></button>}</span></li>; })}</ul></article>;
            }) : <p className="py-14 text-center text-[14px] text-[#5F6675]">{data.branch ? 'Nothing is on the way here.' : 'Loading…'}</p>}</div>
    </section>;
    const boxes = coming.reduce((n, t) => n + sentBoxes(t).length, 0);
    const right = <section aria-label="Receive" className="min-w-0 lg:min-h-0 flex flex-col max-lg:mb-5 max-lg:mt-3">
        <Strip><Icon name="warehouse" cls="w-4 h-4 flex-none" /><span id="ibBranch" className="truncate">{`At ${nameIn(data, data.branch)}`}</span></Strip>
        <div id="receivePanel" className={card}>
            <h2 className="text-[25px] lg:text-[28px] leading-tight font-extrabold tracking-[-.03em]">{coming.length || !data.branch ? 'Scan what arrives' : 'All received'}</h2>
            <div className="flex gap-9 max-xl:gap-6 mt-3 mb-4"><Total id="ibShips" n={coming.length} name={`${coming.length === 1 ? 'shipment' : 'shipments'} to come`} /><Total id="ibBoxes" n={boxes} name={boxes === 1 ? 'box' : 'boxes'} /></div>
            <form id="ibScan" className="flex items-center gap-2" onSubmit={onScan}><ScanInput ref={scan} mode="submit" continuous inputProps={{ id: 'ibInput', className: 'field scan !text-[#111827]', placeholder: 'Scan or enter AWB', autoComplete: 'off', enterKeyHint: 'go', 'aria-label': 'AWB that arrived' }} /><button className="flex-none min-h-[48px] px-5 max-xl:px-4 rounded-full bg-[#E86D58] text-[#111827] text-[14px] font-bold disabled:opacity-50" disabled={busy}>Receive</button></form>
            <input id="ibNote" value={note} onChange={e => setNote(e.target.value)} aria-label="Note for the next scan" placeholder="Note, such as box damaged" autoComplete="off" className="w-full h-11 mt-2 bg-transparent border-0 border-b border-white/30 focus:border-white outline-none text-[14px] max-lg:text-[16px] text-white placeholder:text-[#A99BBD]" />
            {(!phone || last.length > 0) && <div className="flex-1 min-h-[88px] flex flex-col mt-4">{!last.length ? <p className="text-[13px] text-[#D9CFE6]">What you scan is listed here.</p> : <>
                <p className="text-[12px] text-[#D9CFE6] pb-1.5 border-b border-white/15">Last scanned</p>
                <ul id="ibLast" aria-live="polite" className="flex-1 min-h-0 max-lg:max-h-[176px] overflow-auto custom-scrollbar">{last.map(x => <li key={x.k} data-got={x.ok} className="ui-fade grid grid-cols-[auto_minmax(0,1fr)] items-center gap-4 min-h-[44px] py-1.5 border-b border-white/15 text-[13px]">
                    <b className="font-extrabold tabular-nums">{x.awb}</b><span className={`flex items-center justify-end gap-1.5 text-right font-bold ${x.ok ? '' : 'text-[#FFB9AB]'}`}>{x.text}<Icon name={x.ok ? 'check' : 'alert'} cls="w-4 h-4 flex-none" /></span></li>)}</ul></>}</div>}
        </div></section>;
    return phone ? <div data-receive-board>{right}{left}</div> : <div data-receive-board className={board}>{left}{right}</div>;
}

// ---------- sent before ----------
export function SentManifests({ open, onClose, data, onPrint, onExport }: { open: boolean; onClose: () => void } & Omit<Common, 'reload'>) {
    return <Modal id="sentManifests" open={open} onClose={onClose} panelClassName="max-w-2xl" labelledBy="sentTitle">
        <div className="flex items-start justify-between gap-3"><div><h3 id="sentTitle" className="text-lg font-extrabold">Sent manifests</h3><p className="text-[12px] text-[#5F6675]">{`From ${nameIn(data, data.branch)}, the last 30 days.`}</p></div>
            <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}><Icon name="x" /></button></div>
        <ul id="obRecent" className="mt-3 border-t border-[#ECECF0] max-h-[60vh] overflow-y-auto custom-scrollbar">{data.outgoing.length ? data.outgoing.map(m => {
            const got = m.transfers.filter(t => t.status === 'received').length, short = m.transfers.some(t => t.missing_pieces);
            return <li key={m.id} data-sent={m.id} className="flex flex-wrap items-center justify-between gap-x-5 py-2.5 border-b border-[#ECECF0] text-[13px]">
                <div className="flex-1 min-w-[180px]"><b className="block text-[16px] font-extrabold tracking-[-.02em]">{`To ${nameIn(data, m.to_branch)}`}</b><span className="text-[12px] text-[#5F6675]">{`${m.manifest_no}, ${when(m.created_at)}`}</span></div>
                <p className={`font-bold ${short ? 'text-[#B5432F]' : got < m.transfers.length ? '' : 'text-[#5F6675]'}`}>{short ? 'Boxes missing' : got === m.transfers.length ? `All ${got} received` : got ? `${got} of ${m.transfers.length} received` : `${plural(m.transfers.length, 'shipment')} on the way`}</p>
                <div className="flex gap-4"><button type="button" data-print-tr={m.id} className={`min-h-[44px] ${link}`} onClick={() => onPrint(m.id)}>Print</button><button type="button" data-export-tr={m.id} className={`min-h-[44px] ${link}`} onClick={() => onExport(m.id)}>Export</button></div></li>;
        }) : <li className="py-12 text-center text-[14px] text-[#5F6675]">Nothing sent in the last 30 days.</li>}</ul></Modal>;
}
