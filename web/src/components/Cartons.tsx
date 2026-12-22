// Cartons sold with an Al-Farha Online order (their total has no carton details).
//   <CartonRows /> — pick cartons: the review form (Shipments) and the window below.
//   openCartons(awb) — split them out of a saved order's total; <CartonsHost /> sits in AppFrame. Data: /api/bookings (cartons)
import { useEffect, useState } from 'react';
import { Icon } from './Icon';
import { Modal, useDismiss } from './Modal';
import { api } from '../lib/api';
import { toast } from '../lib/toast';

export type Material = { product_id: number; name: string; price: number | string; qty: number | string | null };
export type CartonRow = { product_id: string; qty: string; rate: string };
const r3 = (n: number) => Math.round(n * 1000) / 1000;
export const cartonsTotal = (rows: CartonRow[]) => r3(rows.reduce((s, r) => s + (r.product_id ? r3((+r.qty || 0) * (+r.rate || 0)) : 0), 0));
/** rows with a carton chosen, as the API takes them */
export const cartonsBody = (rows: CartonRow[]) => rows.filter(r => r.product_id).map(r => ({ product_id: +r.product_id, qty: +r.qty, rate: +r.rate }));

export function CartonRows({ materials, rows, onChange }: { materials: Material[]; rows: CartonRow[]; onChange: (rows: CartonRow[]) => void }) {
    const set = (i: number, x: Partial<CartonRow>) => onChange(rows.map((r, n) => n === i ? { ...r, ...x } : r));
    return <div className="space-y-2" data-cartons>
        {rows.length > 0 && <div className="hidden sm:grid grid-cols-[minmax(0,1fr)_4rem_5.5rem_2.25rem] gap-2 text-[11px] font-bold text-gray-500" aria-hidden="true"><span>Carton</span><span className="text-center">Qty</span><span>Price each</span><span /></div>}
        {rows.map((r, i) => {
            const m = materials.find(x => String(x.product_id) === r.product_id);
            const left = m && m.qty != null ? +m.qty : null;
            return <div key={i}>
                <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_2.25rem] sm:grid-cols-[minmax(0,1fr)_4rem_5.5rem_2.25rem] gap-2 items-end sm:items-center">
                    <select className="field col-span-3 sm:col-span-1" aria-label={`Carton ${i + 1}`} value={r.product_id} onChange={e => {
                        const p = materials.find(x => String(x.product_id) === e.target.value);
                        set(i, { product_id: e.target.value, rate: p ? String(+p.price) : '' });
                    }}>
                        <option value="">Choose a carton</option>
                        {materials.map(x => <option key={x.product_id} value={x.product_id}>{x.name}</option>)}
                        {r.product_id && !m && <option value={r.product_id}>No longer sold here</option>}
                    </select>
                    <div><span className="sm:hidden text-[11px] font-bold text-gray-500" aria-hidden="true">Qty</span><input className="field text-center" type="number" min="1" step="1" inputMode="numeric" aria-label={`Carton ${i + 1} quantity`} value={r.qty} onChange={e => set(i, { qty: e.target.value })} /></div>
                    <div><span className="sm:hidden text-[11px] font-bold text-gray-500" aria-hidden="true">Price each</span><input className="field" type="number" min="0" step="0.001" inputMode="decimal" aria-label={`Carton ${i + 1} price each`} value={r.rate} onChange={e => set(i, { rate: e.target.value })} /></div>
                    <button type="button" className="icon-btn" aria-label={`Remove carton ${i + 1}`} onClick={() => onChange(rows.filter((_, n) => n !== i))}><Icon name="x" /></button>
                </div>
                {left != null && +r.qty > left && <p className="text-[11px] font-bold text-amber-700 mt-1">{`${left > 0 ? `Only ${left}` : 'None'} in stock here. It can still be saved; the stock needs a count.`}</p>}
            </div>;
        })}
        <button type="button" data-add-carton className="btn btn-light btn-sm" disabled={!materials.length} onClick={() => onChange([...rows, { product_id: '', qty: '1', rate: '' }])}><Icon name="plus" />Add carton</button>
    </div>;
}

