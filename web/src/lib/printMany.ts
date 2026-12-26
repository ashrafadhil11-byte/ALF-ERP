// Prints several saved shipments in one window: box labels, invoices or receipts. Data: GET /api/bookings?awbs=…&for=print
import { api } from './api';
import type { Esign } from './esign';
import { esignForPrint, INVOICE_PAGE_CSS, INVOICE_SET_CUSTOMER, LABEL_PAGE_CSS, MINI_LABEL_PAGE_CSS, openPrint, RECEIPT_PAGE_CSS, setLabelStyle, type InvoiceCopy, type LabelStyle } from './printDocs';
import { invoiceHtml, labelHtml, receiptHtml } from './printDocs/docs';
import { fromSaved, type SavedPrint } from './printDocs/saved';

export type PrintDoc = 'labels' | 'invoices' | 'receipts';
export type InvoiceSet = 'set' | InvoiceCopy;
const PART = 25;   // shipments per request

export async function printBody(awbs: string[], doc: PrintDoc, style: LabelStyle | InvoiceSet): Promise<string> {
    const items: (SavedPrint & { esign?: Esign | null })[] = [];
    for (let i = 0; i < awbs.length; i += PART)
        items.push(...(await api<{ items: typeof items }>('/api/bookings?' + new URLSearchParams({ awbs: awbs.slice(i, i + PART).join(','), for: 'print', ...(doc === 'invoices' ? { sign: '1' } : {}) }))).items);
    // never print some and stay silent about the rest
    const missing = awbs.filter(a => !items.some(x => x.booking.awb === a));
    if (missing.length) throw new Error(`not found or not yours to open: ${missing.slice(0, 10).join(', ')}${missing.length > 10 ? ` and ${missing.length - 10} more` : ''}. Leave them out and print again.`);
    return items.map(x => {
        const { booking, invoice, branch, bookedBy } = fromSaved(x);
        if (doc === 'labels') return labelHtml(booking, branch, style as LabelStyle);
        if (doc === 'receipts') return receiptHtml(booking, invoice, branch);
        const b = { ...booking, esign: esignForPrint(x.esign) }, inv = invoice || { lines: [] };
        return (style === 'set' ? [INVOICE_SET_CUSTOMER, 'office' as const] : [style as InvoiceCopy]).map(copy => invoiceHtml(b, inv, branch, copy, bookedBy)).join('');
    }).join('');
}

/** opens the print window at once (during the click), then fills it; null when pop-ups are blocked */
export function printMany(awbs: string[], doc: PrintDoc, style: LabelStyle | InvoiceSet) {
    const mini = style === 'mini', title = `${doc[0].toUpperCase()}${doc.slice(1)} ${awbs.length === 1 ? awbs[0] : `for ${awbs.length} shipments`}`;
    if (doc === 'labels') setLabelStyle(style as LabelStyle);
    const [page, css] = doc === 'invoices' ? ['A4', INVOICE_PAGE_CSS] : doc === 'receipts' ? ['80mm 297mm', RECEIPT_PAGE_CSS] : mini ? ['50mm 25mm', MINI_LABEL_PAGE_CSS] : ['100mm 150mm', LABEL_PAGE_CSS];
    return openPrint(title, page, css, printBody(awbs, doc, style));
}
