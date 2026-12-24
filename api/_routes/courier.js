// File: api/_routes/courier.js — book a shipment with a courier (SMSA, DHL). Managers and head office only.
//   GET  ?awb=X          { shipment, form, couriers:[{ id, name, state:'live'|'test'|'off'|'soon', note }], current, last }
//   GET  ?labels=ID      { labels:[{ awb, pdf }] }   (base64 PDF; asked from the courier again when we have none)
//   POST { action:'quote', awb, courier, receiver:{ city, postal_code }, value, sizes }   → { quotes:[{ code, name, price, currency, arrives }] }   (DHL)
//   POST { action:'book', awb, courier, service, receiver:{ name, phone, address, city, postal_code }, contents, value, cost?, sizes?, origin?, reason? }
//        sizes: [[l, w, h] in cm of each box], origin: country the goods were made in, reason: for customs (DHL)
//   POST { action:'resolve', id, booked:true, courier_awb } | { action:'resolve', id, booked:false }   the courier did not answer
//   POST { action:'cost', id, cost }
//   POST { action:'find', id }   → { courier_awb|null }   does the courier know our reference? (null does not prove it was not made)
//   POST { action:'cancel', id, reason, with_courier:true }    a manager has already cancelled it with the courier
// The attempt is saved before the courier is called and only one can be open per shipment (migration 073), so nothing is
// booked twice. A courier that does not answer is never asked again by itself: it may have made the booking.
import { requireSession, serviceHeaders, ADMIN_ROLES } from '../_lib/auth.js';
import { cleanOrderNo } from '../_lib/booking-map.js';
import { bookingSetup } from '../_lib/integrations/http.js';

const enc = encodeURIComponent;
const MANAGERS = [...ADMIN_ROLES, 'branch_manager'];
const COURIERS = [['smsa', 'SMSA Express'], ['dhl', 'DHL Express'], ['aramex', 'Aramex']];
const ROW = 'id,booking_id,courier,test,status,courier_awb,pieces,details,currency,cost,cost_bill_id,error,created_at,created_by_name';
const STALE_MS = 2 * 60e3;      // a "pending" older than this lost its server: nobody knows what the courier did
const ASSIGNED_SORT = 350;      // "Assigned Forwarding Agent"
class UserError extends Error { constructor(m, s = 400) { super(m); this.status = s; } }
const str = (v, n) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, n);
// "Saudi Arabia" → SA (the shipment keeps the country's name; couriers want its two-letter code)
const REGION = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' });
const OTHER_NAMES = { uae: 'AE', 'united arab emirates': 'AE', ksa: 'SA', 'kingdom of saudi arabia': 'SA', uk: 'GB', usa: 'US', 'united states of america': 'US' };
let isoByName = null;
export function countryCode(name) {
    const n = String(name || '').trim().toLowerCase();
    if (!isoByName) {
        isoByName = { ...OTHER_NAMES };
        const AZ = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
        for (const a of AZ) for (const b of AZ) { const l = REGION.of(a + b); if (l) isoByName[l.toLowerCase()] ||= a + b; }
    }
    return isoByName[n] || null;
}
const nameOf = (id) => COURIERS.find(c => c[0] === id)?.[1] || id;

/** What a courier's refusal says, in one line: { errors: { field: [msg] } }, { message } / { title }, or plain text */
export function courierSaid(e) {
    const d = e?.body;
    const fields = d && typeof d === 'object' && d.errors && typeof d.errors === 'object' ? Object.entries(d.errors).map(([k, v]) => `${k}: ${[].concat(v).join(' ')}`) : [];
    const more = d && typeof d === 'object' && d.detail ? [d.detail, ...[].concat(d.additionalDetails || [])].join(' · ') : '';     // DHL
    const text = more ? more : fields.length ? fields.join(' · ') : typeof d === 'string' && d.trim() && !d.trim().startsWith('<') ? d : d?.message || d?.Message || d?.title || e?.message || 'no reason given';
    return String(text).replace(/\s+/g, ' ').slice(0, 300);
}
/** Only a clear "no" means nothing was booked. No answer, a server error or a reply we cannot read means we do not know. */
export const surelyNotBooked = (e) => e?.status >= 400 && e.status < 500 && ![408, 409, 429].includes(e.status);

