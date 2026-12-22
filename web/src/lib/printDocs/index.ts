// Opens a print window for the Booking cum Invoice, the box labels and the receipt.
// No library: the HTML comes from docs.ts, the barcode and QR are drawn in code (no CDN).
import { esc, invoiceHtml, labelHtml, receiptHtml, type Booking, type Branch, type Invoice, type InvoiceCopy, type LabelStyle } from './docs';
import { INVOICE_CSS, LABEL_CSS, RECEIPT_CSS } from './styles';
import { api } from '../api';
import type { Esign } from '../esign';

export type { Booking, Branch, Invoice, InvoiceCopy, LabelStyle } from './docs';

const FONTS = 'https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&family=Cairo:wght@500;600;700;800&family=JetBrains+Mono:wght@500;700;800&display=swap';

// runs inside the print window: wait for fonts and the logo, fit long names, then print
const FIT_AND_PRINT = `
function fitName(el, max, one, two, min) {
  var lh = function () { return parseFloat(getComputedStyle(el).lineHeight); };
  for (var pt = max; pt >= one; pt -= .25) { el.style.fontSize = pt + 'pt'; if (el.scrollHeight <= lh() * 1.2) return; }
  for (pt = two; pt >= min; pt -= .25) { el.style.fontSize = pt + 'pt'; if (el.scrollHeight <= lh() * 2.2) return; }
}
function fitAll() {
  document.querySelectorAll('.inv .fl .nm').forEach(function (el) { fitName(el, 10.5, 9, 9, 7); });
  document.querySelectorAll('.inv .fl .addr').forEach(function (el) { fitName(el, 8.1, 8.1, 8.1, 6.6); });
  document.querySelectorAll('.lab .pt .who').forEach(function (el) { fitName(el, 13, 9, 10.5, 7.5); });
  document.querySelectorAll('.fitw').forEach(function (el) { var pt = parseFloat(el.style.fontSize) || parseFloat(getComputedStyle(el).fontSize) * .75;
    while (el.scrollWidth > el.clientWidth + 1 && pt > 6) el.style.fontSize = (pt -= .25) + 'pt'; });
}
var imgs = Array.prototype.slice.call(document.images).map(function (i) { return i.complete ? 0 : new Promise(function (r) { i.onload = i.onerror = r; }); });
var wait = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
Promise.race([Promise.all([document.fonts.ready].concat(imgs)), wait(4000)]).then(function () {
  fitAll();
  // a receipt roll has no fixed length: size the page to the receipt ("80mm auto" is not a valid page size)
  var rc = document.querySelector('.rc');
  if (rc) { var st = document.createElement('style'); st.textContent = '@page{size:80mm ' + (Math.ceil(rc.getBoundingClientRect().height / 3.7795) + 2) + 'mm;margin:0}'; document.head.appendChild(st); }
  document.body.dataset.ready = '1';
  if (!window.NOPRINT) setTimeout(function () { window.focus(); window.print(); }, 150);
});`;

const BASE = `*{box-sizing:border-box}html,body{margin:0;padding:0;background:#fff}body{font-family:"Plus Jakarta Sans","Segoe UI",sans-serif;color:#111827;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.page{position:relative;overflow:hidden;break-after:page;page-break-after:always}.page:last-child{break-after:auto;page-break-after:auto}
.bc{display:block}`;

/** the whole print document as one HTML string */
export const printDocument = (title: string, page: string, css: string, body: string, noPrint = false) =>
    `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="stylesheet" href="${FONTS}">
<style>@page{size:${page};margin:0}${BASE}${css}</style></head><body>${body}<script>window.NOPRINT=${noPrint ? 'true' : 'false'};${FIT_AND_PRINT}<\/script></body></html>`;

/** writes the document into a new window, which prints itself once fonts are in; null when pop-ups are blocked.
 *  The window opens at once (pop-up blockers allow it only during the click); a body still loading is written when it arrives. */
export function openPrint(title: string, page: string, css: string, body: string | Promise<string>, opts: { noPrint?: boolean } = {}): Window | null {
    const w = window.open('', '_blank', 'width=900,height=1000');
    if (!w) return null;
    const write = (html: string) => { w.document.open(); w.document.write(printDocument(title, page, css, html, opts.noPrint)); w.document.close(); };
    if (typeof body === 'string') write(body);
    else {
        w.document.write('<p style="font:14px sans-serif;padding:24px">Preparing…</p>');
        body.then(write, (e: Error) => { w.document.body.textContent = `Could not prepare the print: ${e.message}`; });
    }
    return w;
}

/** the A4 sizes the page wrapper needs for each document */
const A4 = '.page{width:210mm;height:297mm}';

export const INVOICE_COPIES: Record<InvoiceCopy, string> = {
    pdf: 'Customer copy · colour (PDF)',
    sheet: 'Customer copy · pre-printed sheet',
    office: 'Office copy · plain A4'
};

export const INVOICE_PAGE_CSS = INVOICE_CSS + A4;
export const LABEL_PAGE_CSS = LABEL_CSS + '.page{width:100mm;height:150mm}.lab{box-shadow:none}';
export const RECEIPT_PAGE_CSS = RECEIPT_CSS + '.page{width:80mm;overflow:visible}.rc{box-shadow:none}';

/** the shipper's online signature, as the invoice prints it; only a signature that still matches the booking */
export function esignForPrint(e: Esign | null | undefined): Booking['esign'] {
    if (!e || e.state !== 'signed') return null;
    return { line: e.print_line, image: e.signature, at: e.signed_at, phone: e.signed_phone };
}

/** prints one copy; the booking's online signature is looked up first */
export function printInvoice(b: Booking, inv: Invoice, br: Branch, copy: InvoiceCopy, bookedBy = '') {
    const name = copy === 'office' ? 'office copy' : 'customer copy';
    const body = api<{ esign: Esign }>('/api/bookings?esign=' + encodeURIComponent(b.awb))
        .then(o => esignForPrint(o.esign), () => b.esign ?? null)   // no answer: print with the signature lines to sign by hand
        .then(esign => invoiceHtml({ ...b, esign }, inv, br, copy, bookedBy));
    return openPrint(`Booking ${b.awb} ${name}`, 'A4', INVOICE_PAGE_CSS, body);
}

const LABEL_KEY = 'alf_label_style';
/** Tag or Stub: the last choice on this computer */
export const labelStyle = (): LabelStyle => (localStorage.getItem(LABEL_KEY) === 'stub' ? 'stub' : 'tag');
export const setLabelStyle = (s: LabelStyle) => localStorage.setItem(LABEL_KEY, s);

/** one 100 x 150 mm label per box ("Box 02 of 3") */
export function printLabels(b: Booking, br: Branch, style: LabelStyle = labelStyle()) {
    setLabelStyle(style);
    return openPrint(`Labels ${b.awb}`, '100mm 150mm', LABEL_PAGE_CSS, labelHtml(b, br, style));
}

export function printReceipt(b: Booking, inv: Invoice | null, br: Branch) {
    return openPrint(`Receipt ${b.awb}`, '80mm 297mm', RECEIPT_PAGE_CSS, receiptHtml(b, inv, br));
}
