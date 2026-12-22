// POS — the counter's till for packing materials, made for a tablet: items on the left, the sale on the right, a 58 mm
// receipt after each sale. Walk-in customer (paid now) or Al-Farha order (already paid online, AWB optional).
// Prices are the branch's set prices. The screen itself (TillView) is also used by the counter tablets (pages/Till.tsx).
// Data: GET /api/accounts?view=counter_sale[&branch] · POST { action: invoice | carton_sale }
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AppFrame } from '../components/frame/AppFrame';
import { Icon } from '../components/Icon';
import { Modal } from '../components/Modal';
import { PosTablets } from '../components/PosTablets';
import { BankPick, type PayAccount } from '../components/fields/BankPick';
import { ScanInput } from '../components/fields/Scan';
import { api } from '../lib/api';
import { session } from '../lib/session';
import { toast } from '../lib/toast';
import { amount, canBluetooth, connectPrinter, printOnPage, printReceipt, reconnectPrinter, savedReceipts, saveReceipt, subtotal, usePrinter, type Receipt } from '../lib/thermal';

type Product = { id: number; name: string; unit: string; sell_price: number | string; track_stock: boolean; qty: number | null };
export type TillData = { branch: string; name: string; address?: string | null; phone?: string | null; currency: string; products: Product[]; branches?: { code: string; name: string }[]; accounts?: PayAccount[] };
/** where the screen gets its data and saves a sale: the signed-in ERP, or a counter tablet with its own key */
export type TillClient = { load: (branch: string) => Promise<TillData>; sell: (sale: { action: string } & Record<string, unknown>) => Promise<any> };
const PAY = [['cash', 'Cash'], ['card', 'Card'], ['bank', 'Bank']] as const;
const BRANCH = 'alf_pos_branch';
const seg = 'min-h-[44px] rounded-full text-xs font-extrabold text-gray-600 aria-pressed:bg-[#111827] aria-pressed:text-white';
const msg = (e: unknown) => (e as Error).message;

const erp: TillClient = {
    load: (branch) => api<TillData>(`/api/accounts?view=counter_sale${session.isAdmin() && branch ? `&branch=${encodeURIComponent(branch)}` : ''}`),
    sell: (sale) => api<any>('/api/accounts', { method: 'POST', body: sale })
};

export function Pos() {
    const [branch, setBranch] = useState('');
    const [open, setOpen] = useState(false);
    const manages = session.role() !== 'staff';
    return <TillView client={erp} by={session.name()} onBranch={setBranch}
        top={manages && branch && <button type="button" className="btn btn-light btn-sm !min-h-[44px]" onClick={() => setOpen(true)} data-tablets><Icon name="key" />Tablets</button>}
        frame={(page, popups) => <AppFrame after={<>{popups}{manages && <PosTablets branch={branch} open={open} onClose={() => setOpen(false)} />}</>}>{page}</AppFrame>} />;
}

