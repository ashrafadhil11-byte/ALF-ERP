// "Record payment" for a shipment — money received after booking (usually once the booking is printed and approved):
// in full or part, cash / card / bank transfer. A shipment without an invoice (e.g. an Al-Farha Online order) asks for
// the charge first. What is still due can also be given as a discount, now or long after a part payment.
// Open it from anywhere with openPayment(awb), or openPayment(awb, 'discount'); <PaymentHost /> sits in AppFrame. Data: /api/bookings
import { useEffect, useState } from 'react';
import { Modal } from './Modal';
import { Icon } from './Icon';
import { api } from '../lib/api';
import { toast } from '../lib/toast';
import { BankPick } from './fields/BankPick';
import { RoundOff, isBigRoundOff, restBody, type Rest } from './fields/RoundOff';

export type Money = { status: 'paid' | 'partial' | 'unpaid' | 'none'; invoice: { id: number; invoice_no: string; currency: string; total: number; paid: number; balance: number; /** how much of `paid` was given as a discount */ discount?: number } | null };
/** money really received: without what was given as a discount */
export const received = (i: { paid: number; discount?: number }) => Math.max(0, Math.round((+i.paid - (+(i.discount || 0))) * 1000) / 1000);
type Mode = 'pay' | 'discount';
const METHODS: [string, string][] = [['cash', 'Cash'], ['card', 'Card'], ['bank_transfer', 'Bank transfer']];

export const openPayment = (awb: string, mode: Mode = 'pay') => window.dispatchEvent(new CustomEvent('alf:payment', { detail: { awb, mode } }));

/** a small "Paid / Part paid · balance / Unpaid" tag */
export function PayTag({ money }: { money?: Money | null }) {
    if (!money) return null;
    const i = money.invoice;
    const [cls, text] = money.status === 'paid' ? ['pill-green', 'Paid'] : money.status === 'partial' ? ['pill-amber', `Part paid · ${i!.currency} ${i!.balance.toFixed(3)} due`]
        : money.status === 'unpaid' ? ['pill-coral', `Unpaid · ${i!.currency} ${i!.balance.toFixed(3)}`] : ['pill-gray', 'No charge yet'];
    return <span className={`pill-tag ${cls}`} data-pay-status={money.status}>{text}</span>;
}

export function PaymentHost() {
    const [at, setAt] = useState<{ awb: string; mode: Mode } | null>(null);
    useEffect(() => {
        const on = (e: Event) => { const a = (e as CustomEvent<{ awb: string; mode: Mode }>).detail; if (a?.awb) setAt(a); };
        window.addEventListener('alf:payment', on);
        return () => window.removeEventListener('alf:payment', on);
    }, []);
    return at ? <PaymentDialog key={at.awb + at.mode} awb={at.awb} start={at.mode} onClose={() => setAt(null)} /> : null;
}

