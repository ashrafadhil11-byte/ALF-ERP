// "Select from stock" on Update status: the cargo that is at the branch now (GET /api/transfers, box level), ticked into the list.
import { useEffect, useState } from 'react';
import { Icon } from '../Icon';
import { Modal } from '../Modal';
import { DOT } from '../shipments/ShipmentTable';
import { api } from '../../lib/api';
import { categoryOf, type Status } from '../../lib/shipmentCategories';
import { plural } from '../../lib/shipmentRows';

export type StockRow = { awb: string; consignee?: string; dest_city?: string; dest_country?: string; current_status?: string; boxes: number[]; boxes_total: number };
type Stock = { branch: string; held: StockRow[]; branches: { branch_code: string; branch_name: string }[]; can_switch: boolean };
type Props = { open: boolean; onClose: () => void; statuses: (Status & { label: string })[]; inList: (awb: string) => boolean; /** how many more fit in one update */ room: number; onAdd: (rows: StockRow[]) => void };

export function StockPicker({ open, onClose, statuses, inList, room, onAdd }: Props) {
    const [stock, setStock] = useState<Stock | null>(null);
    const [branch, setBranch] = useState('');
    const [error, setError] = useState('');
    const [find, setFind] = useState('');
    const [status, setStatus] = useState('');
    const [ticked, setTicked] = useState<Set<string>>(new Set());

    // fresh every time it opens: stock changes all day
    useEffect(() => {
        if (!open) return;
        let old = false;
        setStock(null); setError(''); setFind(''); setStatus(''); setTicked(new Set());
        api<Stock>('/api/transfers' + (branch ? `?branch=${encodeURIComponent(branch)}` : ''))
            .then(d => { if (!old) setStock(d); }, e => { if (!old) setError((e as Error).message); });
        return () => { old = true; };
    }, [open, branch]);

    const free = (stock?.held || []).filter(r => !inList(r.awb));
    const words = find.toLowerCase().split(/\s+/).filter(Boolean);
    const shown = (stock?.held || []).filter(r => (!status || r.current_status === status)
        && words.every(w => [r.awb, r.consignee, r.dest_city, r.dest_country].join(' ').toLowerCase().includes(w)));
    const pickable = shown.filter(r => !inList(r.awb));
    const most = pickable.slice(0, Math.max(room, 0));   // one update takes 200
    const all = most.length > 0 && most.every(r => ticked.has(r.awb));
    const names = [...new Set((stock?.held || []).map(r => r.current_status || ''))].filter(Boolean);
    const known = stock?.branches.some(b => b.branch_code === stock.branch);
    const box = 'w-[18px] h-[18px] flex-none accent-[#E86D58]';
    const toggle = (awbs: string[], on: boolean) => setTicked(t => { const x = new Set(t); awbs.forEach(a => on ? x.add(a) : x.delete(a)); return x; });

    return <Modal id="stockModal" open={open} onClose={onClose} panelClassName="max-w-2xl" labelledBy="stockTitle">
        <div data-nodirty className="flex flex-col">
            <div className="flex items-start justify-between gap-3">
                <div className="min-w-0"><h3 id="stockTitle" className="text-lg font-extrabold">Select from stock</h3>
                    <p className="text-[12px] text-[#5F6675]">{stock ? `${plural(stock.held.length, 'shipment')} here now` : 'Cargo that is here now'}</p></div>
                <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}><Icon name="x" /></button>
            </div>
            {stock?.can_switch || branch ? <select aria-label="Branch" className="field mt-3" value={known ? stock!.branch : branch} onChange={e => setBranch(e.target.value)}>
                {!known && !branch && <option value="">Choose the branch…</option>}
                {(stock?.branches || []).map(b => <option key={b.branch_code} value={b.branch_code}>{`${b.branch_name} (${b.branch_code})`}</option>)}</select> : null}
            <div className="flex flex-col sm:flex-row gap-2 mt-2">
                <input id="stockFind" className="field flex-1 min-w-0" autoComplete="off" placeholder="AWB, receiver or city" aria-label="Find in stock" value={find} onChange={e => setFind(e.target.value)} />
                <select id="stockStatus" className="field sm:!w-56" aria-label="Status" value={status} onChange={e => setStatus(e.target.value)}>
                    <option value="">Any status</option>{names.map(n => <option key={n}>{n}</option>)}</select>
            </div>
            {most.length > 0 && <label className="flex items-center gap-3 px-2 min-h-[44px] mt-1 text-[13px] font-bold cursor-pointer border-b border-[#ECECF0]">
                <input type="checkbox" id="stockAll" className={box} checked={all} onChange={e => toggle((e.target.checked ? most : pickable).map(r => r.awb), e.target.checked)} />{most.length < pickable.length ? `Select the first ${most.length} of ${pickable.length}` : `Select all ${most.length}`}</label>}
            <ul id="stockRows" className="h-[42vh] overflow-y-auto custom-scrollbar" aria-busy={!stock && !error}>
                {shown.map(r => {
                    const listed = inList(r.awb), n = r.boxes.length;
                    return <li key={r.awb} className="border-b border-[#ECECF0]"><label data-stock={r.awb} className={`flex items-center gap-3 px-2 py-2.5 min-h-[56px] ${listed ? 'opacity-60' : 'cursor-pointer hover:bg-[#F8F8FA] has-[:checked]:bg-[#FEF5F2]'}`}>
                        <input type="checkbox" className={box} disabled={listed} checked={listed || ticked.has(r.awb)} onChange={e => toggle([r.awb], e.target.checked)} />
                        <span className="min-w-0 flex-1"><b className="block text-[16px] font-extrabold tabular-nums tracking-[-.01em]">{r.awb}</b>
                            <span className="block truncate text-[12px] text-[#5F6675]">{[r.consignee, r.dest_city || r.dest_country].filter(Boolean).join(', ')}</span></span>
                        <span className="text-right flex-none max-w-[48%] text-[12px]"><span className="inline-flex items-baseline gap-1.5 font-bold"><i className="w-2 h-2 rounded-full flex-none" style={{ background: DOT[categoryOf(statuses.find(s => s.label === r.current_status))] || '#6B7280' }} />{r.current_status || 'New'}</span>
                            <span className={`block ${n < r.boxes_total ? 'font-bold text-[#B5432F]' : 'text-[#5F6675]'}`}>{listed ? 'In the list' : n < r.boxes_total ? `${n} of ${r.boxes_total} boxes here` : plural(n, 'box', 'boxes')}</span></span>
                    </label></li>;
                })}
                {!shown.length && <li className="py-12 text-center text-[13px] text-[#5F6675]">{error || (!stock ? 'Loading…' : !stock.held.length ? (known ? 'Nothing is in stock here.' : 'Choose the branch to see its stock.') : 'Nothing matches.')}</li>}
            </ul>
            {ticked.size > room && <p role="status" className="text-[12px] font-bold text-[#B42318] mt-2">{`One update takes 200 shipments. Untick ${ticked.size - room}.`}</p>}
            <button type="button" id="stockAdd" className="btn btn-dark self-end mt-3" disabled={!ticked.size || ticked.size > room} onClick={() => onAdd(free.filter(r => ticked.has(r.awb)))}>{ticked.size ? `Add ${ticked.size}` : 'Add'}</button>
        </div>
    </Modal>;
}