export default async function handler(req, res) {
    const session = await requireSession(req, res, MANAGERS);
    if (!session) return;
    const rest = `${process.env.SUPABASE_URL}/rest/v1`;
    const isAdmin = ADMIN_ROLES.includes(session.role);
    const me = session.employee?.full_name || session.user.email;
    const get = async (path) => {
        const r = await fetch(`${rest}/${path}`, { headers: serviceHeaders() });
        if (!r.ok) throw new Error(`read ${r.status}`);
        return r.json();
    };
    const patchRow = async (id, body) => {
        const r = await fetch(`${rest}/courier_bookings?id=eq.${id}`, { method: 'PATCH', headers: { ...serviceHeaders(), Prefer: 'return=minimal' }, body: JSON.stringify({ ...body, updated_at: new Date().toISOString(), updated_by_name: me }) });
        if (!r.ok) throw new Error(`save ${r.status}`);
    };
    const rpc = async (fn, body) => {
        const r = await fetch(`${rest}/rpc/${fn}`, { method: 'POST', headers: serviceHeaders(), body: JSON.stringify(body) });
        const out = await r.json().catch(() => null);
        if (!r.ok) throw new UserError(out?.message || 'Could not save.');
        return out;
    };
    const mayUse = (b) => b && (isAdmin || b.branch_code === session.branch);
    const shipment = async (awbIn) => {
        const awb = cleanOrderNo(awbIn);
        if (!awb) throw new UserError('Which shipment (AWB)?');
        const b = (await get(`bookings?awb=eq.${enc(awb)}&select=id,awb,branch_code,archived,consignee,consignee_phone,consignee_address,receiver_parts,receiver_district,dest_city,dest_country,dest_country_code,weight,pieces,contents,package_type,declared_value,current_status,current_status_code,current_stage,current_sort,fwd_agent,fwd_docket,booking_pieces(piece_no,weight,l,w,h)&limit=1`))[0];
        if (!mayUse(b)) throw new UserError(`Shipment ${awb} not found.`, 404);
        return b;
    };
    const rowOf = async (id) => {
        if (!/^\d+$/.test(String(id || ''))) throw new UserError('Courier booking not found.', 404);
        const c = (await get(`courier_bookings?id=eq.${id}&select=${ROW},bookings!inner(awb,branch_code,current_stage,current_sort)`))[0];
        if (!c || !mayUse(c.bookings)) throw new UserError('Courier booking not found.', 404);
        return c;
    };
    const statusOf = (c) => c.status === 'pending' && Date.now() - +new Date(c.created_at) > STALE_MS ? 'unknown' : c.status;
    const shown = (c) => c && ({ id: c.id, courier: c.courier, name: nameOf(c.courier), test: c.test, status: statusOf(c), courier_awb: c.courier_awb, pieces: c.pieces, currency: c.currency,
        cost: c.cost, error: c.error, at: c.created_at, by: c.created_by_name });
    // the real weight: the boxes on the scale, else the shipment's — never the chargeable weight
    const realWeight = (b) => {
        const boxes = b.booking_pieces || [];
        const sum = boxes.reduce((s, p) => s + (+p.weight || 0), 0);
        return +(boxes.length && boxes.every(p => +p.weight > 0) ? sum : +b.weight || 0).toFixed(3);
    };
    const blocked = (b) => b.archived ? 'This shipment is archived.' : b.current_status_code === 'CANCELLED' ? 'This shipment is cancelled.' : b.current_stage >= 8 ? 'This shipment is already delivered.'
        : b.fwd_docket ? `This shipment already has a forwarding docket (${[b.fwd_agent, b.fwd_docket].filter(Boolean).join(' / ')}).` : !(realWeight(b) > 0) ? 'Add the weight of this shipment first.' : null;
    // after the courier's yes: status, then the bill. The booking itself is already safe, so a problem here is only a warning.
    const afterBooked = async (c, awb, cost) => {
        const warnings = [];
        if (c.test) return warnings;
        const b = c.bookings;
        if ((b.current_sort || 0) < ASSIGNED_SORT && b.current_stage <= 3) {
            const agent = (await bookingSetup(c.courier))?.booking.agent || nameOf(c.courier);
            await rpc('set_status', { p_awbs: [b.awb], p_code: 'ASSIGNED_TO_AGENT', p_user_id: session.user.id, p_user_name: me, p_branch: session.branch || 'HQ', p_remark: `Agent: ${agent} / ${awb}`, p_source: 'manual' })
                .catch(e => warnings.push(`The status was not changed: ${e.message}`));
        }
        if (+cost > 0) await saveCost(c, cost).catch(e => warnings.push(`The courier's cost was not recorded: ${e.message}`));
        return warnings;
    };
    const saveCost = async (c, cost) => {
        const match = (await bookingSetup(c.courier))?.booking.supplier;
        const s = match && (await get('suppliers?active=is.true&kind=in.(agent,both)&select=id,name&order=id')).find(x => match.test(x.name));
        if (!s) throw new UserError(`Add ${nameOf(c.courier)} under Suppliers & agents first.`);
        return rpc('courier_booking_cost', { p_id: c.id, p_supplier_id: s.id, p_amount: +cost, p_user_name: me });
    };
    // the courier's services from this branch to that country
    // what the courier must know of each box: its real weight, and the size the manager measured
    const boxesOf = (b, sizes) => {
        const n = +b.pieces || 1, own = [...(b.booking_pieces || [])].sort((x, y) => x.piece_no - y.piece_no);
        const weights = own.length === n && own.every(x => +x.weight > 0) ? own.map(x => +x.weight) : n === 1 && realWeight(b) > 0 ? [realWeight(b)] : null;
        if (!weights) throw new UserError('Add the weight of every box of this shipment first.');
        return weights.map((weight, i) => {
            const [l, w, h] = (Array.isArray(sizes?.[i]) ? sizes[i] : []).map(Number);
            if (![l, w, h].every(x => x >= 1 && x <= 300)) throw new UserError(`Enter the length, width and height of ${n > 1 ? `box ${i + 1}` : 'the box'} in cm.`);
            return { weight: +weight.toFixed(3), l: +l.toFixed(1), w: +w.toFixed(1), h: +h.toFixed(1) };
        });
    };
    // customs papers: for everything that leaves the country, except documents
    const declares = (b, from, to) => from !== to && !/document/i.test(b.package_type || '');
    const servicesFor = (s, from, to) => (s?.booking.services || []).filter(x => x.abroad === (from !== to));
    const costOf = (v) => {
        if (v == null || v === '') return null;
        if (!(+v > 0) || +v > 100000) throw new UserError('Enter the courier\'s cost as an amount above zero, or leave it empty.');
        return +(+v).toFixed(3);
    };

    try {
        if (req.method === 'GET' && req.query?.labels) {
            const c = await rowOf(req.query.labels);
            if (c.status !== 'booked') throw new UserError('This courier booking has no labels.');
            let labels = (await get(`courier_bookings?id=eq.${c.id}&select=labels`))[0]?.labels || [];
            if (!labels.length) {
                const s = await bookingSetup(c.courier);
                if (!s.canReprint) throw new UserError(`${nameOf(c.courier)} gives its labels only once, when the booking is made. Print it from the ${nameOf(c.courier)} website.`, 409);
                try { labels = s.booking.read(await s.call('label', { awb: c.courier_awb }, c.test)).labels; }
                catch (e) { throw new UserError(`${nameOf(c.courier)} did not give the label: ${courierSaid(e)}`, 502); }
                if (!labels.length) throw new UserError(`${nameOf(c.courier)} has no label for ${c.courier_awb} yet. Try again in a few minutes.`, 502);
                await patchRow(c.id, { labels });
            }
            return res.status(200).json({ labels });
        }
        if (req.method === 'GET') {
            const b = await shipment(req.query?.awb);
            const [rows, items, inv, branch, setups] = await Promise.all([
                get(`courier_bookings?booking_id=eq.${b.id}&select=${ROW}&order=id.desc&limit=10`),
                get(`packing_items?booking_id=eq.${b.id}&select=item,qty,value&order=piece_no,id`),
                get(`invoices?booking_id=eq.${b.id}&status=neq.void&select=currency,total&order=id.desc&limit=1`),
                get(`branches?branch_code=eq.${enc(b.branch_code)}&select=currency,country&limit=1`),
                Promise.all(COURIERS.map(c => bookingSetup(c[0])))
            ]);
            const parts = b.receiver_parts || {};
            const totals = {};
            for (const i of items) totals[i.item] = (totals[i.item] || 0) + (+i.qty || 0);
            const value = items.reduce((s, i) => s + (+i.value || 0), 0);
            const from = countryCode(branch[0]?.country), to = b.dest_country_code || countryCode(b.dest_country);
            const open = rows.find(r => ['pending', 'unknown', 'booked'].includes(r.status));
            return res.status(200).json({
                shipment: { awb: b.awb, dest_city: b.dest_city, dest_country: b.dest_country, weight: realWeight(b), pieces: +b.pieces || 1, currency: branch[0]?.currency || 'OMR', charged: inv[0] ? +inv[0].total : null, declare: declares(b, from, to),
                    sizes: Array.from({ length: +b.pieces || 1 }, (_, i) => { const x = (b.booking_pieces || []).find(q => q.piece_no === i + 1); return [x?.l, x?.w, x?.h].map(v => +v || ''); }), blocked: open ? null : blocked(b) },
                form: {
                    name: b.consignee || '', phone: b.consignee_phone || '', city: parts.city || b.dest_city || '', postal_code: parts.pin || '',
                    address: b.consignee_address || [parts.house, parts.street, parts.landmark, parts.district].filter(Boolean).join(', '),
                    contents: str(Object.entries(totals).map(([k, n]) => `${k} x ${+n}`).join(', ') || b.contents || '', 200), value: +b.declared_value > 0 ? +b.declared_value : value || ''
                },
                couriers: COURIERS.map(([id, name], i) => {
                    const s = setups[i];
                    const state = !s ? 'soon' : s.mode !== 'off' && s.hasKey ? s.mode : 'off';
                    return { id, name, state, services: servicesFor(s, from, to).map(x => ({ code: x.code, name: x.name })), quotes: Boolean(s?.booking.quotes), reasons: s?.booking.reasons || [], note: !s ? 'Not connected yet' : s.mode === 'off' ? 'Booking is off' : !s.hasKey ? 'The booking login is missing' : s.test ? 'Test system: nothing is really sent' : 'Ready' };
                }),
                current: shown(open) || null
            });
        }
        if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
        const p = req.body || {};

        if (p.action === 'book' || p.action === 'quote') {
            const quoting = p.action === 'quote';
            const b = await shipment(p.awb);
            const s = COURIERS.some(c => c[0] === p.courier) ? await bookingSetup(p.courier) : null;
            if (!s || s.mode === 'off' || !s.hasKey) throw new UserError(`Booking with ${nameOf(p.courier || 'this courier')} is not switched on. The super admin sets it in Integrations.`);
            const why = blocked(b);
            if (why) throw new UserError(why, 409);
            const cost = costOf(p.cost);
            const r = p.receiver || {};
            const receiver = { name: str(r.name, 150), phone: str(r.phone, 30), address: str(r.address, 200), city: str(r.city, 50), postal_code: str(r.postal_code, 12), district: str(b.receiver_district, 100) };
            const contents = str(p.contents, 200), value = +p.value;
            if (!quoting) {
                if (receiver.name.length < 5) throw new UserError('Enter the receiver\'s full name (at least 5 letters).');
                if (receiver.phone.replace(/\D/g, '').length < 8) throw new UserError('Enter the receiver\'s phone number with the country code.');
                if (receiver.address.length < 10) throw new UserError('Enter the receiver\'s full address (at least 10 letters).');
                if (contents.length < 3) throw new UserError('Say what is inside, for customs.');
            }
            if (receiver.city.length < 3) throw new UserError('Enter the receiver\'s city.');
            if (!(value > 0)) throw new UserError('Enter the value of the goods, for customs.');
            const br = (await get(`branches?branch_code=eq.${enc(b.branch_code)}&select=country,location,address,phone_number,postal_code,currency&limit=1`))[0] || {};
            receiver.country_code = b.dest_country_code || countryCode(b.dest_country);
            if (!receiver.country_code) throw new UserError(`The country "${b.dest_country || '—'}" is not known. Correct the destination of the shipment first.`);
            if (receiver.country_code === 'SA' && !/^\d{5}$/.test(receiver.postal_code)) throw new UserError('Enter the 5-digit postal code. Saudi addresses need it.');
            const home = countryCode(br.country);
            if (!home || !br.phone_number || str(br.address, 200).length < 10) throw new UserError(`Complete the address and phone of branch ${b.branch_code} first (Branches).`);

            const priced = Boolean(s.booking.quotes);
            if (quoting && !priced) throw new UserError(`${nameOf(p.courier)} gives no prices here.`);
            // a courier with prices names its services itself; the others have a fixed list
            const service = priced ? { code: /^[A-Z0-9]{1,6}$/.test(p.service || '') ? p.service : '' } : servicesFor(s, home, receiver.country_code).find(x => x.code === p.service);
            const declare = declares(b, home, receiver.country_code);
            const extra = { declare };
            if (priced) extra.boxes = boxesOf(b, p.sizes);
            if (!quoting) {
                if (!service?.code) throw new UserError(priced ? `See the ${nameOf(p.courier)} prices and choose a service.` : 'Choose the courier\'s service.');
                if (declare && s.booking.reasons) {
                    const made = /^[A-Z]{2}$/.test(p.origin || '') ? p.origin : '';
                    extra.origin = made && made !== 'ZZ' && REGION.of(made) ? made : '';
                    extra.reason = s.booking.reasons.find(x => x.code === p.reason)?.code;
                    if (!extra.origin) throw new UserError('Choose the country where the goods were made, for customs.');
                    if (!extra.reason) throw new UserError('Choose why it is being sent, for customs.');
                }
            }
            const order = {
                reference: b.awb, service: service?.code, receiver, contents, value: +value.toFixed(3), currency: br.currency || 'OMR', weight: realWeight(b), pieces: +b.pieces || 1, ...extra,
                sender: { name: `Al-Farha Cargo ${br.location || ''}`.trim(), phone: br.phone_number, address: str(br.address, 200), city: br.location || '', postal_code: br.postal_code || '', country_code: home },
                ship_date: new Date(Date.now() + 4 * 36e5).toISOString().slice(0, 19)      // Oman time
            };
            if (quoting) {
                let quotes;
                try { quotes = s.booking.quotes(await s.call('rates', { order: s.booking.quote(order, s.config) })); }
                catch (e) { throw new UserError(`${nameOf(p.courier)} gave no prices: ${courierSaid(e)}`, 502); }
                if (!quotes.length) throw new UserError(`${nameOf(p.courier)} has no service to this address.`, 404);
                return res.status(200).json({ quotes });
            }
            const wrong = s.booking.check?.(order);
            if (wrong) throw new UserError(wrong);

            const details = { service: service.code, receiver, contents, value, weight: order.weight, pieces: order.pieces, ...extra };
            // 1. claim the shipment (the unique index refuses a second open attempt)
            const ins = await fetch(`${rest}/courier_bookings?select=id,created_at`, {
                method: 'POST', headers: { ...serviceHeaders(), Prefer: 'return=representation' },
                body: JSON.stringify({ booking_id: b.id, courier: p.courier, test: s.test, details, currency: br.currency || 'OMR', created_by_name: me })
            });
            if (ins.status === 409) throw new UserError('This shipment is already being booked, or is booked, with a courier. Open it again to see.', 409);
            if (!ins.ok) throw new Error(`claim ${ins.status}`);
            const row = (await ins.json())[0];
            // 2. ask the courier, once
            let got;
            try {
                got = s.booking.read(await s.call('book', { order: s.booking.order(order, s.config) }));
                if (!got.awb) throw new Error('the reply has no AWB number');
            } catch (e) {
                const said = courierSaid(e);
                if (surelyNotBooked(e)) {
                    await patchRow(row.id, { status: 'failed', error: said });
                    throw new UserError(`${nameOf(p.courier)} refused the booking: ${said}`, 422);
                }
                await patchRow(row.id, { status: 'unknown', error: said }).catch(() => {});     // stays "pending", which turns into "unknown" by itself
                return res.status(202).json({ unknown: true, error: `${nameOf(p.courier)} did not confirm (${said}). Do not book again: check with ${nameOf(p.courier)} first.` });
            }
            // 3. keep the number. If even this fails the attempt stays closed, and the number is given to the user.
            try { await rpc('courier_booking_done', { p_id: row.id, p_awb: got.awb, p_pieces: got.pieces, p_labels: got.labels, p_agent: s.booking.agent, p_user_name: me }); }
            catch (e) {
                await patchRow(row.id, { status: 'unknown', error: `Booked as ${got.awb}, but not saved` }).catch(() => {});
                return res.status(202).json({ unknown: true, error: `${nameOf(p.courier)} booked it as ${got.awb}, but it could not be saved here. Write this number down, then enter it below.` });
            }
            const warnings = await afterBooked({ id: row.id, courier: p.courier, test: s.test, bookings: b }, got.awb, cost);
            return res.status(200).json({ success: true, courier_awb: got.awb, test: s.test, warnings });
        }

        const c = await rowOf(p.id);
        if (p.action === 'resolve') {
            if (statusOf(c) !== 'unknown') throw new UserError('This courier booking does not need checking.', 409);
            if (p.booked !== true) {
                await patchRow(c.id, { status: 'failed', error: `Checked by ${me}: not booked` });
                return res.status(200).json({ success: true });
            }
            const awb = str(p.courier_awb, 40).replace(/\s/g, '');
            const known = (await bookingSetup(c.courier))?.booking;
            if (known?.awbDigits ? !new RegExp(`^\\d{${known.awbDigits}}$`).test(awb) : !/^[A-Za-z0-9-]{6,40}$/.test(awb)) throw new UserError(`Enter the AWB number ${nameOf(c.courier)} gave${known?.awbDigits ? ` (${known.awbDigits} digits)` : ''}.`);
            await rpc('courier_booking_done', { p_id: c.id, p_awb: awb, p_pieces: [], p_labels: [], p_agent: known?.agent || nameOf(c.courier), p_user_name: me });
            return res.status(200).json({ success: true, courier_awb: awb, warnings: await afterBooked(c, awb, null) });
        }
        if (p.action === 'find') {
            if (statusOf(c) !== 'unknown') throw new UserError('This courier booking does not need checking.', 409);
            const s = await bookingSetup(c.courier);
            let awb = '';
            try { awb = s.booking.found(await s.call('find', { reference: c.bookings.awb }, c.test)); }
            catch (e) { if (e.status !== 404 && e.status !== 400) throw new UserError(`${nameOf(c.courier)} did not answer: ${courierSaid(e)}`, 502); }
            // an earlier booking of the same shipment has the same reference: that is not this one
            if (awb && (await get(`courier_bookings?booking_id=eq.${c.booking_id}&courier_awb=eq.${enc(awb)}&select=id&limit=1`)).length) awb = '';
            return res.status(200).json({ courier_awb: awb || null });
        }
        if (p.action === 'cost') {
            const cost = costOf(p.cost);
            if (!cost) throw new UserError('Enter the courier\'s cost.');
            await saveCost(c, cost);
            return res.status(200).json({ success: true });
        }
        if (p.action === 'cancel') {
            const reason = str(p.reason, 200);
            if (reason.length < 3) throw new UserError('Give a reason for cancelling.');
            if (c.status !== 'booked') throw new UserError('Only a confirmed courier booking can be cancelled.', 409);
            if (!c.test && p.with_courier !== true) throw new UserError(`Cancel it with ${nameOf(c.courier)} first, then confirm it here.`, 409);
            const out = await rpc('courier_booking_cancel', { p_id: c.id, p_reason: reason, p_user_name: me });
            return res.status(200).json({ success: true, bill_kept: out?.bill_kept || null });
        }
        return res.status(400).json({ error: 'Unknown action.' });
    } catch (e) {
        if (e instanceof UserError) return res.status(e.status).json({ error: e.message });
        console.error(`[courier] ${e.message}`);
        return res.status(500).json({ error: 'Internal server error.' });
    }
}
