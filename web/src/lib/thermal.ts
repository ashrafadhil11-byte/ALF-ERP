// Small receipts (58 mm roll) on a Bluetooth thermal printer.
//   drawReceipt()   the receipt as a black-on-white picture, 384 dots wide (what a 58 mm printer prints), so any
//                   language and font works on any printer
//   printer         Bluetooth Low Energy printers from Chrome (Android tablet, computer): connect once, then print
//   printOnPage()   every other printer: the same picture through the normal print window
import { useSyncExternalStore } from 'react';
import { openPrint } from './printDocs';

export type Receipt = {
    no: string; at: string; branch: { code: string; name: string; address?: string | null; phone?: string | null };
    who: string; awb?: string; lines: { name: string; qty: number; rate: number }[];
    currency: string; total: number; paid: string; receipt_no?: string; by?: string;
};

export const DOTS = 384;
const THREE = ['OMR', 'BHD', 'KWD', 'JOD', 'TND', 'LYD', 'IQD'];
export const amount = (cur: string, v: number) => v.toFixed(THREE.includes(cur) ? 3 : 2);
export const subtotal = (lines: { qty: number; rate: number }[]) => Math.round(lines.reduce((t, l) => t + Math.round(l.qty * l.rate * 1000) / 1000, 0) * 1000) / 1000;

export function drawReceipt(r: Receipt, copy = false): HTMLCanvasElement {
    const c = document.createElement('canvas');
    const g = c.getContext('2d', { willReadFrequently: true })!;
    const font = (px: number, bold = false) => { g.font = `${bold ? 800 : 600} ${px}px "Plus Jakarta Sans","Segoe UI",Roboto,sans-serif`; };
    const wrap = (text: string, width: number) => {
        const out: string[] = []; let line = '';
        for (const w of text.split(/\s+/)) { const t = line ? `${line} ${w}` : w; if (line && g.measureText(t).width > width) { out.push(line); line = w; } else line = t; }
        return line ? [...out, line] : out;
    };
    // drawn twice: first to learn the height, then for real
    const draw = () => {
        let y = 8;
        const center = (t: string, px: number, bold = false) => { font(px, bold); g.textAlign = 'center'; for (const l of wrap(t, DOTS - 8)) { y += px * 1.25; g.fillText(l, DOTS / 2, y); } };
        const row = (a: string, b: string, px = 22, bold = false) => { font(px, bold); y += px * 1.35; g.textAlign = 'left'; g.fillText(a, 0, y); g.textAlign = 'right'; g.fillText(b, DOTS, y); };
        const left = (t: string, px = 22, bold = false) => { font(px, bold); g.textAlign = 'left'; for (const l of wrap(t, DOTS)) { y += px * 1.3; g.fillText(l, 0, y); } };
        const rule = () => { y += 14; for (let x = 0; x < DOTS; x += 12) g.fillRect(x, y, 7, 2); y += 4; };
        center('AL-FARHA CARGO', 32, true);
        center(r.branch.name.replace(/^Al-Farha Cargo\s*/i, '') || r.branch.name, 22, true);
        if (r.branch.address) center(r.branch.address, 18);
        if (r.branch.phone) center(`Tel. ${r.branch.phone}`, 20);
        rule();
        left(r.no, 24, true);
        left(new Date(r.at).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }), 20);
        left(r.who, 20);
        if (r.awb) left(`AWB ${r.awb}`, 22, true);
        if (copy) left('COPY', 22, true);
        rule();
        for (const l of r.lines) { left(l.name, 22, true); row(`${l.qty} x ${amount(r.currency, l.rate)}`, amount(r.currency, Math.round(l.qty * l.rate * 1000) / 1000)); }
        rule();
        const tax = Math.round((r.total - subtotal(r.lines)) * 1000) / 1000;
        if (tax > 0) row('Tax', amount(r.currency, tax));
        row(`TOTAL ${r.currency}`, amount(r.currency, r.total), 30, true);
        row(r.paid, r.receipt_no || '', 20);
        if (r.by) left(`Served by ${r.by}`, 18);
        rule();
        center('Thank you', 22, true);
        return Math.ceil(y + 14);
    };
    c.width = DOTS; c.height = 10;
    const h = draw();
    c.height = h;
    g.fillStyle = '#fff'; g.fillRect(0, 0, DOTS, h); g.fillStyle = '#000';
    draw();
    return c;
}

/** ESC/POS: reset, the picture in strips (GS v 0, one bit per dot), then feed past the tear bar. */
export function escpos(rgba: Uint8ClampedArray, width: number, height: number, strip = 64): Uint8Array {
    const perRow = Math.ceil(width / 8), out: number[] = [0x1b, 0x40];
    for (let top = 0; top < height; top += strip) {
        const rows = Math.min(strip, height - top);
        out.push(0x1d, 0x76, 0x30, 0, perRow & 255, perRow >> 8, rows & 255, rows >> 8);
        for (let y = top; y < top + rows; y++) for (let b = 0; b < perRow; b++) {
            let v = 0;
            for (let i = 0; i < 8; i++) { const x = b * 8 + i, p = (y * width + x) * 4; if (x < width && rgba[p + 3] > 127 && rgba[p] + rgba[p + 1] + rgba[p + 2] < 480) v |= 128 >> i; }
            out.push(v);
        }
    }
    out.push(0x1b, 0x64, 4);
    return Uint8Array.from(out);
}

