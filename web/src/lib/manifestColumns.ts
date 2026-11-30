// Manifest export: the columns a user can pick (and order) and the file for Excel (CSV) or print.
// Rows are shipments as the consolidation / transfer APIs return them (with receiver_parts, packing…).
type Row = Record<string, any>;
export type Column = { key: string; label: string; get: (r: Row) => string | number | null | undefined; num?: boolean };

const parts = (r: Row) => (r.receiver_parts && typeof r.receiver_parts === 'object' ? r.receiver_parts : {}) as Record<string, string>;
const day = (v?: string) => v ? new Date(v).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '';

export const COLUMNS: Column[] = [
    { key: 'awb', label: 'AWB', get: r => r.awb },
    { key: 'shipper', label: 'Shipper name', get: r => r.shipper },
    { key: 'shipper_phone', label: 'Shipper phone', get: r => r.shipper_phone },
    { key: 'shipper_id', label: 'Shipper ID no.', get: r => r.shipper_id_no },
    { key: 'consignee', label: 'Receiver name', get: r => r.consignee },
    { key: 'consignee_phone', label: 'Receiver phone', get: r => r.consignee_phone },
    { key: 'whatsapp', label: 'Receiver WhatsApp', get: r => r.receiver_whatsapp },
    { key: 'address', label: 'Receiver address', get: r => r.consignee_address || [parts(r).house, parts(r).street, parts(r).landmark].filter(Boolean).join(', ') },
    { key: 'city', label: 'City', get: r => r.dest_city },
    { key: 'state', label: 'State', get: r => parts(r).state },
    { key: 'pin', label: 'PIN / postal code', get: r => parts(r).pin },
    { key: 'country', label: 'Country', get: r => r.dest_country },
    { key: 'origin', label: 'Origin city', get: r => r.origin_city },
    { key: 'pieces', label: 'Pieces', get: r => r.pieces, num: true },
    { key: 'weight', label: 'Weight (kg)', get: r => r.weight, num: true },
    { key: 'chargeable', label: 'Chargeable (kg)', get: r => r.chargeable_weight, num: true },
    { key: 'type', label: 'Package type', get: r => r.package_type },
    { key: 'contents', label: 'Contents', get: r => r.contents },
    { key: 'packing', label: 'Packing list', get: r => r.packing },
    { key: 'value', label: 'Declared value', get: r => r.declared_value, num: true },
    { key: 'branch', label: 'Branch', get: r => r.branch_code },
    { key: 'booked', label: 'Booked on', get: r => day(r.booked_at) },
    { key: 'status', label: 'Status', get: r => r.current_status },
    { key: 'box_no', label: 'Box numbers', get: r => r.box_labels }
];
const BY = Object.fromEntries(COLUMNS.map(c => [c.key, c]));

// ---------- combined columns: several fields in one cell (e.g. "Ravi Kumar - 102868438") ----------
export type Combo = { key: string; label: string; parts: string[]; sep: string };
export const SEPARATORS: [string, string][] = [[', ', 'Comma'], [' - ', 'Dash'], [' / ', 'Slash'], [' ', 'Space'], ['\n', 'New line in the cell']];
export const BUILT_IN_COMBOS: Combo[] = [
    { key: 'c:shipper_id', label: 'Shipper name & ID', parts: ['shipper', 'shipper_id'], sep: ' - ' },
    { key: 'c:receiver_contact', label: 'Receiver name & phone', parts: ['consignee', 'consignee_phone'], sep: ' - ' },
    { key: 'c:full_address', label: 'Receiver full address', parts: ['address', 'city', 'state', 'pin'], sep: ', ' }
];
const CKEY = 'alf_manifest_combos';
let custom: Combo[] = (() => { try { const v = JSON.parse(localStorage.getItem(CKEY) || '[]'); return Array.isArray(v) ? v.filter(c => c && c.key && Array.isArray(c.parts)) : []; } catch { return []; } })();
export const customCombos = () => custom;
export function setCustomCombos(list: Combo[]) { custom = list; try { localStorage.setItem(CKEY, JSON.stringify(list)); } catch { /* private mode */ } }
const comboOf = (key: string) => key.startsWith('c:') ? [...BUILT_IN_COMBOS, ...custom].find(c => c.key === key) : undefined;
/** every column a user can pick: single fields, then the combined ones */
export const allColumns = () => [...COLUMNS.map(c => ({ key: c.key, label: c.label })), ...[...BUILT_IN_COMBOS, ...custom].map(c => ({ key: c.key, label: c.label, combo: true }))];
export function newCombo(label: string, parts: string[], sep: string): Combo {
    return { key: `c:${Date.now().toString(36)}`, label: label.trim().slice(0, 60) || parts.map(p => BY[p]?.label || p).join(' & '), parts: parts.filter(p => BY[p]), sep };
}

export const PRESETS: [string, string[]][] = [
    ['Standard', ['awb', 'shipper', 'shipper_phone', 'consignee', 'consignee_phone', 'city', 'state', 'country', 'pieces', 'weight']],
    ['Delivery', ['awb', 'consignee', 'consignee_phone', 'whatsapp', 'address', 'city', 'state', 'pin', 'pieces']],
    ['Customs', ['awb', 'shipper', 'shipper_id', 'consignee', 'address', 'country', 'pieces', 'weight', 'contents', 'packing', 'value']]
];

const KEY = 'alf_manifest_columns';
export function savedColumns(): string[] {
    try { const v = JSON.parse(localStorage.getItem(KEY) || 'null'); if (Array.isArray(v) && v.length) { const ok = v.filter(k => BY[k] || comboOf(k)); if (ok.length) return ok; } } catch { /* first time / private mode */ }
    return PRESETS[0][1];
}
export function saveColumns(keys: string[]) { try { localStorage.setItem(KEY, JSON.stringify(keys)); } catch { /* private mode */ } }

export const cell = (r: Row, key: string): string => {
    const combo = comboOf(key);
    if (combo) return combo.parts.map(p => cell(r, p).trim()).filter(Boolean).join(combo.sep === '\\n' ? '\n' : combo.sep.replace('\\n', '\n'));
    const v = BY[key]?.get(r);
    return v === null || v === undefined ? '' : String(v);
};
export const labelOf = (key: string) => BY[key]?.label || comboOf(key)?.label || key;

/** CSV that Excel opens correctly (UTF-8 mark for Arabic / Malayalam names, quoted fields, Windows line ends);
 *  a "#" column first and a totals line for pieces / weights */
export function toCsv(rows: Row[], keys: string[]): string {
    // a cell starting with = + - @ would run as a formula in Excel: a leading space keeps it text (phones "+968…" stay readable)
    const q = (v: string) => { const s = /^[=+\-@]/.test(v) && !/^-?\d+(\.\d+)?$/.test(v) ? ' ' + v : v; return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const lines = [['#', ...keys.map(labelOf)].map(q).join(',')];
    rows.forEach((r, i) => lines.push([String(i + 1), ...keys.map(k => cell(r, k))].map(q).join(',')));
    if (keys.some(k => BY[k]?.num)) {
        const total = (k: string) => Math.round(rows.reduce((s, r) => s + (Number(BY[k].get(r)) || 0), 0) * 100) / 100;
        lines.push(['Total', ...keys.map(k => BY[k]?.num && k !== 'value' ? String(total(k)) : '')].map(q).join(','));
    }
    return '﻿' + lines.join('\r\n') + '\r\n';
}

export function download(name: string, text: string) {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: name });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
}
