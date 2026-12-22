// File: api/_routes/portal.js — the customer portal (track-alf.vercel.app/my). Only the tracking site may call it (TRACK_KEY).
//   POST { action:'start', visitor }                 a code to send us on WhatsApp → { ref, secret, link, expires_at }
//   POST { action:'claim', ref, secret }             has the message arrived? → { state:'pending'|'expired'|'ok', token? }
//   POST { action:'home', token }                    shipments they sent, pickups, points
//   POST { action:'pickup', token, branch, address, city?, date, slot, pieces?, dest_country?, notes? }
//   POST { action:'signout', token }
// The account is the WhatsApp number. Customers never see: phones or addresses (not even their own in full), receivers'
// full names, forwarding / delivery agents, branch codes, internal remarks. That also limits the harm if someone is
// tricked into sending another person's sign-in code.
import { serviceHeaders } from '../_lib/auth.js';
import { activeSettings } from '../_lib/integrations/http.js';
import { bookedDay, customerJourney, splitJourney } from '../_lib/customerJourney.js';
import { codeHash, newCode, newRef, newSecret, rpc, safeEqual, sha, signInText } from '../_lib/portalAuth.js';

const enc = encodeURIComponent;
const str = (v, n = 200) => String(v ?? '').trim().slice(0, n);
const HEX = /^[a-f0-9]{64}$/;
const SLOTS = ['morning', 'afternoon', 'evening', 'any'];
const MAX_OPEN_PICKUPS = 3, MAX_DAYS_AHEAD = 60, DELIVERED_SHOWN = 30;
const omanDay = (plus = 0) => new Date(Date.now() + 4 * 36e5 + plus * 864e5).toISOString().slice(0, 10);
class UserError extends Error { constructor(m, s = 400) { super(m); this.status = s; } }

/** "MR. FATHIMA SALIM" → "Fathima" */
export function firstName(name) {
    const w = str(name).split(/\s+/).filter(x => !/^(mr|mrs|ms|miss|dr|m\/s)\.?$/i.test(x))[0] || '';
    return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
}
export const maskPhone = (p) => `+${p.slice(0, 3)} ••••• ${p.slice(-3)}`;

