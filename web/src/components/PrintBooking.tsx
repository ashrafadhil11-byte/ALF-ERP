// Print a booking: box labels, receipt and the Booking cum Invoice copies.
//   <PrintButtons /> — the buttons, in the "Booking created" window and in the window below.
//   openPrintMenu(awb) — print any saved booking again; <PrintHost /> sits in AppFrame. Data: GET /api/bookings?print=AWB
import { useEffect, useState, type ReactNode } from 'react';
import { Icon } from './Icon';
import { Modal, useDismiss } from './Modal';
import { api } from '../lib/api';
import { INVOICE_COPIES, labelStyle, printInvoice, printInvoiceSet, printLabels, printReceipt, type Booking, type Branch, type Invoice, type InvoiceCopy, type LabelStyle } from '../lib/printDocs';
import { fromSaved, type SavedPrint } from '../lib/printDocs/saved';
import { toast } from '../lib/toast';

/** `children`: more buttons in the first grid (WhatsApp, View…) */
export function PrintButtons({ booking, invoice, branch, bookedBy = '', children }: { booking: Booking | null; invoice: Invoice | null; branch: Branch; bookedBy?: string; children?: ReactNode }) {
    const [style, setStyle] = useState<LabelStyle>(labelStyle);
    const print = (open: () => Window | null) => { if (!open()) toast(false, 'Allow pop-ups to print.'); };
    const n = Number(booking?.pieces) || 0;
    return <>
        <div className="grid grid-cols-2 gap-2">
            <button type="button" className="btn btn-dark" onClick={() => booking && print(() => printLabels(booking, branch, style))}><Icon name="hash" />{`Print label${n > 1 ? `s (${n})` : ''}`}</button>
            <button type="button" className="btn btn-light" onClick={() => booking && print(() => printReceipt(booking, invoice, branch))}><Icon name="clipboard" />Receipt</button>
            {children}
        </div>
        <div data-label-style className="flex items-center justify-center gap-1.5 mt-3 text-[11px] font-bold text-gray-500">
            <span>Label</span>
            {(['tag', 'stub', 'mini'] as LabelStyle[]).map(s => <button key={s} type="button" aria-pressed={style === s} onClick={() => setStyle(s)}
                className={`px-2.5 py-1 rounded-full border ${style === s ? 'bg-gray-900 text-white border-gray-900' : 'bg-white border-gray-200'}`}>{s === 'tag' ? 'Tag' : s === 'stub' ? 'Stub' : 'Small 50×25'}</button>)}
        </div>
        <div data-print-invoice className="mt-4 pt-4 border-t border-gray-100 text-left">
            <p className="sd-label mb-2">Booking cum invoice</p>
            <button type="button" data-print-set className="btn btn-dark w-full mb-2" onClick={() => booking && print(() => printInvoiceSet(booking, invoice || { lines: [] }, branch, bookedBy))}>
                <Icon name="clipboard" />Print invoice<span className="font-semibold opacity-70">· customer + office copy</span></button>
            <div className="grid grid-cols-3 gap-2">{(Object.keys(INVOICE_COPIES) as InvoiceCopy[]).map(k =>
                <button key={k} type="button" className="btn btn-light !text-[11px] !px-2" onClick={() => booking && print(() => printInvoice(booking, invoice || { lines: [] }, branch, k, bookedBy))}>
                    {k === 'pdf' ? 'Customer · PDF' : k === 'sheet' ? 'Customer · sheet' : 'Office copy'}</button>)}</div>
        </div>
    </>;
}

export const openPrintMenu = (awb: string) => window.dispatchEvent(new CustomEvent('alf:print', { detail: awb }));

function CloseX() {
    const dismiss = useDismiss();
    return <button type="button" onClick={dismiss} aria-label="Close" className="btn btn-light btn-sm"><Icon name="x" cls="w-4 h-4" /></button>;
}

export function PrintHost() {
    const [awb, setAwb] = useState('');
    const [open, setOpen] = useState(false);
    const [d, setD] = useState<ReturnType<typeof fromSaved> | null>(null);
    const [err, setErr] = useState('');
    useEffect(() => {
        const on = (e: Event) => { const a = (e as CustomEvent<string>).detail; if (a) { setAwb(a); setOpen(true); } };
        window.addEventListener('alf:print', on);
        return () => window.removeEventListener('alf:print', on);
    }, []);
    useEffect(() => {
        if (!open || !awb) return;
        let gone = false;
        setD(null); setErr('');
        api<SavedPrint>('/api/bookings?print=' + encodeURIComponent(awb)).then(r => { if (!gone) setD(fromSaved(r)); }, e => { if (!gone) setErr((e as Error).message); });
        return () => { gone = true; };
    }, [open, awb]);
    return (
        <Modal id="printModal" open={open} onClose={() => setOpen(false)} panelClassName="max-w-md">
            <div className="flex items-start justify-between gap-3 mb-5">
                <div className="min-w-0"><p className="text-sm font-bold text-gray-500">Print booking</p><p className="text-2xl font-extrabold tracking-tight font-mono">{awb}</p>
                    {d?.invoice?.invoice_no && <p className="text-xs text-gray-400 mt-0.5">{d.invoice.invoice_no}</p>}</div>
                <CloseX />
            </div>
            {err ? <p className="text-xs text-coral-600">{err}</p>
                : !d ? <p className="text-xs font-bold text-gray-400 py-8 text-center">Loading…</p>
                : <>
                    <PrintButtons booking={d.booking} invoice={d.invoice} branch={d.branch} bookedBy={d.bookedBy} />
                    {!d.invoice && <p className="text-[11px] text-gray-500 mt-3">This booking has no invoice yet, so no charges are printed.</p>}
                </>}
        </Modal>
    );
}
