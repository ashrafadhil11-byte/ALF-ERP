// Loads page: which country cargo and loads belong to, the country tabs, and when a load leaves.
import { countries } from './geo';
import { MODE_NAME, modeOf, type Mode } from './loadModes';

export type StockRow = { branch: string; awb: string; consignee?: string; dest_city?: string; dest_country?: string; cargo?: string | null; grp: 'waiting' | 'load' | 'booked'; load_id?: number | null; boxes: number[]; boxes_total: number; weight: number; seen_at: string; booked_at?: string | null };

export const ALL_LANDS = '*';
const ALSO: Record<string, string> = { uae: 'United Arab Emirates', ksa: 'Saudi Arabia', uk: 'United Kingdom', usa: 'United States' };
const SHORT: Record<string, string> = { 'United Arab Emirates': 'UAE', 'United Kingdom': 'UK', 'United States': 'USA' };

/** one name per country: "IN", "india" and "India" are the same; '' when there is none */
export function landOf(v?: string | null): string {
    const t = String(v || '').trim(), k = t.toLowerCase();
    if (!t) return '';
    return ALSO[k] || countries().find(c => c.c.toLowerCase() === k || c.n.toLowerCase() === k)?.n || t[0].toUpperCase() + t.slice(1);
}
export const shortLand = (land: string) => SHORT[land] || land;

/** "Al-Farha Cargo Salalah" → "Salalah" */
export const branchLabel = (name: string) => name.replace(/^al[- ]farha (cargo )?/i, '');

/** full days since a date */
export const daysSince = (v: string) => Math.max(0, Math.floor((Date.now() - +new Date(v)) / 864e5));

/** what can go into a load: waiting here, the oldest booking first */
export const waitingRows = (rows: StockRow[]) => rows.filter(r => r.grp === 'waiting' && r.boxes.length).sort((a, b) => (a.booked_at || a.seen_at).localeCompare(b.booked_at || b.seen_at));

/** a tab for each country with cargo waiting or a load open, the most cargo first; the one being looked at stays */
export function landTabs(waiting: StockRow[], loads: { dest_country?: string | null }[], now: string | null): { land: string; count: number }[] {
    const by = new Map<string, Set<string>>();
    waiting.forEach(r => { const l = landOf(r.dest_country); by.set(l, (by.get(l) || new Set()).add(r.awb)); });
    loads.forEach(c => { const l = landOf(c.dest_country); if (l && !by.has(l)) by.set(l, new Set()); });
    if (now !== null && now !== ALL_LANDS && !by.has(now)) by.set(now, new Set());
    const tabs = [...by].map(([land, s]) => ({ land, count: s.size })).sort((a, b) => b.count - a.count || a.land.localeCompare(b.land));
    return tabs.length > 1 || now === ALL_LANDS || !tabs.length ? [...tabs, { land: ALL_LANDS, count: new Set(waiting.map(r => r.awb)).size }] : tabs;
}

/** "leaves Tue 29 Dec", "leaves today", "was due 17 Nov" */
export function leaves(date?: string | null, now = new Date()): { text: string; late: boolean } | null {
    const m = /^(\d{4})-(\d\d)-(\d\d)/.exec(date || '');
    if (!m) return null;
    const d = new Date(+m[1], +m[2] - 1, +m[3]), t = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const n = Math.round((+d - +t) / 864e5), day = d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
    return n < 0 ? { text: `was due ${day}`, late: true } : { text: n === 0 ? 'leaves today' : n === 1 ? 'leaves tomorrow' : `leaves ${d.toLocaleDateString('en-GB', { weekday: 'short' })} ${day}`, late: false };
}

/** Air, Sea or Road from the booking's cargo type; null when it does not say */
export const cargoMode = (cargo?: string | null): Mode | null => { const c = String(cargo || ''); return /\bair\b/i.test(c) ? 'air' : /\b(sea|ocean)\b/i.test(c) ? 'sea' : /\b(road|land|truck)\b/i.test(c) ? 'road' : null; };

/** why a shipment does not belong in this load ("is Sea cargo and goes to Nepal"), or '' when it does */
export function mismatch(b: { dest_country?: string | null; cargo?: string | null }, load: { dest_country?: string | null; mode?: string | null; kind?: string | null }): string {
    const m = cargoMode(b.cargo), from = landOf(b.dest_country), to = landOf(load.dest_country);
    return [m && m !== modeOf(load) && `is ${MODE_NAME[m]} cargo`, from && to && from !== to && `goes to ${shortLand(from)}`].filter(Boolean).join(' and ');
}
