// File: api/bookings.js — shipments: list, detail, preview, create, edit, delete.
//   GET    ?q=&status=&branch=&limit=&view=  list (own branch unless admin)
//                                         view=active: not delivered, not cancelled, not in the last mile
//                                         view=lastmile: "Out for Delivery" — with the local delivery team (stage 7, not an exception)
//                                         view=delivered: delivered in the last 30 days (with delivered_on)
//                                         extra=1: with each shipment's loads and payment, and q also finds a load
//                                         number (MAWB, container, truck, bag): its shipments, and `loads` for the card; q also finds an agent's
//                                         name or tracking number (docket): such a row has `via`, that agent and number
//   GET    ?awbs=A,B&for=pick|print         several at once: for Update status / Loads, or to print them (sign=1: with signatures)
//   GET    ?awb=XXX                       one booking + tracking timeline
//   GET    ?customer_status=XXX           what the customer sees on the tracking site (for the WhatsApp status update)
//   POST   { action:'preview', order_no, branch? }            fetch from Al-Farha Online, NOT saved — for review
//   POST   { action:'create', awb, fields, branch?, source?, external_ref?, raw?, receiver_parts?, box_items? }   save one shipment
//   POST   { action:'create_many', rows:[{ awb, ...fields }], branch? }            CSV upload (after review)
//   POST   { action:'import', order_nos:[...], branch?, intake_mode? }            bulk import without review
//   POST   { action:'watch', awb, on }                                            Notify me: every update of this shipment
//                                                                                  goes to my bell / phone (or stop)
//   POST   { action:'esign_send', awb }                                         shipper not in the office: a private link to sign
//                                                                                  the Declaration online (message for WhatsApp, staff tap Send)
//   GET    ?cartons=XXX                   cartons sold inside an Al-Farha Online total: the invoice lines and what the branch sells
//   POST   { action:'cartons', awb, cartons:[{ product_id, qty, rate }] }        set them (the total does not change; [] removes them)
//   GET    ?print=XXX                     to print it again: booking, invoice with its lines, branch
//   GET    ?esign=XXX                     the booking's online-signing state (_lib/esign.js)
//   PATCH  { awb, fields }                edit details (logged on the timeline)
//   DELETE ?awb=XXX                       delete (managers and admins only)
import { requireSession, serviceHeaders, ADMIN_ROLES } from '../_lib/auth.js';
import { autoInvoice, bookingDiscount, bookingMoney, bookingPayment, discountReason, pickPayAccount, receiveAccounts } from '../_lib/accounts.js';
import { callApi, loadIntegration } from '../_lib/integrations/http.js';
import CONNECTORS, { alfarhaPayment, alfarhaBoxes, alfarhaItems, packedItems } from '../_lib/integrations/connectors.js';
import { cleanOrderNo, cleanFields } from '../_lib/booking-map.js';
import { customerUpdates } from '../_lib/customerEmail.js';
import { customerView } from '../_lib/customerView.js';
import { validEmail } from '../_lib/customerEmail.js';
import { esignSend, esignStatus } from '../_lib/esign.js';
import { awbList, chunks, findLoads, loadItems, loadsOf, withLoadsAndPay } from '../_lib/shipmentLoads.js';
import { branchMaterials, cartonLines, cleanCartons } from '../_lib/cartons.js';

// not "active" any more (same list as dashboard_summary's "closed")
const ACTIVE_CLOSED = ['DELIVERED', 'REVIEW_REQUESTED', 'REVIEWED', 'CANCELLED', 'RETURNED_TO_SHIPPER'];
const MAX_IMPORT = 10;   // Al-Farha calls per request (time limit)
const MAX_AWBS = 50;     // ticked shipments per request (the page asks again for more)
const MAX_CSV = 100;     // rows per CSV request
const CAN_DELETE = ['super_admin', 'head_office', 'branch_manager'];
const enc = encodeURIComponent;
const DELIVERED_DAYS = 30;   // the Delivered list keeps a shipment this long after delivery

// countries staff type in short; every other name is matched as it is typed
const COUNTRY_SHORT = { UAE: 'United Arab Emirates', KSA: 'Saudi Arabia', US: 'United States', USA: 'United States', AMERICA: 'United States', UK: 'United Kingdom', ENGLAND: 'United Kingdom' };

/** why what is left after a payment is given as a discount */
const restReason = (b) => discountReason(b.discount_reason) || 'Agreed when paying';
/** the words of a search in the shape a name or a docket is matched: "al jazeera" also finds "Al-Jazeera Cargo" */
const loose = (term) => term.split(/[\s.\-]+/).filter(Boolean).map(enc).join('*');
const plain = (v) => String(v || '').toUpperCase().replace(/[^\p{L}\p{N}]/gu, '');
/** why a search found this shipment: its agent's name or tracking number (last mile first), or nothing */
function viaAgent(b, term, boxes = []) {
    const t = plain(term), hit = (v) => t && plain(v).includes(t);
    const legs = [{ agent: b.delivery_agent, docket: b.delivery_docket }, { agent: b.fwd_agent, docket: b.fwd_docket },
        ...boxes.filter(p => p.booking_id === b.id).map(p => ({ agent: p.delivery_agent || b.delivery_agent, docket: p.delivery_docket, box: p.piece_no }))];
    const leg = legs.find(l => hit(l.docket)) || legs.find(l => hit(l.agent));
    return leg ? { agent: leg.agent || null, docket: leg.docket || null, ...(leg.box ? { box: leg.box } : {}) } : null;
}
class UserError extends Error {
    constructor(message, status = 400) { super(message); this.status = status; }
}

