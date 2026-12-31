// All shipments (desktop): the load (MAWB, container, truck, bag) and the payment of each listed shipment, and
// finding shipments by a load's number. Everything here is extra: when one of these reads fails the list still shows.
import { serviceHeaders } from './auth.js';

const enc = encodeURIComponent;
const LOAD_COLS = 'id,kind,mode,mawb,carrier,flight_no,vessel,departure_date,dest_country,origin_branch,closed';
const base = () => `${process.env.SUPABASE_URL}/rest/v1`;
const rows = async (path) => {
    try { const r = await fetch(`${base()}/${path}`, { headers: serviceHeaders() }); const x = r.ok ? await r.json() : []; return Array.isArray(x) ? x : []; }
    catch { return []; }
};
export const chunks = (list, n = 100) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));

/** letters and digits only: 910-4821 9046, 910 48219046 and 91048219046 are the same number */
export const plainNo = (v) => String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/** the loads whose number contains what was typed (at least 4 characters with a digit in it, so names never match) */
export async function findLoads(term) {
    const no = plainNo(term);
    if (no.length < 4 || no.length > 30 || !/\d/.test(no)) return [];
    const near = await rows(`consolidations?mawb=ilike.*${[...no].map(enc).join('*')}*&select=${LOAD_COLS}&order=created_at.desc&limit=100`);
    const exact = near.filter(l => plainNo(l.mawb) === no);
    return exact.length ? exact : near.filter(l => plainNo(l.mawb).includes(no)).slice(0, 8);
}

/** booking ids inside these loads → [{ consolidation_id, booking_id }] */
export const loadItems = (loads) => loads.length ? rows(`consolidation_items?consolidation_id=in.(${loads.map(l => l.id).join(',')})&select=consolidation_id,booking_id&limit=1000`) : [];

/** the loads one shipment is in, newest first, for its card; null when they could not be read (never the same as "in no load") */
export async function loadsOf(bookingId) {
    try {
        const r = await fetch(`${base()}/consolidation_items?booking_id=eq.${enc(bookingId)}&select=pieces,consolidations(${LOAD_COLS})&order=added_at.desc`, { headers: serviceHeaders() });
        const x = r.ok ? await r.json() : null;
        return Array.isArray(x) ? x.filter(i => i.consolidations).map(i => ({ ...i.consolidations, pieces: i.pieces || null })) : null;
    } catch { return null; }
}

/** PostgREST in.(…) list of AWB numbers */
export const awbList = (awbs) => enc(awbs.map(a => `"${String(a).replace(/["\\]/g, '')}"`).join(','));

/** adds `loads` and `pay` to each row (rows carry their booking id; it is taken off before they are sent).
 *  pay is the shipment's newest invoice, found by AWB, the same one its card shows (bookingMoney): an invoice typed in Accounts has no booking id */
export async function withLoadsAndPay(list) {
    const parts = chunks([...new Set(list.map(b => b.id).filter(Boolean))]).map(c => c.join(','));
    const awbs = chunks([...new Set(list.map(b => b.awb).filter(Boolean))]);
    const [items, invoices] = await Promise.all([
        Promise.all(parts.map(p => rows(`consolidation_items?booking_id=in.(${p})&select=booking_id,pieces,consolidations(${LOAD_COLS})&order=added_at.desc`))).then(x => x.flat()),
        Promise.all(awbs.map(p => rows(`invoices?awb=in.(${awbList(p)})&status=neq.void&select=awb,currency,total,balance&order=issued_at`))).then(x => x.flat())
    ]);
    const loads = new Map(), pay = new Map();
    for (const i of items) if (i.consolidations) loads.set(i.booking_id, [...(loads.get(i.booking_id) || []), { ...i.consolidations, pieces: i.pieces || null }]);
    for (const i of invoices) pay.set(i.awb, { currency: i.currency, total: Number(i.total) || 0, balance: Number(i.balance) || 0 });
    return list.map(({ id, ...b }) => ({ ...b, loads: loads.get(id) || [], pay: pay.get(b.awb) || null }));
}