export function PaymentDialog({ awb, start = 'pay', onClose }: { awb: string; start?: Mode; onClose: () => void }) {
    const [mode, setMode] = useState<Mode>(start);
    const [off, setOff] = useState('');        // the discount
    const [reason, setReason] = useState('');
    const [money, setMoney] = useState<Money | null>(null);
    const [err, setErr] = useState('');
    const [charge, setCharge] = useState('');
    const [amount, setAmount] = useState('');
    const [method, setMethod] = useState('cash');
    const [reference, setReference] = useState('');
    const [bank, setBank] = useState('');
    const [fee, setFee] = useState('');   // card: the bank's charge %
    const [rest, setRest] = useState<Rest>('');
    const [branch, setBranch] = useState('');
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        api<{ money: Money | null }>(`/api/bookings?awb=${encodeURIComponent(awb)}`)
            .then((r: any) => { const m = r.money || { status: 'none', invoice: null }; setMoney(m); setBranch(r.booking?.branch_code || r.branch_code || ''); if (m.invoice) { setAmount(m.invoice.balance.toFixed(3)); setOff(m.invoice.balance.toFixed(3)); } })
            .catch(e => setErr((e as Error).message));
    }, [awb]);

    const inv = money?.invoice;
    const cur = inv?.currency || 'OMR';
    const discount = mode === 'discount' && !!inv, left = inv ? Math.round((inv.balance - (+off || 0)) * 1000) / 1000 : 0;
    async function save(e: React.FormEvent) {
        e.preventDefault();
        if (!inv && !(+charge > 0)) return toast(false, 'Enter the charge for this shipment.');
        if (discount && !(+off > 0 && left >= 0)) return toast(false, `Type a discount up to ${cur} ${inv!.balance.toFixed(3)}.`);
        if (discount && !reason.trim()) { toast(false, 'Say why the discount is given.'); document.getElementById('disWhy')?.focus(); return; }
        setBusy(true);
        try {
            if (discount) {
                const r = await api<{ money: Money }>('/api/bookings', { method: 'POST', body: { action: 'discount', awb, amount: off, reason } });
                toast(true, `Discount of ${cur} ${(+off).toFixed(3)} given. ${r.money.invoice && r.money.invoice.balance > 0.0005 ? `${cur} ${r.money.invoice.balance.toFixed(3)} still due.` : 'Nothing left to pay.'}`);
                return onClose();
            }
            const r = await api<{ money: Money; receipt: { receipt_no: string } | null }>('/api/bookings', { method: 'POST', body: { action: 'payment', awb, amount: amount || 0, method, reference, pay_account: method === 'cash' ? undefined : bank, card_fee_pct: method === 'card' && fee !== '' ? fee : undefined, charge: inv ? undefined : charge, ...(inv ? restBody(rest, reason, isBigRoundOff(cur, inv.total, inv.balance, +amount || 0)) : {}) } });
            toast(true, r.receipt ? `Received ${cur} ${(+amount).toFixed(3)} — receipt ${r.receipt.receipt_no}${r.money.status === 'paid' ? ' · paid in full' : ''}` : 'Invoice created — not paid yet.');
            onClose();
        } catch (e2) { toast(false, (e2 as Error).message); }
        finally { setBusy(false); }
    }

    return <Modal id="paymentDialog" open onClose={onClose} panelClassName="max-w-md" form={{ onSubmit: save, noValidate: true }}>
        <div className="flex justify-between items-start pb-3 border-b border-gray-100 gap-4">
            <div><h3 className="text-lg font-extrabold">Record payment</h3><p className="text-xs text-gray-400 mt-0.5 font-mono">{awb}</p></div>
            <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}><Icon name="x" /></button>
        </div>
        {err ? <p className="text-sm text-[#D55C48] py-6">{err}</p> : !money ? <div className="h-40 animate-pulse bg-[#F8F8FA] rounded-2xl mt-4" /> : <div className="space-y-4 pt-4">
            {inv ? <div className={`grid ${inv.discount ? 'grid-cols-4' : 'grid-cols-3'} gap-2 text-center`} id="payTotals">
                {([['Total', inv.total], ['Paid', received(inv)], ...(inv.discount ? [['Discount', inv.discount]] : []), ['Balance', inv.balance]] as [string, number][]).map(([k, v]) =>
                    <div key={k} className={`rounded-2xl p-3 ${k === 'Balance' && v > 0 ? 'bg-[#FFF5F3]' : 'bg-[#F8F8FA]'}`}><p className="text-[10px] font-extrabold uppercase tracking-wider text-gray-400">{k}</p><p className="font-extrabold tabular-nums">{v.toFixed(3)}</p></div>)}
                <p className="col-span-full text-[11px] text-gray-500">{`${inv.invoice_no} · ${cur}`}</p>
            </div> : <div><label className="ui-label" htmlFor="payCharge">{`Charge for this shipment (${cur})`} <span className="req">*</span></label>
                <input id="payCharge" className="field num" type="number" min="0" step="0.001" inputMode="decimal" value={charge} onChange={e => setCharge(e.target.value)} placeholder="No invoice yet — enter the total charge" autoFocus />
                <p className="text-[11px] text-gray-400 mt-1">An invoice is made for this amount (e.g. an order fetched from Al-Farha Online).</p></div>}
            {money.status === 'paid' ? <p className="text-sm font-bold text-emerald-600 text-center py-2">✓ {inv?.discount ? 'Nothing left to pay' : 'Paid in full'}</p> : <>
                {inv && <div className="seg w-full" role="group" aria-label="What to record">{([['pay', 'Money received'], ['discount', 'Give a discount']] as [Mode, string][]).map(([k, t]) =>
                    <button key={k} type="button" className="flex-1" data-mode={k} aria-pressed={mode === k} onClick={() => setMode(k)}>{t}</button>)}</div>}
                {discount ? <>
                    <div><label className="ui-label" htmlFor="disAmount">{`Discount (${cur})`}</label>
                        <div className="flex gap-2">
                            <input id="disAmount" className="field num flex-1" type="number" min="0" step="0.001" inputMode="decimal" value={off} onChange={e => setOff(e.target.value)} />
                            <button type="button" className="btn btn-light btn-sm" onClick={() => setOff(inv!.balance.toFixed(3))}>Whole balance</button>
                        </div>
                        <p className={`text-xs mt-1.5 ${left < 0 ? 'text-[#B42318] font-bold' : 'text-gray-500'}`} id="disLeft">{left < 0 ? 'That is more than the balance.' : left > 0 ? `${cur} ${left.toFixed(3)} stays due.` : 'Nothing will be left to pay.'}</p></div>
                    <div><label className="ui-label" htmlFor="disWhy">Why? <span className="req">*</span></label>
                        <input id="disWhy" className="field" value={reason} maxLength={200} onChange={e => setReason(e.target.value)} placeholder="e.g. regular customer, agreed with the manager" />
                        <p className="text-xs text-gray-500 mt-1.5">No money goes into the cash. It is kept under Discounts given, with your name.</p></div>
                </> : <>
                <div><label className="ui-label" htmlFor="payAmount">{`Amount received (${cur})`}</label>
                    <div className="flex gap-2">
                        <input id="payAmount" className="field num flex-1" type="number" min="0" step="0.001" inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} placeholder={inv ? 'Amount' : '0 = not paid yet'} />
                        <button type="button" className="btn btn-light btn-sm" onClick={() => setAmount((inv ? inv.balance : +charge || 0).toFixed(3))}>Paid in full</button>
                    </div>
                    {inv && <RoundOff currency={cur} total={inv.total} balance={inv.balance} amount={+amount || 0} value={rest} onChange={setRest} reason={reason} onReason={setReason} />}</div>
                <div><span className="ui-label">Paid by</span>
                    <div className="grid grid-cols-3 gap-2" role="radiogroup">{METHODS.map(([k, label]) =>
                        <button key={k} type="button" role="radio" aria-checked={method === k} data-method={k} onClick={() => setMethod(k)}
                            className={`rounded-xl border px-3 py-2.5 text-xs font-extrabold ${method === k ? 'bg-[#111827] text-white border-[#111827]' : 'bg-white border-gray-200 text-gray-600'}`}>{label}</button>)}</div></div>
                {+amount > 0 && <BankPick branch={branch} method={method} value={bank} onChange={setBank} fee={fee} onFee={setFee} amount={amount} />}
                {method !== 'cash' && <div><label className="ui-label" htmlFor="payRef">Reference</label><input id="payRef" className="field" value={reference} maxLength={80} onChange={e => setReference(e.target.value)} placeholder={method === 'card' ? 'Card slip / last 4 digits' : 'Transfer reference'} /></div>}
                </>}
            </>}
            <div className="flex justify-end gap-2 pt-2 border-t border-gray-100">
                <button type="button" className="btn btn-light" onClick={onClose}>Cancel</button>
                {money.status !== 'paid' && <button type="submit" id="paySave" className="btn btn-coral" disabled={busy}><Icon name="check" />{busy ? 'Saving…' : discount ? 'Give discount' : +amount > 0 ? 'Record payment' : 'Save — not paid yet'}</button>}
            </div>
        </div>}
    </Modal>;
}