export default async function handler(req, res) {
    const session = await requireSession(req, res);
    if (!session) return;
    const rest = `${process.env.SUPABASE_URL}/rest/v1`;
    const isAdmin = ADMIN_ROLES.includes(session.role);
    const userName = session.employee?.full_name || session.user.email;

    // Delivered in the last DELIVERED_DAYS days. The delivery day is delivered_at (set by the proof of delivery)
    // or, when a shipment was only marked Delivered, the time of its newest delivered-stage tracking event.
    const recentlyDelivered = async (filters, cols, limit, keepId = false) => {
        const since = new Date(Date.now() - DELIVERED_DAYS * 864e5).toISOString();
        const [codes, done] = await Promise.all([
            fetch(`${rest}/statuses?stage=gte.8&is_exception=is.false&select=code`, { headers: serviceHeaders() }).then(r => (r.ok ? r.json() : [])),
            fetch(`${rest}/bookings?${filters.join('&')}&select=id,delivered_at,${cols}&order=booked_at.desc&limit=1000`, { headers: serviceHeaders() }).then(r => (r.ok ? r.json() : []))
        ]);
        if (!done.length) return [];
        const latest = new Map();
        if (codes.length) {
            const ev = await fetch(`${rest}/tracking_events?status_code=in.(${codes.map(c => enc(c.code)).join(',')})&event_at=gte.${enc(since)}&select=booking_id,event_at&order=event_at.desc&limit=5000`, { headers: serviceHeaders() })
                .then(r => (r.ok ? r.json() : []));
            for (const e of ev) if (!latest.has(e.booking_id)) latest.set(e.booking_id, e.event_at);
        }
        const out = [];
        for (const { id, delivered_at, ...b } of done) {
            const ms = Math.max(...[delivered_at, latest.get(id)].filter(Boolean).map(t => Date.parse(t)));
            if (ms >= Date.parse(since)) out.push({ ...(keepId ? { id } : {}), ...b, delivered_on: new Date(ms).toISOString() });
        }
        return out.sort((a, b) => (a.delivered_on < b.delivered_on ? 1 : -1)).slice(0, limit);
    };

    const findBooking = async (awb) => {
        const a = cleanOrderNo(awb);
        const r = await fetch(`${rest}/bookings?or=(awb.eq.${enc(a)},external_ref.eq.${enc(a)})&select=*&limit=1`, { headers: serviceHeaders() });
        const b = (r.ok ? await r.json() : [])[0];
        // the branch holding it, and the branch that booked it (after it goes outbound), both see and update it
        if (!b || (!isAdmin && b.branch_code !== session.branch && b.booked_branch !== session.branch)) throw new UserError(`Shipment ${a} not found.`, 404);
        return b;
    };
    const getRows = async (path) => { const r = await fetch(`${rest}/${path}`, { headers: serviceHeaders() }); if (!r.ok) throw new UserError('Could not load that. Try again.', 500); return r.json(); };
    // cartons inside an Al-Farha Online total: only that order's own invoice, and only the branch that billed it (its stock moves)
    const cartonInvoice = async (awb) => {
        const booking = await findBooking(awb);
        if (booking.source !== 'alfarhaonline') throw new UserError('Only Al-Farha Online orders have cartons inside the total.');
        const invoice = (await getRows(`invoices?awb=eq.${enc(booking.awb)}&status=neq.void&select=id,invoice_no,branch_code,currency,lines&order=issued_at.desc&limit=1`))[0] || null;
        if (invoice && !isAdmin && invoice.branch_code !== session.branch) throw new UserError('Only the branch that billed this order can change its cartons.', 403);
        return { booking, invoice };
    };
    const loadBranch = async (requested) => {
        const code = isAdmin ? requested : session.branch;
        if (!code) throw new UserError(isAdmin ? 'Choose the branch for this shipment.' : 'Your account has no branch assigned.');
        const r = await fetch(`${rest}/branches?branch_code=eq.${enc(code)}&select=branch_code,branch_name,branch_type,location,currency,tax_rate&limit=1`, { headers: serviceHeaders() });
        const branch = (r.ok ? await r.json() : [])[0];
        if (!branch) throw new UserError(`Branch ${code} does not exist.`);
        return branch;
    };
    const saveRow = async (row, intake) => {
        const r = await fetch(`${rest}/rpc/import_booking`, {
            method: 'POST',
            headers: serviceHeaders(),
            body: JSON.stringify({ p_row: row, p_user_id: session.user.id, p_user_name: userName, p_intake: intake })
        });
        const out = await r.json();
        if (!r.ok) throw new UserError(out.message || 'Could not save shipment.');
        return out;
    };
    // after an Al-Farha Online order is saved: the shipper ID (also on an order fetched again), and — when their API
    // reports a charge / payment — the invoice and the money received
    const afterFetch = async (awb, row, order, branch) => {
        if (row.shipper_id_no) await fetch(`${rest}/bookings?awb=eq.${enc(awb)}&shipper_id_no=is.null`, { method: 'PATCH', headers: { ...serviceHeaders(), Prefer: 'return=minimal' }, body: JSON.stringify({ shipper_id_no: row.shipper_id_no }) }).catch(() => {});
        if (!(+row.amount > 0)) return;
        const pay = alfarhaPayment(order || {});
        try {
            const money = await bookingMoney(awb);
            if (!money.invoice) await autoInvoice({ awb, branch, userName, fields: { ...row, payment_method: pay.status === 'paid' && pay.method ? pay.method : 'credit' } });
            if (pay.status === 'partial' && pay.paid > 0 && pay.method) {
                const now = await bookingMoney(awb);
                const due = Math.min(pay.paid - (now.invoice?.paid || 0), now.invoice?.balance || 0);
                if (due > 0) await bookingPayment({ booking: { ...row, awb }, branch, userName, amount: due, method: pay.method });
            }
        } catch (e) { console.error(`[alfarha] payment for ${awb}: ${e.message}`); }
    };
    // the order's boxes (weights) and each box's packed items → the booking's boxes and packing list. The packing list is
    // filled only when the shipment has none yet, so nothing staff typed is replaced.
    const applyOrderBoxes = async (awb, orderBox) => {
        const list = Array.isArray(orderBox) ? orderBox : [];
        if (!list.length) return;
        try {
            const b = (await (await fetch(`${rest}/bookings?awb=eq.${enc(awb)}&select=id,boxes`, { headers: serviceHeaders() })).json())[0];
            if (!b) return;
            const boxes = alfarhaBoxes({ order_box: list });
            if (!(Array.isArray(b.boxes) && b.boxes.length)) await fetch(`${rest}/bookings?id=eq.${b.id}`, { method: 'PATCH', headers: { ...serviceHeaders(), Prefer: 'return=minimal' }, body: JSON.stringify({ boxes }) });
            const has = await (await fetch(`${rest}/packing_items?booking_id=eq.${b.id}&select=id&limit=1`, { headers: serviceHeaders() })).json();
            if (Array.isArray(has) && has.length) return;
            const rows = [...list].sort((x, y) => (+x.box_num || 0) - (+y.box_num || 0)).flatMap((box, i) =>
                packedItems(box.o_box_packed_items).map(p => ({ booking_id: b.id, piece_no: Math.min(999, Math.max(1, +box.box_num || i + 1)), item: p.item, qty: Math.min(100000, Math.max(0.001, p.qty)), created_by_name: 'Al-Farha Online' })));
            if (rows.length) await fetch(`${rest}/packing_items`, { method: 'POST', headers: { ...serviceHeaders(), Prefer: 'return=minimal' }, body: JSON.stringify(rows.slice(0, 500)) });
        } catch (e) { console.error(`[alfarha] boxes for ${awb}: ${e.message}`); }
    };
    const existing = async (awb, ref) => {
        const ors = [`awb.eq.${enc(awb)}`, ref && `external_ref.eq.${enc(ref)}`].filter(Boolean).join(',');
        const r = await fetch(`${rest}/bookings?or=(${ors})&select=awb&limit=1`, { headers: serviceHeaders() });
        return (r.ok ? await r.json() : [])[0] || null;
    };
    const fetchOrder = async (integration, orderNo) => {
        try {
            return await callApi('alfarhaonline', 'getOrder', { orderNo }, integration);
        } catch (e) {
            throw new UserError(e.status === 200 || /HTTP 404/.test(e.message) ? `Order ${orderNo} not found in Al-Farha Online.` : e.message);
        }
    };
    const activeAlfarha = async () => {
        const integration = await loadIntegration('alfarhaonline');
        if (!integration || !integration.active) throw new UserError('Al-Farha Online is not active. Set it up in Integrations first.');
        return integration;
    };

    try {
        // ---------------- READ ----------------
        if (req.method === 'GET') {
            const q = req.query || {};
            if (q.customer_status) {
                const booking = await findBooking(q.customer_status);   // only shipments this person may open
                const view = await customerView(booking.awb);
                if (!view) throw new UserError('Shipment not found.', 404);
                delete view.review;
                return res.status(200).json(view);
            }
            if (q.esign) {
                const booking = await findBooking(q.esign);
                return res.status(200).json({ awb: booking.awb, esign: await esignStatus(booking) });
            }
            if (q.cartons) {
                const { invoice } = await cartonInvoice(q.cartons);
                return res.status(200).json({ invoice, materials: invoice ? await branchMaterials(getRows, invoice.branch_code) : [] });
            }
            if (q.print) {
                // to print a saved booking again: the booking, its invoice with the charge lines, the branch that booked it
                const found = await findBooking(q.print);
                const { raw, ...booking } = found;
                const one = async (path) => { const r = await fetch(`${rest}/${path}`, { headers: serviceHeaders() }); if (!r.ok) throw new UserError('Could not load the booking to print. Try again.', 500); return (await r.json())[0] || null; };
                const [invoice, branch] = await Promise.all([
                    one(`invoices?awb=eq.${enc(booking.awb)}&status=neq.void&select=invoice_no,issued_at,currency,lines,subtotal,tax,tax_rate,total,discount,created_by_name&order=issued_at.desc&limit=1`),
                    one(`branches?branch_code=eq.${enc(booking.booked_branch || booking.branch_code)}&select=branch_name,address,phone_number,currency,location,country&limit=1`)
                ]);
                return res.status(200).json({ booking, invoice, branch });
            }
            if (q.awbs) {
                // the shipments ticked in All shipments; one this person may not open is left out
                const awbs = [...new Set(String(q.awbs).split(',').map(cleanOrderNo).filter(Boolean))].slice(0, MAX_AWBS);
                if (!awbs.length) throw new UserError('Choose at least one shipment.');
                const print = q.for === 'print';
                const found = (await getRows(`bookings?awb=in.(${enc(awbs.map(a => `"${a.replace(/["\\]/g, '')}"`).join(','))})&select=${print ? '*' : 'awb,consignee,pieces,current_status,branch_code,booked_branch'}`))
                    .filter(b => isAdmin || b.branch_code === session.branch || b.booked_branch === session.branch)
                    .sort((a, b) => awbs.indexOf(a.awb) - awbs.indexOf(b.awb));
                if (!print) return res.status(200).json({ bookings: found });
                if (!found.length) return res.status(200).json({ items: [] });
                const [invoices, branches] = await Promise.all([
                    getRows(`invoices?awb=in.(${awbList(found.map(b => b.awb))})&status=neq.void&select=awb,invoice_no,issued_at,currency,lines,subtotal,tax,tax_rate,total,discount,created_by_name&order=issued_at.desc`),
                    getRows('branches?select=branch_code,branch_name,address,phone_number,currency,location,country')
                ]);
                const signed = new Map();
                if (q.sign) for (const part of chunks(found, 10)) await Promise.all(part.map(async b => signed.set(b.awb, await esignStatus(b).catch(() => null))));
                return res.status(200).json({ items: found.map(({ raw, ...booking }) => {
                    const { awb: billed, ...invoice } = invoices.find(i => i.awb === booking.awb) || {};   // the newest, as on its card
                    const { branch_code, ...branch } = branches.find(x => x.branch_code === (booking.booked_branch || booking.branch_code)) || {};
                    return { booking, invoice: billed ? invoice : null, branch: branch_code ? branch : null, ...(q.sign ? { esign: signed.get(booking.awb) || null } : {}) };
                }) });
            }
            if (q.awb) {
                const booking = await findBooking(q.awb);
                const [ev, watch, bx, loads, pk] = await Promise.all([
                    fetch(`${rest}/tracking_events?booking_id=eq.${booking.id}&select=status,status_code,location,remark,event_at,created_by_name,source,pieces&order=event_at.desc`, { headers: serviceHeaders() }),
                    fetch(`${rest}/shipment_watchers?booking_id=eq.${booking.id}&employee_id=eq.${enc(session.user.id)}&select=created_at`, { headers: serviceHeaders() }),
                    // each box: its own status and delivery agent (boxes of one shipment can move separately)
                    fetch(`${rest}/booking_pieces?booking_id=eq.${booking.id}&select=piece_no,weight,status_code,status,delivery_agent,delivery_docket,carrier_piece_id,updated_at&order=piece_no.asc`, { headers: serviceHeaders() }),
                    loadsOf(booking.id),
                    fetch(`${rest}/packing_items?booking_id=eq.${booking.id}&select=item,qty&order=piece_no.asc,id.asc`, { headers: serviceHeaders() })
                ]);
                return res.status(200).json({ booking, events: ev.ok ? await ev.json() : [], pieces: bx.ok ? await bx.json() : [], packed: pk.ok ? await pk.json() : [],
                    loads: loads && loads.map(l => ({ ...l, can_open: isAdmin || !l.origin_branch || l.origin_branch === session.branch })), can_delete: CAN_DELETE.includes(session.role), money: await bookingMoney(booking.awb).catch(() => null),
                    watching: watch.ok ? (await watch.json()).length > 0 : false });
            }
            const branch = isAdmin ? q.branch : session.branch;
            const filters = ['archived=is.false'];
            const ors = [];   // PostgREST takes one or=(…) per query: two of them go inside and=(…)
            if (branch) ors.push(`branch_code.eq.${enc(branch)},booked_branch.eq.${enc(branch)}`);   // held here, or booked here
            // All Shipments by category: how many shipments have each status
            if (q.view === 'counts') {
                const r = await fetch(`${rest}/rpc/shipment_status_counts`, { method: 'POST', headers: serviceHeaders(), body: JSON.stringify({ p_branch: branch || null }) });
                if (!r.ok) throw new UserError('Could not count the shipments. Try again.', 500);
                return res.status(200).json({ counts: Object.fromEntries((await r.json()).filter(x => x.code).map(x => [x.code, Number(x.count)])) });
            }
            // one status, or several with commas (a category)
            const wanted = String(q.status || '').split(',').map(x => x.trim()).filter(x => /^\w+$/.test(x));
            if (wanted.length) filters.push(wanted.length === 1 ? `current_status_code=eq.${enc(wanted[0])}` : `current_status_code=in.(${wanted.map(enc).join(',')})`);
            const extra = q.extra === '1';
            let words = '', boxHits = [];      // the words searched, and the single boxes whose own docket matched
            const dress = (list) => {
                if (!extra) return list;
                return withLoadsAndPay(list.map(({ fwd_agent, fwd_docket, delivery_agent, delivery_docket, ...b }) => {
                    const via = words ? viaAgent({ ...b, fwd_agent, fwd_docket, delivery_agent, delivery_docket }, words, boxHits) : null;
                    return via ? { ...b, via } : b;
                }));
            };
            const loadsHit = extra && q.q ? await findLoads(q.q) : [];
            const loadFilters = loadsHit.length ? [...filters, ...(ors.length ? [`or=(${ors[0]})`] : [])] : [];   // same branch and status, before the words typed
            if (q.q) {
                const term = String(q.q).replace(/[(),*%]/g, ' ').trim(); // keep PostgREST or-syntax intact
                if (term) {
                    // a phone number: match its digits (numbers are saved with or without +968 / spaces)
                    const digits = term.replace(/\D/g, '');
                    const phone = digits.length >= 6 ? `,shipper_phone.ilike.*${enc(digits.slice(-8))}*,consignee_phone.ilike.*${enc(digits.slice(-8))}*` : '';
                    // an agent's name or tracking number; a box that travels alone has its own number
                    let agent = '';
                    const like = extra ? loose(term) : '';
                    if (like) {
                        words = term;
                        if (/\d/.test(term) && plain(term).length >= 4) {
                            const r = await fetch(`${rest}/booking_pieces?delivery_docket=ilike.*${like}*&select=booking_id,piece_no,delivery_agent,delivery_docket&limit=100`, { headers: serviceHeaders() }).catch(() => null);
                            boxHits = r?.ok ? await r.json() : [];
                        }
                        const ids = [...new Set(boxHits.map(p => p.booking_id))];
                        agent = ['fwd_agent', 'delivery_agent', 'fwd_docket', 'delivery_docket'].map(c => `,${c}.ilike.*${like}*`).join('') + (ids.length ? `,id.in.(${ids.join(',')})` : '');
                    }
                    ors.push(`awb.ilike.*${enc(term)}*,consignee.ilike.*${enc(term)}*,shipper.ilike.*${enc(term)}*,dest_country.ilike.*${enc(COUNTRY_SHORT[term.toUpperCase().replace(/[.\s]/g, '')] || term)}*${phone}${agent}`);
                }
            }
            // view=active     still moving: not Delivered, under review, Cancelled or Returned to Shipper, and not yet in the last mile
            // view=lastmile   "Out for Delivery": a last-mile status (Assigned Delivery Agent, Out for Delivery, Ready for collection,
            //                 Partially Delivered); a shipment on hold stays in Active, under Issues
            // view=delivered  delivered in the last DELIVERED_DAYS days (search / status filter: leave view out)
            const view = ['active', 'lastmile', 'delivered'].includes(q.view) ? q.view : '';
            const sts = view === 'active' || view === 'lastmile'
                ? await fetch(`${rest}/statuses?select=code,stage,is_exception`, { headers: serviceHeaders() }).then(r => (r.ok ? r.json() : [])).catch(() => [])
                : [];
            const lastMile = sts.filter(x => x.stage === 7 && !x.is_exception).map(x => enc(x.code));
            if (view === 'active') {
                ors.push(`current_status_code.is.null,current_status_code.not.in.(${[...ACTIVE_CLOSED, ...lastMile].join(',')})`);
            } else if (view === 'lastmile') {
                filters.push(`current_status_code=in.(${lastMile.join(',') || 'OUT_FOR_DELIVERY'})`);
            } else if (view === 'delivered') {
                filters.push('current_stage=gte.8', 'current_status_code=neq.CANCELLED');
            }
            if (ors.length === 1) filters.push(`or=(${ors[0]})`);
            else if (ors.length) filters.push(`and=(${ors.map(o => `or(${o})`).join(',')})`);
            const limit = Math.min(200, parseInt(q.limit, 10) || 50);
            const cols = (extra && view !== 'delivered' ? 'id,' : '') + 'awb,branch_code,booked_branch,booked_at,shipper,shipper_phone,consignee,dest_city,dest_country,package_type,weight,pieces,current_status,current_status_code,current_stage,intake_mode,source' + (words ? ',fwd_agent,fwd_docket,delivery_agent,delivery_docket' : '');
            if (view === 'delivered') {
                return res.status(200).json({ bookings: await dress(await recentlyDelivered(filters, cols, limit, extra)) });
            }
            const counted = { ...serviceHeaders(), Prefer: 'count=exact' };
            const total = (r) => { const n = Number(String(r?.headers?.get?.('content-range') || '').split('/')[1]); return Number.isFinite(n) ? n : null; };
            if (view === 'active' || view === 'lastmile') {
                // the real totals (not just the rows sent), and the shipments with an issue, so the phone's
                // Active / Issues numbers match Home
                const exList = view === 'active' ? sts.filter(x => x.is_exception).map(x => enc(x.code)).join(',') : '';
                const [r, ir] = await Promise.all([
                    fetch(`${rest}/bookings?${filters.join('&')}&select=${cols}&order=booked_at.desc&limit=${limit}`, { headers: counted }),
                    exList ? fetch(`${rest}/bookings?${filters.join('&')}&current_status_code=in.(${exList})&select=${cols}&order=booked_at.desc&limit=${limit}`, { headers: counted }) : null
                ]);
                const issues = ir?.ok ? (await ir.json()).map(({ id, ...b }) => b) : [];
                return res.status(200).json({ bookings: await dress(r.ok ? await r.json() : []), total: total(r), issues, issues_total: ir ? (total(ir) ?? issues.length) : 0 });
            }
            const r = await fetch(`${rest}/bookings?${filters.join('&')}&select=${cols}&order=booked_at.desc&limit=${limit}`, { headers: extra ? counted : serviceHeaders() });
            const list = r.ok ? await r.json() : [];
            if (!loadsHit.length) return res.status(200).json({ bookings: await dress(list), ...(extra ? { total: total(r) } : {}) });
            // a load's number: its shipments first (also those past the usual limit), then anything else that matched
            const inside = await loadItems(loadsHit);
            const ids = [...new Set(inside.map(i => i.booking_id))];
            const found = (await Promise.all(chunks(ids).map(c => getRows(`bookings?${[...loadFilters, `id=in.(${c.join(',')})`].join('&')}&select=${cols}`)))).flat()
                .sort((a, b) => (a.booked_at < b.booked_at ? 1 : -1));
            const seen = new Set(found.map(b => b.id));
            // staff see a load when it left from their branch or carries one of their shipments
            const loads = loadsHit.map(l => ({ ...l, shipments: inside.filter(i => i.consolidation_id === l.id && seen.has(i.booking_id)).length, can_open: isAdmin || !l.origin_branch || l.origin_branch === session.branch }))
                .filter(l => l.shipments || l.can_open);
            return res.status(200).json({ loads, bookings: await dress([...found, ...list.filter(b => !seen.has(b.id))]) });
        }

        const body = req.body || {};

        // ---------------- PAYMENT (money received after booking: full or part; cash / card / bank) ----------------
        if (req.method === 'POST' && body.action === 'payment') {
            const booking = await findBooking(body.awb);
            const branch = await loadBranch(booking.branch_code);
            try {
                const out = await bookingPayment({ booking, branch, userName, amount: body.amount, method: body.method, reference: body.reference, charge: body.charge, account: body.pay_account, roundOff: body.round_off === true, roundOffBig: body.round_off_big === true, cardFee: body.card_fee_pct, discount: body.discount_rest === true ? restReason(body) : '' });
                return res.status(200).json({ success: true, ...out });
            } catch (e) { throw new UserError(e.message, e.status || 400); }
        }

        // ---------------- DISCOUNT (the balance, or part of it, also after a payment was recorded) ----------------
        if (req.method === 'POST' && body.action === 'discount') {
            const booking = await findBooking(body.awb);
            try { return res.status(200).json({ success: true, ...(await bookingDiscount({ awb: booking.awb, userName, amount: body.amount, reason: body.reason })) }); }
            catch (e) { throw new UserError(e.message, e.status || 400); }
        }

        // ---------------- CARTONS inside an Al-Farha Online total ----------------
        if (req.method === 'POST' && body.action === 'cartons') {
            let cartons;
            try { cartons = cleanCartons(body.cartons); } catch (e) { throw new UserError(e.message); }
            const { invoice } = await cartonInvoice(body.awb);
            if (!invoice) throw new UserError('This order has no invoice yet. Record its payment first.');
            const r = await fetch(`${rest}/rpc/invoice_set_cartons`, { method: 'POST', headers: serviceHeaders(), body: JSON.stringify({ p_invoice_id: invoice.id, p_lines: cartons, p_user_name: userName }) });
            const out = await r.json().catch(() => ({}));
            if (!r.ok) throw new UserError(out.message || 'Could not save the cartons.');
            return res.status(200).json({ success: true, ...out });
        }

        // ---------------- SIGN ONLINE (shipper not in the office) ----------------
        if (req.method === 'POST' && body.action === 'esign_send') {
            const booking = await findBooking(body.awb);
            try {
                const out = await esignSend(booking, userName);
                return res.status(200).json({ success: true, awb: booking.awb, ...out, esign: await esignStatus(booking) });
            } catch (e) { throw new UserError(e.message, e.status || 400); }
        }

        // ---------------- NOTIFY ME (each update of this shipment → my bell and phone alerts) ----------------
        if (req.method === 'POST' && body.action === 'watch') {
            const booking = await findBooking(body.awb);
            const on = body.on !== false;
            const r = on
                ? await fetch(`${rest}/shipment_watchers?on_conflict=employee_id,booking_id`, { method: 'POST', headers: { ...serviceHeaders(), Prefer: 'resolution=ignore-duplicates,return=minimal' }, body: JSON.stringify({ employee_id: session.user.id, booking_id: booking.id }) })
                : await fetch(`${rest}/shipment_watchers?employee_id=eq.${enc(session.user.id)}&booking_id=eq.${booking.id}`, { method: 'DELETE', headers: { ...serviceHeaders(), Prefer: 'return=minimal' } });
            if (!r.ok) throw new UserError('Could not save that. Try again.', 500);
            return res.status(200).json({ success: true, watching: on, awb: booking.awb });
        }

        // ---------------- PREVIEW (fetch, don't save) ----------------
        if (req.method === 'POST' && body.action === 'preview') {
            const orderNo = cleanOrderNo(body.order_no);
            if (!orderNo) throw new UserError('Enter an order number.');
            const branch = await loadBranch(body.branch);
            const integration = await activeAlfarha();
            const row = CONNECTORS.alfarhaonline.toBooking(await fetchOrder(integration, orderNo), orderNo, branch);
            const dup = await existing(row.awb, row.external_ref);
            return res.status(200).json({ row, exists: dup ? dup.awb : null });
        }

        // ---------------- CREATE ONE (manual, or reviewed Al-Farha order) ----------------
        if (req.method === 'POST' && body.action === 'create') {
            const { fields, errors } = cleanFields(body.fields || {});
            if (errors.length) throw new UserError(errors.join(' '));
            if (!fields.shipper || !fields.consignee) throw new UserError('Shipper and consignee are required.');
            const branch = await loadBranch(body.branch);
            const fromApi = body.source === 'alfarhaonline';
            // the shipper ID of a reviewed Al-Farha Online order comes from the order itself
            if (fromApi && !fields.shipper_id_no && body.raw && typeof body.raw === 'object') {
                const id = String(body.raw.sender_id ?? '').trim();
                if (id && !/^0+$/.test(id)) fields.shipper_id_no = id.slice(0, 40);
            }
            // …and its items (order_item) as the contents, when staff left them empty
            if (fromApi && !fields.contents && body.raw && typeof body.raw === 'object') fields.contents = alfarhaItems(body.raw) || undefined;

            // cartons sold with the order, picked by staff: checked before anything is saved
            let orderLines = null;
            if (fromApi) {
                try {
                    const cartons = cleanCartons(body.cartons);
                    if (cartons.length) {
                        const names = Object.fromEntries((await branchMaterials(getRows, branch.branch_code)).map(m => [m.product_id, m.name]));
                        const kg = fields.chargeable_weight || fields.weight;
                        const split = cartonLines({ amount: fields.amount, cartons, extra: body.cartons_extra === true, names,
                            freight: `Freight ${cleanOrderNo(body.awb)}${fields.dest_country ? ' to ' + fields.dest_country : ''}${kg ? ` · ${kg} kg` : ''}` });
                        orderLines = split.lines;
                        fields.amount = split.total;
                    }
                } catch (e) { throw new UserError(e.message, e.status || 400); }
            }

            // the boxes and their packed items as edited on the review form ([{ box_num, weight, packed }]), else the order's own
            const orderBoxes = fromApi && Array.isArray(body.box_items) && body.box_items.length
                ? body.box_items.slice(0, 100).map((b, i) => ({ box_num: i + 1, o_box_weight: b?.weight ?? null, o_box_packed_items: String(b?.packed ?? '').slice(0, 1000) || null }))
                : fromApi && Array.isArray(body.raw?.order_box) ? body.raw.order_box : [];
            // Full booking form: reference D B C NNNNNN generated in the database (imports keep their own number).
            let awb = cleanOrderNo(body.awb);
            if (body.auto_ref && !fromApi) {
                if (!fields.dest_country_code) throw new UserError('Choose the destination country.');
                if (!fields.cargo_type_code) throw new UserError('Choose the cargo type.');
                const r = await fetch(`${rest}/rpc/next_booking_ref`, {
                    method: 'POST',
                    headers: serviceHeaders(),
                    body: JSON.stringify({ p_branch_code: branch.branch_code, p_country_code: fields.dest_country_code, p_cargo_code: fields.cargo_type_code })
                });
                const out = await r.json();
                if (!r.ok) throw new UserError(out.message || 'Could not create the booking reference.');
                awb = out;
            }
            if (!awb || awb.length > 40) throw new UserError('Booking ID / AWB is required (max 40 characters).');
            const ref = fromApi ? cleanOrderNo(body.external_ref) || awb : null;
            const dup = await existing(awb, ref);
            if (dup) throw new UserError(`Shipment ${dup.awb} already exists — open it to edit instead.`, 409);
            const out = await saveRow({
                ...fields, awb, external_ref: ref, branch_code: branch.branch_code,
                origin_city: fields.origin_city || branch.location || branch.branch_name,
                source: fromApi ? 'alfarhaonline' : 'manual',
                raw: fromApi && body.raw && typeof body.raw === 'object' ? body.raw : null,
                // a reviewed Al-Farha Online order: the boxes as staff checked them on the review form, else as their API sent them
                boxes: fields.boxes || (fromApi && orderBoxes.length ? alfarhaBoxes({ order_box: orderBoxes }) : undefined)
            }, fields.intake_mode);
            if (fromApi) await applyOrderBoxes(out.awb || awb, orderBoxes);
            // the save function does not take the service type either; on its own, so nothing else is lost with it
            if (fields.service_type) await fetch(`${rest}/bookings?awb=eq.${enc(out.awb || awb)}`, { method: 'PATCH', headers: { ...serviceHeaders(), Prefer: 'return=minimal' }, body: JSON.stringify({ service_type: fields.service_type }) }).catch(() => {});
            // contact details the save function does not take: set them on the new shipment
            const extra = Object.fromEntries(['shipper_whatsapp', 'receiver_id_no', 'receiver_state', 'receiver_district'].filter(k => fields[k]).map(k => [k, fields[k]]));
            if (Object.keys(extra).length) await fetch(`${rest}/bookings?awb=eq.${enc(out.awb || awb)}`, { method: 'PATCH', headers: { ...serviceHeaders(), Prefer: 'return=minimal' }, body: JSON.stringify(extra) }).catch(() => {});
            // Counter bookings with a charge get an invoice (+ receipt when paid now). Imports are paid online.
            // receiver address parts → the customer's saved receivers (to refill the form next time)
            if (body.receiver_parts && typeof body.receiver_parts === 'object') {
                const parts = Object.fromEntries(Object.entries(body.receiver_parts).slice(0, 12).map(([k, v]) => [String(k).slice(0, 20), String(v ?? '').slice(0, 200)]));
                await fetch(`${rest}/bookings?awb=eq.${enc(out.awb || awb)}`, { method: 'PATCH', headers: serviceHeaders(), body: JSON.stringify({ receiver_parts: parts }) }).catch(() => {});
            }
            // Payment: paid in full (as before) / part paid (amount) / not paid yet — usually paid after the booking is
            // printed and approved, then recorded with "Record payment". Al-Farha Online orders get an invoice too.
            // an Al-Farha Online order: its payment as their API reports it (not sent today → not paid yet)
            // staff said on the form whether it is paid: that counts, not what the order says
            const asked = ['full', 'partial', 'unpaid'].includes(body.pay_status);
            const apiPay = fromApi && !asked ? alfarhaPayment(body.raw && typeof body.raw === 'object' ? body.raw : {}) : null;
            const payStatus = asked ? body.pay_status
                : apiPay ? ({ paid: 'full', partial: 'partial' }[apiPay.status] || 'unpaid')
                : (['cash', 'card', 'bank_transfer'].includes(fields.payment_method) ? 'full' : 'unpaid');
            const method = apiPay?.method || fields.payment_method;
            if (apiPay && payStatus === 'partial' && !(+body.paid_amount > 0)) body.paid_amount = apiPay.paid;
            // card / transfer paid in full at the counter: the bank chosen on the form (Al-Farha Online: the old lines)
            let payAccount = null;
            if (payStatus === 'full' && (!fromApi || asked) && ['card', 'bank_transfer', 'bank'].includes(method)) {
                try { payAccount = pickPayAccount(await receiveAccounts(branch.branch_code), method, body.pay_account, false); } catch { payAccount = null; }
            }
            const acc = await autoInvoice({ awb: out.awb || awb, branch, userName, lines: fromApi ? orderLines || undefined : body.charge_lines,
                fields: { ...fields, pay_account: payAccount, card_fee_pct: fromApi && !asked ? null : body.card_fee_pct, payment_method: payStatus === 'full' ? method : (['credit', 'pay_on_delivery'].includes(method) ? method : 'credit') } });
            let payment_error = null;
            if (acc.invoice && payStatus === 'partial') {
                try { await bookingPayment({ booking: { ...fields, awb: out.awb || awb }, branch, userName, amount: body.paid_amount, method, account: body.pay_account, required: !fromApi || asked, cardFee: fromApi && !asked ? null : body.card_fee_pct, discount: asked && body.discount_rest === true ? restReason(body) : '' }); }
                catch (e) { payment_error = e.message; }
            }
            await saveSenderEmail(out.awb || awb, body.shipper_email);
            await customerUpdates([out.awb || awb]);   // "booked" email when switched on
            return res.status(200).json({ ...out, invoice: acc.invoice || null, invoice_error: acc.error || null, payment_error, money: await bookingMoney(out.awb || awb).catch(() => null) });
        }

        // ---------------- CREATE MANY (CSV, after review) ----------------
        if (req.method === 'POST' && body.action === 'create_many') {
            const rows = Array.isArray(body.rows) ? body.rows : [];
            if (!rows.length) throw new UserError('No rows to save.');
            if (rows.length > MAX_CSV) throw new UserError(`At most ${MAX_CSV} rows per upload.`);
            const branch = await loadBranch(body.branch);
            const results = [];
            for (const input of rows) {
                const awb = cleanOrderNo(input.awb);
                try {
                    if (!awb) throw new UserError('Missing Booking ID.');
                    const { fields, errors } = cleanFields(input);
                    if (errors.length) throw new UserError(errors.join(' '));
                    if (await existing(awb)) throw new UserError('Already exists.');
                    const out = await saveRow({ ...fields, awb, branch_code: branch.branch_code, origin_city: fields.origin_city || branch.location, source: 'manual' }, fields.intake_mode);
                    results.push({ awb, result: out.result });
                } catch (e) {
                    results.push({ awb: awb || '—', result: 'error', error: e.message });
                }
            }
            return res.status(200).json({ results });
        }

        // ---------------- BULK IMPORT FROM AL-FARHA (no review) ----------------
        if (req.method === 'POST' && body.action === 'import') {
            const orderNos = [...new Set((Array.isArray(body.order_nos) ? body.order_nos : []).map(cleanOrderNo).filter(Boolean))];
            if (!orderNos.length) throw new UserError('Scan or enter at least one order number.');
            if (orderNos.length > MAX_IMPORT) throw new UserError(`Import at most ${MAX_IMPORT} orders per request.`);
            const branch = await loadBranch(body.branch);
            const integration = await activeAlfarha();
            const intake = body.intake_mode === 'pickup' ? 'pickup' : 'drop_off';
            const results = [];
            let apiError = null;
            for (const orderNo of orderNos) {
                try {
                    const resp = await fetchOrder(integration, orderNo);
                    const row = CONNECTORS.alfarhaonline.toBooking(resp, orderNo, branch);
                    const out = await saveRow(row, intake);
                    await afterFetch(out.awb || row.awb, row, resp?.data?.[0], branch);
                    await applyOrderBoxes(out.awb || row.awb, resp?.order_box);
                    results.push({ order_no: orderNo, ...out, consignee: row.consignee, dest_country: row.dest_country, weight: row.weight, pieces: row.pieces });
                } catch (e) {
                    apiError = e.message;
                    results.push({ order_no: orderNo, result: 'error', error: e.message });
                }
            }
            const anyOk = results.some(r => r.result !== 'error');
            await fetch(`${rest}/integrations?id=eq.${integration.id}`, {
                method: 'PATCH',
                headers: { ...serviceHeaders(), Prefer: 'return=minimal' },
                body: JSON.stringify({ last_sync_at: new Date().toISOString(), last_status: anyOk ? 'ok' : 'error', last_error: anyOk ? null : apiError })
            });
            return res.status(200).json({ results });
        }

        // ---------------- EDIT ----------------
        if (req.method === 'PATCH') {
            const b = await findBooking(body.awb);
            const { fields, errors } = cleanFields(body.fields || {});
            if (errors.length) throw new UserError(errors.join(' '));
            if ('shipper' in fields && !fields.shipper) throw new UserError('Shipper cannot be empty.');
            if ('consignee' in fields && !fields.consignee) throw new UserError('Consignee cannot be empty.');
            if (isAdmin && body.branch_code && body.branch_code !== b.branch_code) {
                const br = await loadBranch(body.branch_code);
                if (br.branch_type && br.branch_type !== 'branch') throw new UserError('A shipment belongs to a branch, not to the warehouse or Main Office.');
                // a booking moved by an admin now belongs to that branch (its boxes follow; costs and revenue go there)
                fields.branch_code = br.branch_code;
                fields.booked_branch = br.branch_code;
            }

            const norm = (v) => (v != null && typeof v === 'object' ? JSON.stringify(v) : String(v ?? ''));
            const changed = Object.keys(fields).filter(k => norm(fields[k]) !== norm(b[k]));
            if (!changed.length) return res.status(200).json({ success: true, changed: [] });
            const patch = Object.fromEntries(changed.map(k => [k, fields[k]]));
            patch.updated_at = new Date().toISOString();
            const r = await fetch(`${rest}/bookings?id=eq.${b.id}`, { method: 'PATCH', headers: { ...serviceHeaders(), Prefer: 'return=minimal' }, body: JSON.stringify(patch) });
            if (!r.ok) throw new UserError('Could not save changes.');

            const label = (k) => k.replace(/_/g, ' ');
            const show = (v) => (v == null ? "—" : typeof v === "object" ? `${Array.isArray(v) ? v.length + " box(es)" : "updated"}` : v);
            const remark = changed.map(k => `${label(k)}: ${show(b[k])} → ${show(fields[k])}`).join("; ").slice(0, 900);
            await fetch(`${rest}/tracking_events`, {
                method: 'POST',
                headers: { ...serviceHeaders(), Prefer: 'return=minimal' },
                body: JSON.stringify({ booking_id: b.id, status: 'Details updated', remark, created_by: session.user.id, created_by_name: userName, branch_code: session.branch || b.branch_code, source: 'manual' })
            });
            return res.status(200).json({ success: true, changed });
        }

        // ---------------- DELETE ----------------
        if (req.method === 'DELETE') {
            if (!CAN_DELETE.includes(session.role)) throw new UserError('Only managers and admins can delete shipments. Cancel it instead.', 403);
            const b = await findBooking((req.query || {}).awb);
            const r = await fetch(`${rest}/bookings?id=eq.${b.id}`, { method: 'DELETE', headers: { ...serviceHeaders(), Prefer: 'return=minimal' } });
            if (!r.ok) throw new UserError('Could not delete — it may be part of a consolidation.');
            return res.status(200).json({ success: true, deleted: b.awb });
        }

        return res.status(405).json({ error: 'Method not allowed' });
    } catch (e) {
        if (e instanceof UserError) return res.status(e.status).json({ error: e.message });
        return res.status(500).json({ error: 'Internal server error.' });
    }
}

/** the sender's email (for update emails): on the shipment, and on the customer when they have none or a new one */
async function saveSenderEmail(awb, email) {
    const e = String(email || '').trim().toLowerCase();
    if (!awb || !validEmail(e)) return;
    const rest = `${process.env.SUPABASE_URL}/rest/v1`;
    try {
        const r = await fetch(`${rest}/bookings?awb=eq.${encodeURIComponent(awb)}&select=customer_id`, { method: 'PATCH', headers: { ...serviceHeaders(), Prefer: 'return=representation' }, body: JSON.stringify({ shipper_email: e }) });
        const cid = (r.ok ? await r.json() : [])[0]?.customer_id;
        if (cid) await fetch(`${rest}/customers?id=eq.${cid}`, { method: 'PATCH', headers: { ...serviceHeaders(), Prefer: 'return=minimal' }, body: JSON.stringify({ email: e }) });
    } catch (err) { console.error('[bookings] sender email:', err.message); }
}
