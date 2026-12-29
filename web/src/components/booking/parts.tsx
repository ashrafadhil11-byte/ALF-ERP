// Shared pieces of the Book a shipment page: the new booking (pages/Booking.tsx) and the Al-Farha Online order (OnlineOrder.tsx).
import { createContext, useContext, useState, type ReactNode, type TextareaHTMLAttributes } from 'react';
import { BankPick, payAccounts } from '../fields/BankPick';
import { Icon } from '../Icon';
import { Modal } from '../Modal';
import { PageLink } from '../PageLink';
import { openPayment, type Money } from '../PaymentDialog';
import { openPrintMenu } from '../PrintBooking';
import { useSignOnline } from '../SignOnline';
import { api } from '../../lib/api';
import { useLive } from '../../lib/live';
import { labelStyle, printInvoiceSet, printLabels, printReceipt, type Booking, type Branch, type Invoice } from '../../lib/printDocs';
import { session } from '../../lib/session';
import { toast } from '../../lib/toast';
import { whatsapp } from '../../lib/whatsapp';
import { customerPhone, welcomeMessage } from '../../lib/welcomeMessage';

export const SECTIONS = ['Service details', 'Shipper details', 'Consignee details', 'Box and package details', 'Charges and payments', 'Booking summary'];
/** what is missing: the field's id, and what to do */
export type Need = [id: string, message: string] | null;
/** the field the last try to go on stopped at */
export const Missing = createContext<Need>(null);

function Notes({ id, note }: { id: string; note?: string }) {
    const bad = useContext(Missing);
    return bad?.[0] === id ? <p className="er" role="alert">{bad[1]}</p> : note ? <p className="no">{note}</p> : null;
}
const missCls = (bad: Need, id: string) => bad?.[0] === id ? ' miss' : '';

export function F({ id, label, req = false, note, wide = '', children }: { id: string; label: string; req?: boolean; note?: string; wide?: string; children: ReactNode }) {
    return <div className={`f ${wide}${missCls(useContext(Missing), id)}`}><label className="ui-label" htmlFor={id}>{label}{req && <span className="req"> *</span>}</label>{children}<Notes id={id} note={note} /></div>;
}

/** one choice of a few, shown as plain words */
export function Pick({ id, label, req = false, note, wide = '', value, options, onChange }: { id: string; label: string; req?: boolean; note?: string; wide?: string; value: string; options: [value: string, text: string][]; onChange: (v: string) => void }) {
    return <div className={`f ${wide}${missCls(useContext(Missing), id)}`}><p className="ui-label">{label}{req && <span className="req"> *</span>}</p>
        <div id={id} className="sg" role="group" aria-label={label}>{options.map(([k, t]) => <button key={k} type="button" data-v={k} aria-pressed={value === k} onClick={() => onChange(k)}>{t}</button>)}</div><Notes id={id} note={note} /></div>;
}

/** a line that grows, so a long text is never cut */
export function Grow({ value, className = '', ...p }: TextareaHTMLAttributes<HTMLTextAreaElement> & { value: string }) {
    return <span className="gro" data-v={value + ' '}><textarea rows={1} {...p} value={value} className={className} /></span>;
}

/** Enter goes to the next field, never to Save */
export function enterNext(e: React.KeyboardEvent<HTMLElement>) {
    const t = e.target as HTMLElement;
    if (e.key !== 'Enter' || e.isDefaultPrevented() || !/^(INPUT|TEXTAREA)$/.test(t.tagName)) return;
    e.preventDefault();
    const all = [...e.currentTarget.querySelectorAll<HTMLElement>('input, textarea, select, [data-next]')].filter(x => x.offsetParent && !x.matches('[readonly], [disabled]'));
    all[all.indexOf(t) + 1]?.focus();
}

/** scroll to a field and put the cursor in it (a table or a group: its first empty box, or its first button) */
export function focusField(id: string) {
    const el = document.getElementById(id);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const t = el.matches('input, select, textarea, button') ? el : [...el.querySelectorAll<HTMLInputElement>('input[data-k="weight"]')].find(x => !x.value) || el.querySelector<HTMLElement>('input, button');
    t?.focus({ preventScroll: true });
}

// ---------- payment ----------
export type Pay = { status: string; method: string; paid: string; bank: string; fee: string };
export const NO_PAY: Pay = { status: 'unpaid', method: 'cash', paid: '', bank: '', fee: '' };
const now = (p: Pay) => p.status === 'full' || p.status === 'partial';
const HOW: Record<string, string> = { cash: 'cash', card: 'card', bank_transfer: 'bank transfer' };
const PAID: Record<string, string> = { full: 'Paid in full', partial: 'Part paid', unpaid: 'Not paid yet', credit: 'Credit account', pay_on_delivery: 'Pay on delivery' };
export const payText = (p: Pay) => PAID[p.status] + (now(p) ? `, ${HOW[p.method]}` : '');
export const paidNow = (p: Pay, total: number) => p.status === 'full' ? total : p.status === 'partial' ? Math.min(total, +p.paid || 0) : 0;
export const payNeed = (p: Pay, total: number): Need => p.status === 'partial' && !(+p.paid > 0 && +p.paid < total) ? ['paidAmount', 'Type the amount paid, less than the total'] : null;
/** card / transfer paid now: which company bank (once banks are set up) */
export async function bankNeed(p: Pay, branch: string): Promise<Need> {
    if (!now(p) || p.method === 'cash' || p.bank || !(await payAccounts(branch)).some(a => p.method !== 'card' || a.pos)) return null;
    return ['payBank', p.method === 'card' ? 'Choose which card machine was used' : 'Choose which bank the transfer came into'];
}
export const payMethod = (p: Pay) => now(p) ? p.method : p.status;
export const payBody = (p: Pay) => ({ pay_account: now(p) && p.method !== 'cash' ? p.bank || undefined : undefined, card_fee_pct: now(p) && p.method === 'card' && p.fee !== '' ? p.fee : undefined,
    pay_status: now(p) ? p.status : 'unpaid', paid_amount: p.status === 'partial' ? p.paid : undefined });