// ---------- Bluetooth ----------
// the services small receipt printers use for data (Chrome only lets a page use services it names)
const SERVICES = ['000018f0-0000-1000-8000-00805f9b34fb', '0000ff00-0000-1000-8000-00805f9b34fb', '0000ffe0-0000-1000-8000-00805f9b34fb', '0000fee7-0000-1000-8000-00805f9b34fb',
    '0000ae30-0000-1000-8000-00805f9b34fb', '49535343-fe7d-4ae5-8fa9-9fafd205e455', 'e7810a71-73ae-499d-8c15-faa9aef0c3f2'];
const bt = () => (typeof navigator !== 'undefined' ? (navigator as any).bluetooth : undefined);
export const canBluetooth = () => !!bt();
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
const REMEMBER = 'alf_receipt_printer';

export type PrinterState = { status: 'off' | 'connecting' | 'ready'; name: string };
let state: PrinterState = { status: 'off', name: '' };
let device: any = null, port: any = null;
const subs = new Set<() => void>();
const set = (s: PrinterState) => { state = s; subs.forEach(f => f()); };
export const usePrinter = () => useSyncExternalStore(f => { subs.add(f); return () => { subs.delete(f); }; }, () => state);

async function open(d: any) {
    if (device !== d) { device = d; d.addEventListener('gattserverdisconnected', () => { if (device === d) { port = null; set({ status: 'off', name: d.name || '' }); } }); }
    set({ status: 'connecting', name: d.name || 'Printer' });
    try {
        const server = await d.gatt.connect();
        const chars = (await Promise.all((await server.getPrimaryServices()).map((s: any) => s.getCharacteristics().catch(() => [])))).flat();
        port = chars.find((c: any) => c.properties.write) || chars.find((c: any) => c.properties.writeWithoutResponse);
        if (!port) { d.gatt.disconnect(); throw new Error('That device does not take receipts over Bluetooth Low Energy. Use "Print another way".'); }
        try { localStorage.setItem(REMEMBER, d.id); } catch { /* private window */ }
        set({ status: 'ready', name: d.name || 'Printer' });
    } catch (e) { port = null; set({ status: 'off', name: d.name || '' }); throw e; }
}
/** asks which printer (Chrome's own list); must run from a tap */
export async function connectPrinter() {
    if (!bt()) throw new Error('Open this page in Chrome to use a Bluetooth printer.');
    let d: any;
    try { d = await bt().requestDevice({ acceptAllDevices: true, optionalServices: SERVICES }); }
    catch (e) { if ((e as Error).name === 'NotFoundError') return false; throw e; }     // closed without choosing
    await open(d);
    return true;
}
/** on opening the POS: the printer used last time, where Chrome lets a page find it again */
export async function reconnectPrinter() {
    if (state.status !== 'off' || !bt()?.getDevices) return;
    try { const id = localStorage.getItem(REMEMBER), d = id && (await bt().getDevices()).find((x: any) => x.id === id); if (d) await open(d); } catch { /* staff tap Connect */ }
}

async function send(bytes: Uint8Array) {
    const reply = port.properties.write, put = (b: Uint8Array) => reply ? port.writeValueWithResponse(b) : port.writeValueWithoutResponse(b);
    // the first two bytes only reset the printer: a safe way to learn whether larger pieces are accepted
    await put(bytes.subarray(0, 2));
    let size = 180;
    for (let i = 2; i < bytes.length;) {
        try { await put(bytes.subarray(i, i + size)); }
        catch (e) { if (i > 2 || size === 20) throw e; size = 20; continue; }
        i += size;
        if (!reply) await wait(size === 20 ? 6 : 25);
    }
}
let queue: Promise<unknown> = Promise.resolve();
/** prints on the connected printer, one receipt at a time; throws when it could not */
export function printReceipt(r: Receipt, copy = false): Promise<void> {
    const job = queue.then(async () => {
        if (!device) throw new Error('No printer connected.');
        if (!port || !device.gatt.connected) await open(device);
        await document.fonts?.ready;
        const c = drawReceipt(r, copy), px = c.getContext('2d')!.getImageData(0, 0, c.width, c.height);
        await send(escpos(px.data, c.width, c.height));
    });
    queue = job.catch(() => undefined);
    return job;
}
/** the same receipt through the print window (from a tap: Chrome blocks new windows otherwise) */
export function printOnPage(r: Receipt, copy = false) {
    const c = drawReceipt(r, copy), mm = Math.ceil(c.height / 8) + 6;
    return openPrint(`Receipt ${r.no}`, `58mm ${mm}mm`, 'img{display:block;width:48mm;margin:3mm 5mm}', `<img src="${c.toDataURL('image/png')}" alt="Receipt ${r.no.replace(/[^\w-]/g, '')}">`);
}

// ---------- today's receipts on this device, to print again ----------
const KEY = 'alf_pos_receipts';
const sameDay = (a: string) => new Date(a).toDateString() === new Date().toDateString();
export const savedReceipts = (branch: string): Receipt[] => { try { return (JSON.parse(localStorage.getItem(KEY) || '[]') as Receipt[]).filter(r => sameDay(r.at) && r.branch.code === branch); } catch { return []; } };
export function saveReceipt(r: Receipt) {
    try { const all = (JSON.parse(localStorage.getItem(KEY) || '[]') as Receipt[]).filter(x => sameDay(x.at)); localStorage.setItem(KEY, JSON.stringify([r, ...all].slice(0, 60))); } catch { /* storage full or off: only Reprint is lost */ }
}