/** Freight / cartons / total, as they will stand on the invoice */
export function CartonSplit({ total, rows, extra = false, currency = '' }: { total: number; rows: CartonRow[]; extra?: boolean; currency?: string }) {
    const sum = cartonsTotal(rows);
    if (!sum) return null;
    const line = (k: string, v: number, b = false) => <div className={`flex justify-between ${b ? 'font-extrabold border-t border-gray-200 pt-1' : ''}`}><span>{k}</span><span className="tabular-nums">{`${currency} ${v.toFixed(3)}`.trim()}</span></div>;
    if (!extra && sum >= total) return <p className="text-xs font-bold text-coral-600">{`The cartons (${sum.toFixed(3)}) must be less than the invoice total (${total.toFixed(3)}).`}</p>;
    return <div data-carton-split className="bg-[#F8F8FA] rounded-2xl px-4 py-3 text-xs space-y-1">
        {line('Freight', r3(extra ? total : total - sum))}{line('Cartons', sum)}{line('Invoice total', r3(extra ? total + sum : total), true)}
    </div>;
}

export const openCartons = (awb: string) => window.dispatchEvent(new CustomEvent('alf:cartons', { detail: awb }));

type Saved = { invoice: { invoice_no: string; currency: string; lines: { kind: string; amount: number; qty: number; rate: number; product_id?: number }[] } | null; materials: Material[] };

function Buttons({ busy, disabled }: { busy: boolean; disabled: boolean }) {
    const dismiss = useDismiss();
    return <div className="flex justify-end gap-2 mt-5">
        <button type="button" className="btn btn-light" onClick={dismiss}>Cancel</button>
        <button type="submit" className="btn btn-coral" disabled={busy || disabled}>{busy ? 'Saving…' : 'Save'}</button>
    </div>;
}

export function CartonsHost() {
    const [awb, setAwb] = useState('');
    const [open, setOpen] = useState(false);
    const [d, setD] = useState<Saved | null>(null);
    const [rows, setRows] = useState<CartonRow[]>([]);
    const [err, setErr] = useState('');
    const [busy, setBusy] = useState(false);
    useEffect(() => {
        const on = (e: Event) => { const a = (e as CustomEvent<string>).detail; if (a) { setAwb(a); setOpen(true); } };
        window.addEventListener('alf:cartons', on);
        return () => window.removeEventListener('alf:cartons', on);
    }, []);
    useEffect(() => {
        if (!open || !awb) return;
        let gone = false;
        setD(null); setErr(''); setRows([]);
        api<Saved>('/api/bookings?cartons=' + encodeURIComponent(awb)).then(r => {
            if (gone) return;
            const had = (r.invoice?.lines || []).filter(l => l.kind === 'material').map(l => ({ product_id: String(l.product_id), qty: String(+l.qty), rate: String(+l.rate) }));
            setD(r); setRows(had.length ? had : [{ product_id: '', qty: '1', rate: '' }]);
        }, e => { if (!gone) setErr((e as Error).message); });
        return () => { gone = true; };
    }, [open, awb]);
    const lines = d?.invoice?.lines || [];
    const src = lines.find(l => l.kind === 'freight' && +l.qty === 1) || lines.find(l => l.kind === 'charge' && +l.qty === 1);
    const total = r3((+(src?.amount || 0)) + lines.filter(l => l.kind === 'material').reduce((s, l) => s + +l.amount, 0));
    async function save(e: React.FormEvent) {
        e.preventDefault();
        setBusy(true);
        try {
            const r = await api<{ cartons: number }>('/api/bookings', { method: 'POST', body: { action: 'cartons', awb, cartons: cartonsBody(rows) } });
            toast(true, +r.cartons > 0 ? `Cartons saved on ${awb}: ${d?.invoice?.currency} ${(+r.cartons).toFixed(3)}. The total is the same.` : `No cartons on ${awb} now.`);
            setOpen(false);
        } catch (x) { toast(false, (x as Error).message); }
        setBusy(false);
    }
    return (
        <Modal id="cartonsModal" open={open} onClose={() => setOpen(false)} panelClassName="max-w-lg" form={{ onSubmit: save, noValidate: true }}>
            <p className="text-lg font-extrabold">{`Cartons sold with ${awb}`}</p>
            <p className="text-xs text-gray-500 mt-1 mb-4">Their price is already in the Al-Farha Online total. The invoice total and payments stay the same; stock goes down.</p>
            {err ? <p className="text-xs text-coral-600">{err}</p>
                : !d ? <p className="text-xs font-bold text-gray-400 py-6 text-center">Loading…</p>
                : !d.invoice ? <p className="text-xs text-gray-500">This order has no invoice yet. Record its payment first.</p>
                : <div className="space-y-3"><CartonRows materials={d.materials} rows={rows} onChange={setRows} />
                    <CartonSplit total={total} rows={rows} currency={d.invoice.currency} /></div>}
            <Buttons busy={busy} disabled={!d?.invoice} />
        </Modal>
    );
}
