// File: api/_routes/consolidation.js — MAWB / bag consolidation.
//   GET                     consolidations (open first, last 90 days) with piece / weight totals
//   GET ?id=N  or  ?mawb=X  one consolidation with its shipments
//   POST { action:'create', mawb, mode:'air'|'sea'|'road', kind:'mawb'|'bag'|'container'|'truck', carrier?, flight_no?, departure_date?, dest_country?, notes?, origin_branch? (admins),
//          container_size?, seal_no?, vessel?, voyage?, bl_no?, eta? }   (container: mawb = container no.)
//   POST { action:'add', id, awbs, pieces?: { AWB: [1,2] } }
//   POST { action:'add', id, awbs }      POST { action:'remove', id, awb }
//   POST { action:'close' | 'reopen', id }
//   POST { action:'boxes', id, box_start, renumber? }   box numbers: where they start (401, D1, A-001…); renumber = start again
//   GET  ?view=plan_options                       head office: branches + destinations with stock waiting
//   GET  ?view=plan&max_kg=399&dest=India&branches=A,B   head office: the load plan (first come first go, AWBs never split)
//   GET  ?view=match&awbs=A,B                    country and cargo type of these shipments, to compare with a load before adding
//   create / add / remove also take care of the box numbers (box_start on create)
// Status for everything inside: the page sends the AWB list to /api/status (same rules as Scan & Update).
import { packingSummaries } from './packing.js';
import { planLoad, compactLabels } from '../_lib/loadPlan.js';
import { requireSession, serviceHeaders, ADMIN_ROLES } from '../_lib/auth.js';
import { cleanMawb, findLoad } from '../_lib/loadAccess.js';
import { cleanOrderNo } from '../_lib/booking-map.js';
import { cargoOf } from '../_lib/cargoType.js';
import { canOperations, operationsOf, pinAction } from '../_lib/pin.js';

const enc = encodeURIComponent;
const MAX = 300;
class UserError extends Error {}