/** `live`: newer data from outside (the tablet checks every minute), so a changed price shows without a reload */
export function TillView({ client, by, top, frame, onBranch, live }: { client: TillClient; by: string; top?: ReactNode; frame: (page: ReactNode, popups: ReactNode) => ReactNode; onBranch?: (code: string) => void; live?: TillData }) {
    const printer = usePrinter();
    const [d, setD] = useState<TillData | null>(null);
    const [err, setErr] = useState('');
    const [qty, setQty] = useState<Record<number, number>>({});
    const [who, setWho] = useState<'walkin' | 'alfarha'>('walkin');
    const [name, setName] = useState('');
    const [awb, setAwb] = useState('');
    const [pay, setPay] = useState<string>('cash');
    const [bank, setBank] = useState('');
    const [fee, setFee] = useState('');
    const [busy, setBusy] = useState(false);
    const saving = useRef(false);           // a double tap must not sell twice
    const [done, setDone] = useState<{ r: Receipt; print: 'printing' | 'ok' | 'no'; why?: string } | null>(null);
    const [list, setList] = useState(false);

    const load = async (branch = localStorage.getItem(BRANCH) || '') => {
        try { const r = await client.load(branch); setD(r); onBranch?.(r.branch); setErr(''); }
        catch (e) { setErr(msg(e)); }
    };
    useEffect(() => { load(); reconnectPrinter(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);
    useEffect(() => { if (live) setD(live); }, [live]);
    const pickBranch = (b: string) => { localStorage.setItem(BRANCH, b); clear(); load(b); };
    const clear = () => { setQty({}); setWho('walkin'); setName(''); setAwb(''); setPay('cash'); setBank(''); setFee(''); };

    const products = d?.products || [], cur = d?.currency || 'OMR';
    const cart = products.filter(p => qty[p.id] > 0).map(p => ({ p, qty: qty[p.id], rate: +p.sell_price }));
    const total = subtotal(cart);
    const add = (id: number, n: number) => setQty(q => ({ ...q, [id]: Math.max(0, (q[id] || 0) + n) }));

    const print = async (r: Receipt, copy: boolean) => {
        setDone({ r, print: 'printing' });
        try { await printReceipt(r, copy); setDone(x => x && x.r === r ? { r, print: 'ok' } : x); }
        catch (e) { setDone(x => x && x.r === r ? { r, print: 'no', why: msg(e) } : x); }
    };
    const page = (r: Receipt, copy = false) => { if (!printOnPage(r, copy)) toast(false, 'Allow pop-ups to print.'); };
    const connect = async () => { try { return await connectPrinter(); } catch (e) { toast(false, msg(e)); return false; } };

    const complete = async () => {
        if (!d || !cart.length || saving.current) return;
        if (who === 'walkin' && pay !== 'cash' && document.getElementById('posBank') && !bank) return toast(false, 'Choose the bank.');
        saving.current = true; setBusy(true);
        try {
            const lines = cart.map(l => ({ kind: 'material', product_id: l.p.id, qty: l.qty, rate: l.rate }));
            const post = (body: { action: string } & Record<string, unknown>) => client.sell({ branch: d.branch, lines, ...body });
            const out = who === 'alfarha' ? await post({ action: 'carton_sale', awb: awb.trim() })
                : await post({ action: 'invoice', customer_name: name.trim() || 'Walk-in', pay_method: pay, pay_account: bank, card_fee_pct: fee });
            const r: Receipt = {
                no: out.sale_no || out.invoice_no, at: new Date().toISOString(), branch: { code: d.branch, name: d.name, address: d.address, phone: d.phone },
                who: who === 'alfarha' ? 'Al-Farha order' : name.trim() || 'Walk-in customer', awb: out.awb, currency: cur, total: +out.total,
                lines: cart.map(l => ({ name: l.p.name, qty: l.qty, rate: l.rate })),
                paid: who === 'alfarha' ? 'Paid online' : `Paid: ${PAY.find(p => p[0] === pay)![1]}`, receipt_no: out.payment?.receipt_no, by
            };
            saveReceipt(r); clear(); load(d.branch);
            if (printer.status === 'ready') print(r, false); else setDone({ r, print: 'no' });
        } catch (e) { toast(false, msg(e)); }
        saving.current = false; setBusy(false);
    };

    const saved = d && (list || done) ? savedReceipts(d.branch) : [];
    const popups = <>
        <Modal id="posDone" open={!!done} onClose={() => setDone(null)} panelClassName="max-w-sm">
            {done && <div className="text-center">
                <span className="w-14 h-14 rounded-full bg-emerald-50 text-emerald-600 inline-flex items-center justify-center"><Icon name="checkCircle" cls="w-7 h-7" /></span>
                <h3 className="text-lg font-extrabold mt-3">Sale saved</h3>
                <p className="text-2xl font-extrabold tabular-nums mt-1">{cur} {amount(cur, done.r.total)}</p>
                <p className="text-xs text-gray-500 mt-1 font-mono">{done.r.no}{done.r.awb ? ` · ${done.r.awb}` : ''}</p>
                <p className="text-xs font-bold mt-3" role="status" data-print={done.print}>{done.print === 'printing' ? 'Printing the receipt…' : done.print === 'ok' ? 'Receipt sent to the printer.' : done.why ? `Not printed: ${done.why}` : 'Receipt not printed yet.'}</p>
                <div className="flex flex-col gap-2 mt-5">
                    {printer.name || printer.status === 'ready'
                        ? <button type="button" className="btn btn-light !min-h-[48px]" disabled={done.print === 'printing'} onClick={() => print(done.r, done.print === 'ok')}><Icon name="clipboard" />{done.print === 'ok' ? 'Print again' : 'Print receipt'}</button>
                        : canBluetooth() && <button type="button" className="btn btn-light !min-h-[48px]" disabled={printer.status === 'connecting'} onClick={async () => { const r = done.r; if (await connect()) print(r, false); }}>{printer.status === 'connecting' ? 'Connecting…' : 'Connect printer and print'}</button>}
                    <button type="button" className="btn btn-light !min-h-[48px]" onClick={() => page(done.r, done.print === 'ok')}>Print another way</button>
                    <button type="button" className="btn btn-dark !min-h-[48px]" autoFocus onClick={() => setDone(null)}>New sale</button>
                </div>
            </div>}
        </Modal>
        <Modal id="posReceipts" open={list} onClose={() => setList(false)} panelClassName="max-w-md">
            <div className="flex items-start justify-between gap-3 mb-4"><div><h3 className="text-lg font-extrabold">Today's receipts</h3><p className="text-xs text-gray-500 mt-0.5">Sales made on this device.</p></div>
                <button type="button" className="icon-btn" aria-label="Close" onClick={() => setList(false)}><Icon name="x" /></button></div>
            <div className="divide-y divide-gray-100 overflow-y-auto custom-scrollbar">
                {saved.length ? saved.map(r => <div key={r.no} className="flex items-center justify-between gap-3 py-2.5">
                    <div className="min-w-0"><p className="text-xs font-extrabold font-mono truncate">{r.no}</p><p className="text-[11px] text-gray-500">{new Date(r.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })} · {r.who} · {r.currency} {amount(r.currency, r.total)}</p></div>
                    <button type="button" className="btn btn-light btn-sm !min-h-[44px]" onClick={() => { if (printer.status === 'ready') { setList(false); print(r, true); } else page(r, true); }}>Print again</button>
                </div>) : <p className="text-sm text-gray-500 py-6 text-center">No sales on this device today.</p>}
            </div>
        </Modal>
    </>;

    const bankOn = who === 'walkin' && pay !== 'cash';
    return frame(
        <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar pb-24 lg:pb-2">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                {d?.branches ? <select className="field !w-auto" aria-label="Branch" value={d.branch} onChange={e => pickBranch(e.target.value)}><option value="" disabled>Choose the branch…</option>{d.branches.map(b => <option key={b.code} value={b.code}>{b.name}</option>)}</select>
                    : <p className="text-sm font-extrabold">{d?.name}</p>}
                <div className="flex flex-wrap items-center gap-2">
                    {top}
                    <button type="button" className="btn btn-light btn-sm !min-h-[44px]" onClick={() => setList(true)}><Icon name="receipt" />Receipts</button>
                    {canBluetooth() && <button type="button" className="btn btn-light btn-sm !min-h-[44px]" disabled={printer.status === 'connecting'} onClick={connect} data-printer={printer.status}>
                        <span className={`w-2 h-2 rounded-full ${printer.status === 'ready' ? 'bg-emerald-500' : printer.status === 'connecting' ? 'bg-amber-400' : 'bg-gray-300'}`} />
                        {printer.status === 'ready' ? printer.name : printer.status === 'connecting' ? 'Connecting…' : 'Connect printer'}</button>}
                </div>
            </div>
            {err && <p className="rounded-2xl bg-[#FFF5F3] text-[#B4432F] text-sm font-bold p-4">{err} <button type="button" className="underline" onClick={() => load()}>Try again</button></p>}
            {d && !err && <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_340px] gap-4 items-start">
                <div className="grid grid-cols-2 xl:grid-cols-3 gap-3" data-items>
                    {products.map(p => { const n = qty[p.id] || 0; return (
                        <button key={p.id} type="button" onClick={() => add(p.id, 1)} data-item={p.id} className={`relative text-left rounded-[1.25rem] border p-4 min-h-[118px] active:scale-[.98] transition-transform ${n ? 'bg-[#FFF5F3] border-[#E86D58]/50' : 'bg-[#F8F8FA] border-transparent'}`}>
                            <span className={`w-10 h-10 rounded-xl flex items-center justify-center mb-2 ${n ? 'bg-[#E86D58] text-white' : 'bg-white text-[#E86D58]'}`}><Icon name="box" cls="w-5 h-5" /></span>
                            {n > 0 && <span className="absolute top-3 right-3 min-w-[30px] h-[30px] px-2 rounded-full bg-[#111827] text-white text-sm font-extrabold flex items-center justify-center tabular-nums">{n}</span>}
                            <span className="block text-[13px] font-extrabold leading-snug break-words">{p.name}</span>
                            <span className="block text-xs text-gray-600 mt-1 tabular-nums">{cur} {amount(cur, +p.sell_price)}</span>
                            {p.track_stock && <span className={`block text-[11px] mt-0.5 ${+(p.qty ?? 0) > 0 ? 'text-gray-500' : 'text-[#B4432F] font-bold'}`}>{+(p.qty ?? 0) > 0 ? `${+p.qty!} left` : 'None in stock'}</span>}
                        </button>); })}
                    {!products.length && <p className="col-span-full text-sm text-gray-500 p-6 text-center">{d.branch ? 'No packing materials have a sell price at this branch yet.' : 'Choose the branch to start.'}</p>}
                </div>
                {!!products.length && <section className="rounded-[1.5rem] border border-gray-100 shadow-sm p-4 md:sticky md:top-0 bg-white" aria-label="This sale">
                    <div className="grid grid-cols-2 gap-1 bg-[#F8F8FA] p-1 rounded-full" role="group" aria-label="Who is buying">
                        {([['walkin', 'Walk-in customer'], ['alfarha', 'Al-Farha order']] as const).map(([k, l]) => <button key={k} type="button" className={seg} aria-pressed={who === k} data-who={k} onClick={() => setWho(k)}>{l}</button>)}
                    </div>
                    <div className="my-3 divide-y divide-gray-100" data-cart>
                        {cart.length ? cart.map(({ p, qty: n, rate }) => <div key={p.id} className="py-2">
                            <p className="text-xs font-extrabold leading-snug">{p.name}</p>
                            <div className="flex items-center justify-between gap-2 mt-1">
                                <div className="flex items-center gap-1">
                                    <button type="button" className="w-11 h-11 rounded-full bg-[#F4F4F6] text-lg font-extrabold leading-none" aria-label={`One less ${p.name}`} onClick={() => add(p.id, -1)}>−</button>
                                    <span className="w-9 text-center text-sm font-extrabold tabular-nums">{n}</span>
                                    <button type="button" className="w-11 h-11 rounded-full bg-[#F4F4F6] text-lg font-extrabold leading-none" aria-label={`One more ${p.name}`} onClick={() => add(p.id, 1)}>+</button>
                                </div>
                                <span className="text-sm font-extrabold tabular-nums">{amount(cur, Math.round(n * rate * 1000) / 1000)}</span>
                            </div>
                        </div>) : <p className="text-sm text-gray-500 py-6 text-center">Tap an item to add it.</p>}
                    </div>
                    {who === 'walkin' ? <div className="space-y-3">
                        <input className="field" aria-label="Customer name (optional)" placeholder="Customer name (optional)" value={name} onChange={e => setName(e.target.value)} />
                        <div className="grid grid-cols-3 gap-1 bg-[#F8F8FA] p-1 rounded-full" role="group" aria-label="Payment">
                            {PAY.map(([k, l]) => <button key={k} type="button" className={seg} aria-pressed={pay === k} data-pay={k} onClick={() => { setPay(k); setBank(''); }}>{l}</button>)}
                        </div>
                        {bankOn && <BankPick branch={d.branch} method={pay} value={bank} onChange={setBank} id="posBank" accounts={d.accounts} fee={fee} onFee={setFee} amount={total} />}
                    </div> : <div>
                        <ScanInput mode="fill" inputProps={{ id: 'posAwb', className: 'field', placeholder: 'AWB (optional)', 'aria-label': 'AWB (optional)', autoComplete: 'off', value: awb, onChange: (e: React.ChangeEvent<HTMLInputElement>) => setAwb(e.target.value) }} />
                        <p className="text-[11px] text-gray-500 mt-2">Already paid online, so no cash is added. Without an AWB it comes out of the branch's Al-Farha total.</p>
                    </div>}
                    <div className="flex items-baseline justify-between mt-4 mb-3"><span className="text-xs font-bold text-gray-500">Total</span><span className="text-2xl font-extrabold tabular-nums" data-total>{cur} {amount(cur, total)}</span></div>
                    <button type="button" className="btn btn-dark w-full !min-h-[52px]" disabled={!cart.length || busy} onClick={complete} data-complete>{busy ? 'Saving…' : printer.status === 'ready' ? 'Complete and print' : 'Complete sale'}</button>
                </section>}
            </div>}
        </div>, popups);
}