export function PayFields({ pay, setPay, branch, currency }: { pay: Pay; setPay: (f: (p: Pay) => Pay) => void; branch: string; currency: string }) {
    const set = (k: keyof Pay) => (x: string) => setPay(p => ({ ...p, [k]: x }));
    const bad = useContext(Missing);
    return <>
        <Pick id="payStatus" label="Did they pay?" req wide="w3" value={pay.status} options={Object.entries(PAID)} onChange={set('status')} />
        {now(pay) && <>
            <Pick id="payment" label="Paid by" value={pay.method} options={[['cash', 'Cash'], ['card', 'Card'], ['bank_transfer', 'Bank transfer']]} onChange={set('method')} />
            {pay.status === 'partial' && <F id="paidAmount" label={`Amount paid now (${currency})`} req><input id="paidAmount" className="field" type="number" min="0" step="0.001" inputMode="decimal" value={pay.paid} onChange={e => set('paid')(e.target.value)} /></F>}
            <div className={`f${missCls(bad, 'payBank')} empty:hidden`}><BankPick branch={branch} method={pay.method} value={pay.bank} onChange={set('bank')} fee={pay.fee} onFee={set('fee')} amount={pay.status === 'partial' ? pay.paid : undefined} />{bad?.[0] === 'payBank' && <p className="er" role="alert">{bad[1]}</p>}</div>
        </>}
    </>;
}

// ---------- after saving ----------
export type Saved = { booking: Booking; invoice: Invoice | null; branch: Branch; money: Money | null };

/** Saved: print and update. Stays open until New booking or a link: closing it would bring back the filled form, which could be booked again. */
export function SavedDialog({ saved, open }: { saved: Saved | null; open: boolean }) {
    const b = saved?.booking as any, awb: string = b?.awb || '';
    const sign = useSignOnline(awb);
    const [money, setMoney] = useState<Money | null>(null);
    // a payment recorded from here shows at once
    useLive(() => awb && api<{ money?: Money }>('/api/bookings?awb=' + encodeURIComponent(awb)).then(r => r.money && setMoney(r.money)).catch(() => { /* keep what is shown */ }));
    const m = money || saved?.money, inv = m?.invoice, due = inv ? +inv.balance : 0;
    const print = (f: () => Window | null) => { if (!f()) toast(false, 'Allow pop-ups to print.'); };
    const n = Number(b?.pieces) || 1;
    return <Modal id="doneModal" open={open} onClose={() => {}} panelClassName="bk-done">
        {saved && <>
            <h2>Saved, AWB <span id="doneRef">{awb}</span></h2>
            <p id="doneSub">{`${b.consignee}, ${[b.dest_city, b.dest_country].filter(Boolean).join(', ')}. `}{inv && (due > 0.0005 ? <b className="err">{`${inv.currency} ${due.toFixed(3)} still to pay`}</b> : `${inv.currency} ${(+inv.total).toFixed(3)} paid`)}</p>
            <div className="ac">
                <div><h3>Print</h3>
                    <button type="button" data-print="label" onClick={() => print(() => printLabels(saved.booking, saved.branch, labelStyle()))}>{`Label, ${n} ${n > 1 ? 'boxes' : 'box'}`}</button>
                    <button type="button" data-print="invoice" onClick={() => print(() => printInvoiceSet(saved.booking, saved.invoice || { lines: [] }, saved.branch, session.name()))}>Invoice</button>
                    <button type="button" data-print="receipt" onClick={() => print(() => printReceipt(saved.booking, saved.invoice, saved.branch))}>Receipt</button>
                    <button type="button" data-print="more" onClick={() => openPrintMenu(awb)}>More ways to print</button></div>
                <div><h3>Update</h3>
                    <button type="button" onClick={() => whatsapp(customerPhone(b.shipper_phone), welcomeMessage(b))}>Send on WhatsApp</button>
                    <button type="button" data-esign disabled={sign.busy} onClick={sign.signed ? sign.view : sign.send}>{sign.signed ? 'See the signature' : sign.label ? 'Send the signing link again' : 'Get the signature online'}{sign.label && <small>{sign.label.title}</small>}</button>
                    {!sign.signed && <button type="button" disabled={sign.busy} onClick={sign.copy}>Copy the signing link</button>}
                    {inv && due > 0.0005 && <button type="button" id="donePay" onClick={() => openPayment(awb)}>Record payment</button>}
                    <PageLink page="status-update.html" search={`?awb=${encodeURIComponent(awb)}`}>Update status</PageLink>
                    <PageLink id="doneView" page="shipments.html" search={`?awb=${encodeURIComponent(awb)}`}>Open the shipment</PageLink></div>
            </div>
            <button type="button" className="sv" data-new onClick={() => { location.href = location.pathname; }}>New booking</button>
            {sign.proof}
        </>}
    </Modal>;
}

export const Tick = () => <Icon name="check" cls="w-4 h-4" />;