export default async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    // unlike tracking, no key set means closed
    const key = process.env.TRACK_KEY;
    if (!key || !safeEqual(req.headers?.['x-track-key'] || '', key)) return res.status(404).json({ error: 'Not found' });
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    const b = req.body && typeof req.body === 'object' ? req.body : {};
    const get = async (path) => {
        const r = await fetch(`${process.env.SUPABASE_URL}/rest/v1/${path}`, { headers: serviceHeaders() });
        if (!r.ok) throw new Error(`read failed (${r.status})`);
        return r.json();
    };
    const branches = () => get('branches?branch_type=eq.branch&status=neq.Dismissed&select=id,branch_code,location,branch_name&order=location.asc');

    try {
        if (b.action === 'start') {
            const s = await activeSettings('whatsapp_cloud');
            const number = String(s?.config?.business_number || '').replace(/\D/g, '');
            if (!number || !s.secrets.app_secret) throw new UserError('Sign-in is not available yet. You can still track with your tracking number.', 503);
            const ref = newRef(), code = newCode(), secret = newSecret();
            let expires_at;
            try { expires_at = await rpc('portal_start', { p_ref: ref, p_code_hash: codeHash(ref, code), p_secret_hash: sha(secret), p_ip_hash: sha(str(b.visitor, 60)) }); }
            catch (e) { if (e.code === 'P0001') throw new UserError(e.message, 429); throw e; }
            return res.status(200).json({ ref, secret, expires_at, link: `https://wa.me/${number}?text=${enc(signInText(ref, code))}` });
        }

        if (b.action === 'claim') {
            if (!/^[A-Z0-9]{6}$/.test(str(b.ref)) || !HEX.test(str(b.secret))) return res.status(200).json({ state: 'expired' });
            const token = newSecret();
            const state = await rpc('portal_claim', { p_ref: b.ref, p_secret_hash: sha(b.secret), p_token_hash: sha(token) });
            return res.status(200).json(state === 'ok' ? { state, token } : { state });
        }

        // everything below needs a signed-in customer
        const hash = HEX.test(str(b.token)) ? sha(b.token) : null;
        const session = hash && (await get(`portal_sessions?token_hash=eq.${hash}&expires_at=gt.${enc(new Date().toISOString())}&select=phone`))[0];
        if (!session) throw new UserError('Please sign in again.', 401);
        const phone = session.phone;

        if (b.action === 'signout') {
            const r = await fetch(`${process.env.SUPABASE_URL}/rest/v1/portal_sessions?token_hash=eq.${hash}`, { method: 'DELETE', headers: serviceHeaders() });
            if (!r.ok) throw new Error('sign-out failed');
            return res.status(200).json({ success: true });
        }

        const customers = await rpc('portal_customers', { p_phone: phone }, '?select=id,name,branch_code,blocked');
        const ids = customers.map(c => c.id).join(',');
        const me = customers[0] || null;
        const openPickups = () => ids ? get(`pickup_requests?customer_id=in.(${ids})&status=in.(requested,assigned)&select=pickup_no,pickup_date,slot,status&order=pickup_date.asc&limit=20`) : [];

        if (b.action === 'home') {
            const SEL = 'id,awb,booked_at,order_date:raw->>order_date,origin_city,dest_city,dest_country,consignee,pieces,current_status_code,current_stage,delivered_at,booking_pieces(piece_no,weight,status_code)';
            const [rows, pickups, points, brs] = await Promise.all([
                rpc('portal_bookings', { p_phone: phone }, `?select=${enc(SEL)}&order=booked_at.desc&limit=200`),
                openPickups(),
                me ? rpc('loyalty_status', { p_customer: me.id }) : null,
                me ? branches() : []
            ]);
            const mixed = rows.filter(r => new Set((r.booking_pieces || []).map(p => p.status_code || '')).size > 1).map(r => r.id);
            const events = mixed.length ? await get(`tracking_events?booking_id=in.(${mixed.join(',')})&select=booking_id,status_code,status,source,location,remark,event_at,pieces&order=event_at.desc&limit=1000`) : [];
            const list = rows.map(r => shipment(r, events.filter(e => e.booking_id === r.id)));
            const delivered = list.filter(s => s.done);
            const home = brs.find(x => x.branch_code === me?.branch_code);
            return res.status(200).json({
                name: me ? firstName(me.name) : '', phone: maskPhone(phone),
                active: list.filter(s => !s.done), delivered: delivered.slice(0, DELIVERED_SHOWN), delivered_total: delivered.length,
                points: points?.active ? { balance: points.balance, tier: points.tier, next_tier: points.next_tier, to_next: points.next_at == null ? null : Math.max(0, points.next_at - points.year_points) } : null,
                pickups,
                can_book: Boolean(me && !me.blocked && brs.length),
                branches: brs.map(x => ({ id: x.id, name: x.location || x.branch_name })), branch: home?.id || null,
                today: omanDay(), last_day: omanDay(MAX_DAYS_AHEAD)
            });
        }

        if (b.action === 'pickup') {
            if (!me || me.blocked) throw new UserError('Please call your branch to arrange a pickup.', 403);
            const br = (await branches()).find(x => x.id === b.branch);
            const row = {
                branch_code: br?.branch_code, customer_id: me.id, customer_name: me.name, phone: `+${phone}`,
                address: str(b.address, 300), city: str(b.city, 80) || null, pickup_date: str(b.date, 10), slot: SLOTS.includes(b.slot) ? b.slot : 'any',
                pieces: Math.min(999, Math.max(0, Math.trunc(+b.pieces || 0))) || null, dest_country: str(b.dest_country, 60) || null, notes: str(b.notes, 500) || null,
                source: 'portal', created_by_name: 'Customer portal'
            };
            if (!br) throw new UserError('Choose the branch nearest to you.');
            if (row.address.length < 5) throw new UserError('Enter the address where we should collect.');
            if (!/^\d{4}-\d{2}-\d{2}$/.test(row.pickup_date) || Number.isNaN(Date.parse(row.pickup_date)) || row.pickup_date < omanDay() || row.pickup_date > omanDay(MAX_DAYS_AHEAD)) throw new UserError('Choose a date from today up to two months ahead.');
            if ((await openPickups()).length >= MAX_OPEN_PICKUPS) throw new UserError(`You already have ${MAX_OPEN_PICKUPS} pickups waiting. Please call your branch to change one.`);
            const r = await fetch(`${process.env.SUPABASE_URL}/rest/v1/pickup_requests`, { method: 'POST', headers: { ...serviceHeaders(), Prefer: 'return=representation' }, body: JSON.stringify(row) });
            if (!r.ok) throw new Error(`pickup not saved (${r.status})`);
            const p = (await r.json())[0];
            return res.status(200).json({ success: true, pickup: { pickup_no: p.pickup_no, pickup_date: p.pickup_date, slot: p.slot, status: p.status } });
        }
        throw new UserError('Unknown action.');
    } catch (e) {
        if (e instanceof UserError) return res.status(e.status).json({ error: e.message });
        console.error(`[portal] ${str(b.action, 20)}: ${e.message}`);
        return res.status(500).json({ error: 'Something went wrong. Please try again in a minute.' });
    }
}

/** one line of "My shipments"; the full journey is the tracking page */
function shipment(b, events) {
    const split = splitJourney(b, events, b.booking_pieces);
    const j = split ? split.journey : customerJourney(b, events);
    return {
        awb: b.awb, from: b.origin_city || '', to: b.dest_city || b.dest_country || '', receiver: firstName(b.consignee), pieces: b.pieces,
        stage: j.stage, status: j.notice?.title || split?.status || j.current.title, attention: Boolean(j.notice),
        done: j.stage === 5 || j.notice?.tone === 'stop',   // delivered, returned or cancelled: nothing more to wait for
        booked_at: bookedDay(b) || b.booked_at, delivered_at: b.delivered_at
    };
}