export default async function handler(req, res) {
    const session = await requireSession(req, res);
    if (!session) return;
    const rest = `${process.env.SUPABASE_URL}/rest/v1`;
    // head office, or Operations staff who unlocked with their PIN: loads for every branch
    const opsStaff = !ADMIN_ROLES.includes(session.role) && canOperations(session);
    const isAdmin = ADMIN_ROLES.includes(session.role) || (opsStaff && operationsOf(session, req));
    const userName = session.employee?.full_name || session.user.email;
    const branch = session.branch || 'HQ';
    const get = async (path) => { const r = await fetch(`${rest}/${path}`, { headers: serviceHeaders() }); return r.ok ? r.json() : []; };
    const rpc = async (fn, body) => {
        const r = await fetch(`${rest}/rpc/${fn}`, { method: 'POST', headers: serviceHeaders(), body: JSON.stringify(body) });
        const out = await r.json().catch(() => ({}));
        if (!r.ok) throw new UserError(out.message || `${fn} failed.`);
        return out;
    };
    const load = async (id) => {
        const c = (await get(`consolidations?id=eq.${enc(id)}&select=*`))[0];
        if (!c) throw new UserError('Consolidation not found.');
        if (!isAdmin && c.origin_branch && c.origin_branch !== session.branch) throw new UserError('This consolidation belongs to another branch.');
        return c;
    };
    const scope = isAdmin ? '' : `&origin_branch=eq.${enc(session.branch || '-')}`;
    const cleanStart = (v) => { const x = String(v ?? '').trim().toUpperCase(); if (!x) return null; if (!/^[A-Z0-9-]{1,12}$/.test(x)) throw new UserError('Box numbers start: letters, numbers and dashes, e.g. 401 or D1.'); return x; };
    const numberBoxes = (id, renumber = false) => rpc('consolidation_number_boxes', { p_id: Number(id), p_renumber: renumber });
    // the load planner's stock: boxes waiting at these branches for that destination
    const candidates = (branches, dest) => rpc('load_candidates', { p_branches: branches?.length ? branches : null, p_dest: dest || null });

    try {
        if (req.method === 'GET') {
            const q = { ...(req.query || {}) };
            if (q.view === 'ops_status') {
                const e = session.employee || {};
                return res.status(200).json({ is_operations: opsStaff, unlocked: Boolean(opsStaff && isAdmin), has_pin: Boolean(e.wh_pin_hash),
                    locked_until: e.wh_pin_locked_until && new Date(e.wh_pin_locked_until) > new Date() ? e.wh_pin_locked_until : null });
            }
            if (q.view === 'match') {
                const awbs = [...new Set(String(q.awbs || '').split(',').map(cleanOrderNo).filter(Boolean))].slice(0, MAX);
                if (!awbs.length) return res.status(200).json({ bookings: [] });
                const [types, found] = await Promise.all([get('cargo_types?select=code,name'), get(`bookings?awb=in.(${enc(awbs.map(a => `"${a.replace(/"/g, '')}"`).join(','))})&select=awb,dest_country,cargo_type_code,package_type`)]);
                return res.status(200).json({ bookings: found.map(b => ({ awb: b.awb, dest_country: b.dest_country || null, cargo: cargoOf(b, types) })) });
            }
            if (q.view === 'plan_options' || q.view === 'plan') {
                if (!isAdmin) throw new UserError('The load planner is for head office.');
                const branches = String(q.branches || '').split(',').map(x => x.trim().toUpperCase()).filter(x => /^[A-Z0-9-]{2,20}$/.test(x));
                if (q.view === 'plan_options') {
                    const [all, stock] = await Promise.all([get('branches?status=neq.Dismissed&select=branch_code,branch_name,branch_type&order=branch_name'), candidates(null, null)]);
                    const dests = {};
                    for (const c of stock) { const d = (dests[c.dest_country || '—'] ||= { dest: c.dest_country || '—', shipments: 0, kg: 0 }); d.shipments++; d.kg = Math.round((d.kg + +c.weight) * 100) / 100; }
                    const per = {};
                    for (const c of stock) for (const b of c.at_branches || []) per[b] = (per[b] || 0) + 1;
                    return res.status(200).json({ branches: all.map(b => ({ ...b, shipments: per[b.branch_code] || 0 })), destinations: Object.values(dests).sort((a, b) => b.kg - a.kg) });
                }
                const dest = String(q.dest || '').trim();
                if (!dest) throw new UserError('Choose the destination.');
                return res.status(200).json({ dest, branches, ...planLoad(await candidates(branches, dest), q.max_kg) });
            }
            // Update status, any branch: what is in this load, nothing more (no costs, senders or phone numbers)
            if (q.for === 'status') {
                const hit = await findLoad(get, q.mawb);
                if (!hit) throw new UserError(`No consolidation with MAWB ${cleanMawb(q.mawb)}.`, 404);
                const inIt = await get(`consolidation_items?consolidation_id=eq.${enc(hit.id)}&select=pieces,bookings(awb,consignee,dest_city,current_status,pieces,booking_pieces(piece_no))&order=added_at`);
                return res.status(200).json({ consolidation: { mawb: hit.mawb }, items: inIt.filter(i => i.bookings).map(({ pieces, bookings: { booking_pieces: bx = [], pieces: n, ...bk } }) => ({ ...bk, boxes_in: pieces?.length ? pieces : null, boxes_total: bx.length || Number(n) || 1 })) });
            }
            // ?mawb=… opens the same as ?id= (newest with that MAWB); typographic dashes count as "-"
            if (!q.id && q.mawb) {
                const m = String(q.mawb).replace(/[‐-―−]/g, '-').replace(/[*,()"]/g, '').trim();
                const hit = (await get(`consolidations?mawb=ilike.${enc(m)}${scope}&select=id&order=created_at.desc&limit=1`))[0];
                if (!hit) throw new UserError(`No consolidation with MAWB ${m}.`, 404);
                q.id = String(hit.id);
            }
            if (q.id) {
                const c = await load(q.id);
                const [items, costs, alloc, shares, names] = await Promise.all([
                    get(`consolidation_items?consolidation_id=eq.${enc(q.id)}&select=added_at,pieces,bookings(id,awb,shipper,consignee,dest_city,dest_country,pieces,weight,chargeable_weight,current_status,current_status_code,branch_code,shipper_phone,shipper_id_no,shipper_whatsapp,consignee_phone,receiver_whatsapp,receiver_state,receiver_district,receiver_id_no,consignee_address,receiver_parts,origin_city,package_type,contents,declared_value,booked_at,cargo_type_code,booking_pieces(piece_no,weight,l,w,h,status))&order=added_at.asc`),
                    get(`cost_bills?consolidation_id=eq.${enc(q.id)}&status=neq.void&select=id,bill_no,branch_code,cost_type,description,currency,amount,paid,status,bill_ref,bill_date,split,suppliers(name),cost_bill_shares(branch_code,amount)&order=id`),
                    fetch(`${rest}/rpc/consolidation_allocation`, { method: 'POST', headers: serviceHeaders(), body: JSON.stringify({ p_id: Number(q.id) }) }).then(r => r.ok ? r.json() : []),
                    // how a bill on this consolidation is shared between the branches that booked its shipments
                    fetch(`${rest}/rpc/consolidation_branch_shares`, { method: 'POST', headers: serviceHeaders(), body: JSON.stringify({ p_id: Number(q.id) }) }).then(r => r.ok ? r.json() : []),
                    get('branches?select=branch_code,branch_name,branch_type')
                ]);
                // expenses shared to this load (Add expense → MAWB / load) count with its bills
                const linked = (await get(`expense_links?consolidation_id=eq.${enc(q.id)}&select=id,currency,amount,expenses(expense_no,branch_code,account_code,paid_to,reference,expense_date,void,accounts(name))`))
                    .filter(l => l.expenses && !l.expenses.void)
                    .map(l => ({ bill_no: l.expenses.expense_no, branch_code: l.expenses.branch_code, cost_type: l.expenses.accounts?.name || l.expenses.account_code, description: l.expenses.paid_to || null, bill_ref: l.expenses.reference || null,
                        bill_date: l.expenses.expense_date, currency: l.currency, amount: l.amount, paid: l.amount, status: 'paid', expense: true }));
                costs.push(...linked);
                const nm = Object.fromEntries(names.map(x => [x.branch_code, x.branch_name]));
                const packing = await packingSummaries(items.map(i => i.bookings?.id).filter(Boolean), Object.fromEntries(items.filter(i => i.bookings?.id).map(i => [i.bookings.id, i.pieces]))).catch(() => ({}));
                const labels = await get(`consolidation_boxes?consolidation_id=eq.${enc(q.id)}&select=booking_id,piece_no,label,seq&order=seq.asc`);
                const labelOf = (bid, n) => labels.find(l => l.booking_id === bid && l.piece_no === n)?.label || null;
                return res.status(200).json({
                    // main_office: its costs are Main Office bills, entered (with the PIN) on the Main Office page
                    consolidation: { ...c, origin_name: nm[c.origin_branch] || c.origin_branch, main_office: names.some(x => x.branch_code === c.origin_branch && x.branch_type === 'main_office'), box_range: labels.length ? compactLabels(labels.map(l => l.label)) : null, boxes_numbered: labels.length }, costs, allocation: alloc,
                    branch_shares: shares.map(s => ({ branch: s.branch_code, name: nm[s.branch_code] || s.branch_code, share: +s.share })),
                    items: items.map(i => {
                        const boxes = (i.bookings.booking_pieces || []).sort((a, b) => a.piece_no - b.piece_no);
                        const inside = i.pieces ? boxes.filter(x => i.pieces.includes(x.piece_no)) : boxes;
                        const { booking_pieces, id: bookingId, ...bk } = i.bookings;
                        const mine = inside.map(x => labelOf(bookingId, x.piece_no)).filter(Boolean);
                        return { ...bk, packing: packing[bookingId] || null, box_labels: mine.length ? compactLabels(mine) : null, added_at: i.added_at, boxes_in: i.pieces, boxes_total: boxes.length,
                                 boxes: boxes.map(x => ({ ...x, label: labelOf(bookingId, x.piece_no) })),
                                 in_pieces: inside.length, in_weight: Math.round(inside.reduce((s, x) => s + (+x.weight || 0), 0) * 100) / 100 };
                    })
                });
            }
            const since = new Date(Date.now() - 90 * 864e5).toISOString();
            const list = await get(`consolidations?or=(closed.is.false,created_at.gte.${enc(since)})${scope}&select=*,consolidation_items(bookings(pieces,weight))&order=closed.asc,created_at.desc&limit=100`);
            // admins choose the branch a new load leaves from
            const branches = isAdmin ? await get('branches?select=branch_code,branch_name,branch_type,status&order=branch_name') : [];
            return res.status(200).json({
                branches: branches.filter(x => x.status !== 'Dismissed').map(x => ({ code: x.branch_code, name: x.branch_name, main_office: x.branch_type === 'main_office' })),
                consolidations: list.map(({ consolidation_items: items = [], ...c }) => ({
                    ...c,
                    shipments: items.length,
                    pieces: items.reduce((s, i) => s + (+i.bookings?.pieces || 0), 0),
                    weight: Math.round(items.reduce((s, i) => s + (+i.bookings?.weight || 0), 0) * 100) / 100
                }))
            });
        }
        if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
        const b = req.body || {};
        // Operations staff: set / unlock their PIN (the same personal PIN as warehouse / Main Office) → 30-minute token
        if (b.action === 'ops_set_pin' || b.action === 'ops_unlock') {
            if (!opsStaff) throw new UserError('Only Operations staff use this.');
            const e = session.employee || {};
            const patchEmp = (id, body) => fetch(`${rest}/employees?id=eq.${enc(id)}`, { method: 'PATCH', headers: serviceHeaders(), body: JSON.stringify(body) });
            try { return res.status(200).json({ success: true, ...(await pinAction({ ...b, action: b.action === 'ops_set_pin' ? 'set_pin' : 'unlock' }, { ...e, id: e.id || session.user.id }, patchEmp, 'OPS')) }); }
            catch (err) { return res.status(err.status || 400).json({ error: err.message }); }
        }

        if (b.action === 'create') {
            const mawb = String(b.mawb || '').trim().toUpperCase().replace(/\s+/g, '');
            if (!/^[A-Z0-9-]{3,30}$/.test(mawb)) throw new UserError('Enter the MAWB / bag number (letters, numbers, dashes).');
            const kind = ['bag', 'container', 'truck'].includes(b.kind) ? b.kind : 'mawb';
            // how it travels; each way allows its own load type (a bag goes any way)
            const mode = ['air', 'sea', 'road'].includes(b.mode) ? b.mode : kind === 'container' ? 'sea' : kind === 'truck' ? 'road' : 'air';
            const fits = { air: ['mawb', 'bag'], sea: ['container', 'bag'], road: ['truck', 'bag'] }[mode];
            if (!fits.includes(kind)) throw new UserError(`A ${kind === 'mawb' ? 'MAWB' : kind} cannot go by ${mode}.`);
            if (kind === 'mawb' && /^\d{3}-?\d{8}$/.test(mawb)) {
                // IATA check digit: last digit = first 7 digits of the serial mod 7
                const serial = mawb.replace('-', '').slice(3);
                if (+serial.slice(0, 7) % 7 !== +serial[7]) throw new UserError(`MAWB ${mawb} fails the check digit — please re-check the number.`);
            }
            // the branch the load leaves from: an admin's choice, else the user's own branch; an account whose branch is not a
            // real branch (e.g. a super admin set to "Global") gets the Main Office, so the load's costs have a branch to go to
            const known = await get('branches?select=branch_code,branch_type');
            const real = (code) => known.some(x => x.branch_code === code);
            let origin = branch;
            if (isAdmin && b.origin_branch) {
                origin = String(b.origin_branch).trim().toUpperCase();
                if (!real(origin)) throw new UserError('Choose the branch the load leaves from.');
            } else if (!real(origin)) origin = known.find(x => x.branch_type === 'main_office')?.branch_code || origin;
            const r = await fetch(`${rest}/consolidations`, {
                method: 'POST', headers: { ...serviceHeaders(), Prefer: 'return=representation' },
                body: JSON.stringify({
                    mawb, kind, mode, origin_branch: origin, carrier: b.carrier || null, flight_no: b.flight_no || null,
                    departure_date: b.departure_date || null, dest_country: b.dest_country || null, notes: b.notes || null,
                    container_size: kind === 'container' ? String(b.container_size || '').slice(0, 10) || null : null,
                    seal_no: b.seal_no || null, vessel: b.vessel || null, voyage: b.voyage || null, bl_no: b.bl_no || null, eta: b.eta || null,
                    box_start: cleanStart(b.box_start),
                    created_by: session.user.id, created_by_name: userName
                })
            });
            const out = await r.json().catch(() => ({}));
            if (!r.ok) throw new UserError(/duplicate|unique/i.test(out.message || '') ? `${mawb} already exists.` : out.message || 'Could not create.');
            return res.status(200).json({ success: true, consolidation: out[0] });
        }

        const c = await load(b.id);
        if (b.action === 'add') {
            const awbs = [...new Set((Array.isArray(b.awbs) ? b.awbs : []).map(cleanOrderNo).filter(Boolean))];
            if (!awbs.length) throw new UserError('Scan at least one shipment.');
            if (awbs.length > MAX) throw new UserError(`At most ${MAX} shipments at a time.`);
            if (!isAdmin) {
                const list = awbs.map(a => `"${a.replace(/"/g, '')}"`).join(',');
                const found = await get(`bookings?awb=in.(${enc(list)})&select=awb,branch_code`);
                const other = found.filter(f => f.branch_code !== session.branch).map(f => f.awb);
                if (other.length) throw new UserError(`Held by another branch: ${other.slice(0, 10).join(', ')}`);
            }
            const pieces = b.pieces && typeof b.pieces === 'object' ? Object.fromEntries(Object.entries(b.pieces).map(([k, v]) => [cleanOrderNo(k), (Array.isArray(v) ? v : []).map(Number).filter(Number.isInteger)])) : null;
            const added = await rpc('consolidation_add', { p_id: c.id, p_awbs: awbs, p_user_id: session.user.id, p_user_name: userName, p_branch: branch, p_pieces: pieces });
            const numbered = await numberBoxes(c.id);
            return res.status(200).json({ success: true, added, numbered });
        }
        if (b.action === 'remove') {
            await rpc('consolidation_remove', { p_id: c.id, p_awb: cleanOrderNo(b.awb), p_user_id: session.user.id, p_user_name: userName, p_branch: branch });
            await numberBoxes(c.id);            // its boxes lose their numbers; the others keep theirs
            return res.status(200).json({ success: true });
        }
        if (b.action === 'boxes') {
            if (c.closed) throw new UserError(`${c.mawb} is closed — reopen it to change box numbers.`);
            const start = cleanStart(b.box_start);
            if (!start) throw new UserError('Where should box numbers start? e.g. 401 or D1.');
            const r = await fetch(`${rest}/consolidations?id=eq.${enc(c.id)}`, { method: 'PATCH', headers: serviceHeaders(), body: JSON.stringify({ box_start: start }) });
            if (!r.ok) throw new UserError('Could not save.');
            const numbered = await numberBoxes(c.id, Boolean(b.renumber) || !c.box_start);
            return res.status(200).json({ success: true, box_start: start, numbered });
        }
        if (b.action === 'close' || b.action === 'reopen') {
            const closed = b.action === 'close';
            const r = await fetch(`${rest}/consolidations?id=eq.${enc(c.id)}`, {
                method: 'PATCH', headers: serviceHeaders(),
                body: JSON.stringify({ closed, closed_at: closed ? new Date().toISOString() : null })
            });
            if (!r.ok) throw new UserError('Could not update.');
            return res.status(200).json({ success: true, closed });
        }
        throw new UserError('Unknown action.');
    } catch (e) {
        if (e instanceof UserError) return res.status(400).json({ error: e.message });
        return res.status(500).json({ error: 'Consolidation update failed.', details: e.message });
    }
}
