// All shipments on computers: what a listed shipment carries (its loads and payment) and how those read.
import { KIND_NAME, MODE_NAME, modeOf } from './loadModes';

export type Load = { id: number; kind: string; mode?: string | null; mawb: string; carrier?: string | null; flight_no?: string | null; vessel?: string | null; departure_date?: string | null;
    dest_country?: string | null; origin_branch?: string | null; closed?: boolean; pieces?: number[] | null; shipments?: number; can_open?: boolean };
export type Pay = { currency: string; total: number; balance: number };
export type Row = { awb: string; shipper?: string; shipper_phone?: string; consignee?: string; dest_city?: string; dest_country?: string; weight?: number | null; pieces?: number | null; branch_code?: string;
    booked_branch?: string; booked_at: string; current_status?: string; current_status_code?: string; current_stage?: number; intake_mode?: string; source?: string; delivered_on?: string; loads?: Load[]; pay?: Pay | null;
    via?: { agent?: string | null; docket?: string | null; box?: number } };

/** an air waybill number reads best as 910 4821 9046; anything else stays as it was typed */
export function loadNumber(l: Pick<Load, 'kind' | 'mawb'>): { prefix: string; rest: string } {
    const d = l.mawb.replace(/[\s-]/g, '');
    return l.kind === 'mawb' && /^\d{11}$/.test(d) ? { prefix: d.slice(0, 3), rest: `${d.slice(3, 7)} ${d.slice(7)}` } : { prefix: '', rest: l.mawb };
}
export const shortDate = (v?: string | null) => (v ? new Date(v).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '');
/** "WY 203, 28 Dec"; the kind of load when it has no flight, vessel or date yet */
export const loadTrip = (l: Load) => [l.flight_no || l.vessel, shortDate(l.departure_date)].filter(Boolean).join(', ') || l.carrier || KIND_NAME[l.kind] || '';
export const loadKind = (l: Load) => KIND_NAME[l.kind] || MODE_NAME[modeOf(l)];

export const plural = (n: number, word: string, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;
export const money = (n: number, currency = 'OMR') => n.toLocaleString('en-US', { minimumFractionDigits: currency === 'INR' ? 2 : 3, maximumFractionDigits: currency === 'INR' ? 2 : 3 });
export const payText = (p: Pay) => (p.balance <= 0.0005 ? 'Paid' : p.balance < p.total - 0.0005 ? `${money(p.balance, p.currency)} left` : 'Not paid');

export const boxesOf = (rows: Row[]) => rows.reduce((t, r) => t + (Number(r.pieces) || 1), 0);
export const kgOf = (rows: Row[]) => Math.round(rows.reduce((t, r) => t + (Number(r.weight) || 0), 0) * 100) / 100;
/** still to collect, one line per currency: "OMR 41.000" */
export function toCollect(rows: Row[]): string {
    const by: Record<string, number> = {};
    for (const { pay } of rows) if (pay && pay.balance > 0.0005) by[pay.currency] = (by[pay.currency] || 0) + pay.balance;
    return Object.entries(by).map(([c, n]) => `${c} ${money(n, c)}`).join(' + ');
}
/** what one load holds of the shown shipments; a shipment split over loads counts only its boxes in this one (its kg is then unknown) */
export function loadTotals(l: Load, rows: Row[]) {
    const mine = rows.map(r => ({ r, l: r.loads?.find(x => x.id === l.id) })).filter(x => x.l);
    return { rows: mine.map(x => x.r), boxes: mine.reduce((t, x) => t + (x.l!.pieces?.length || Number(x.r.pieces) || 1), 0), kg: mine.some(x => x.l!.pieces?.length && x.l!.pieces.length < (Number(x.r.pieces) || 1)) ? null : kgOf(mine.map(x => x.r)) };
}

const COLS: [string, (r: Row) => unknown][] = [['AWB', r => r.awb], ['Branch', r => r.branch_code], ['Booked', r => r.booked_at?.slice(0, 10)], ['Sender', r => r.shipper], ['Sender phone', r => r.shipper_phone], ['Receiver', r => r.consignee],
    ['City', r => r.dest_city], ['Country', r => r.dest_country], ['Boxes', r => r.pieces], ['Weight kg', r => r.weight], ['Status', r => r.current_status], ['Load', r => r.loads?.map(l => l.mawb).join(' + ')],
    ['Currency', r => r.pay?.currency], ['Total', r => r.pay?.total], ['Balance', r => r.pay?.balance]];
/** a text cell starting like a formula is kept as text, so opening the file in Excel never runs anything */
const cell = (v: unknown) => { const s = String(v ?? ''); return `"${(/^[=@\t\r]|^[+-](?![\d\s]+$)/.test(s) ? "'" + s : s).replace(/"/g, '""')}"`; };
export const rowsCsv = (rows: Row[]) => [COLS.map(c => c[0]).join(','), ...rows.map(r => COLS.map(c => cell(c[1](r))).join(','))].join('\r\n') + '\r\n';
