// Add expense → "For shipments": transport / handling / customs / agent / fuel costs shared to AWB(s) (by chargeable
// weight) or to a MAWB / load (by the load's own CBM / weight split). Works in any expense form: it watches the
// category and amount fields by id and keeps its value in a hidden input (JSON) the form sends as `links`.
import { useEffect, useState } from 'react';
import { Icon } from './Icon';

export const LINK_ACCOUNTS = ['5000', '5010', '5020', '5300', '5600'];
type Row = { awb: string; weight: number | null };
const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** shares as the server will save them: by weight (equally when none has one), the last takes the rounding */
export function splitByWeight(rows: Row[], amount: number) {
    const tot = rows.reduce((t, r) => t + (r.weight || 0), 0);
    let left = r3(amount);
    return [...rows].sort((a, b) => a.awb.localeCompare(b.awb)).map((r, i, all) => {
        const part = i === all.length - 1 ? left : tot > 0 ? r3(amount * (r.weight || 0) / tot) : r3(amount / all.length);
        left = r3(left - part);
        return { ...r, share: part };
    });
}

export function linksValue(id: string) {
    try { const v = JSON.parse((document.getElementById(id) as HTMLInputElement | null)?.value || 'null'); return v && (v.awbs?.length || v.mawb) ? v : undefined; }
    catch { return undefined; }
}

export function ExpenseShipments({ id, categoryId, amountId, lookup, fmt }: {
    id: string; categoryId: string; amountId: string;
    lookup: (awbs: string[]) => Promise<{ awb: string; weight: number }[]>; fmt: (n: number) => string;
}) {
    const [cat, setCat] = useState(''), [amount, setAmount] = useState(0);
    const [mode, setMode] = useState<'awb' | 'mawb'>('awb');
    const [rows, setRows] = useState<Row[]>([]), [typed, setTyped] = useState(''), [mawb, setMawb] = useState(''), [err, setErr] = useState('');
    // follow the form's category and amount (controlled or not)
    useEffect(() => {
        const read = () => {
            setCat((document.getElementById(categoryId) as HTMLSelectElement | null)?.value || '');
            setAmount(+((document.getElementById(amountId) as HTMLInputElement | null)?.value || 0) || 0);
        };
        read();
        const on = (e: Event) => { const t = e.target as HTMLElement | null; if (t && (t.id === categoryId || t.id === amountId)) read(); };
        document.addEventListener('input', on, true); document.addEventListener('change', on, true);
        const t = setInterval(read, 800);   // a value set by code fires no event
        return () => { document.removeEventListener('input', on, true); document.removeEventListener('change', on, true); clearInterval(t); };
    }, [categoryId, amountId]);

    const show = LINK_ACCOUNTS.includes(cat);
    const value = !show ? null : mode === 'mawb' ? (mawb.trim() ? { mawb: mawb.trim().toUpperCase() } : null) : rows.length ? { awbs: rows.map(r => r.awb) } : null;

    async function add() {
        const list = typed.split(/[\s,;]+/).map(s => s.trim().toUpperCase()).filter(Boolean).filter(a => !rows.some(r => r.awb === a));
        setTyped(''); setErr('');
        if (!list.length) return;
        try {
            const found = await lookup(list);
            const missing = list.filter(a => !found.some(f => f.awb === a));
            if (missing.length) setErr(`Not found: ${missing.join(', ')}`);
            setRows(rs => [...rs, ...found.filter(f => !rs.some(r => r.awb === f.awb)).map(f => ({ awb: f.awb, weight: f.weight }))]);
        } catch (e) { setErr((e as Error).message); }
    }

    const shares = splitByWeight(rows, amount);
    return <>
        <input type="hidden" id={id} value={JSON.stringify(value)} readOnly />
        {show && <div className="sm:col-span-2 rounded-2xl border border-gray-100 bg-[#FCFCFD] p-3 space-y-2" data-expense-shipments>
            <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] font-extrabold text-gray-500">For shipments <span className="font-normal text-gray-400">(optional — shares this cost into their profit)</span></p>
                <div className="flex gap-1 bg-[#F3F4F6] p-1 rounded-full">{([['awb', 'AWB(s)'], ['mawb', 'MAWB / load']] as const).map(([k, l]) =>
                    <button key={k} type="button" className="opt px-3 py-1 rounded-full text-[11px] font-extrabold" aria-pressed={mode === k} onClick={() => { setMode(k); setErr(''); }}>{l}</button>)}</div>
            </div>
            {mode === 'awb' ? <>
                <div className="field !h-auto min-h-[2.75rem] flex flex-wrap items-center gap-1.5 !py-1.5">
                    {rows.map(r => <span key={r.awb} className="inline-flex items-center gap-1 rounded-full bg-[#FFF1EE] text-[#D55C48] text-[11px] font-extrabold pl-2.5 pr-1 py-0.5 font-mono">{r.awb}
                        <button type="button" aria-label={`Remove ${r.awb}`} className="w-5 h-5 rounded-full hover:bg-white/70 flex items-center justify-center" onClick={() => setRows(rs => rs.filter(x => x.awb !== r.awb))}><Icon name="x" cls="w-3 h-3" /></button></span>)}
                    <input aria-label="Add AWB" className="flex-1 min-w-[8rem] bg-transparent outline-none text-sm" placeholder={rows.length ? 'Add another…' : 'Type or scan AWBs, Enter to add'} value={typed}
                        onChange={e => setTyped(e.target.value)} onBlur={() => typed.trim() && add()}
                        onKeyDown={e => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add(); } else if (e.key === 'Backspace' && !typed && rows.length) setRows(rs => rs.slice(0, -1)); }} />
                </div>
                {rows.length > 0 && <table className="w-full text-xs"><thead><tr className="text-[10px] text-gray-400 uppercase text-left"><th className="py-1 font-extrabold">AWB</th><th className="py-1 font-extrabold text-right">Chargeable kg</th><th className="py-1 font-extrabold text-right">Share</th></tr></thead>
                    <tbody>{shares.map(s => <tr key={s.awb} className="border-t border-gray-100"><td className="py-1.5 font-mono font-extrabold">{s.awb}</td><td className="py-1.5 text-right">{s.weight || '—'}</td><td className="py-1.5 text-right money font-extrabold">{amount ? fmt(s.share) : '—'}</td></tr>)}</tbody></table>}
                {rows.length > 0 && rows.every(r => !r.weight) && <p className="text-[11px] text-gray-500">No weights yet: shared equally.</p>}
            </> : <>
                <input aria-label="MAWB / load number" className="field font-mono uppercase" placeholder="e.g. 176-12345675 or ALF35GR35EGL" value={mawb} onChange={e => setMawb(e.target.value)} />
                <p className="text-[11px] text-gray-500">Added to the load's costs and shared by its CBM / weight split, like its other bills (see the load's "Cost per shipment").</p>
            </>}
            {err && <p className="text-[11px] font-bold text-[#D55C48]">{err}</p>}
        </div>}
    </>;
}
