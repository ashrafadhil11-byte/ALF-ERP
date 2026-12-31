// File: api/_routes/stock.js — cargo in stock at a branch, and sending it out (migration 076). Not packing materials.
//   GET [?branch=X]            the branch's shipments (waiting · in a load · not received yet), its loads, agents, statuses to choose from
//                              head office: branch=ALL (also when it names none) = every branch, each row with its branch; only to look, actions name one
//                              for=load (Loads page): Operations staff who unlocked with their PIN may look at every branch too
//   GET ?view=sent[&find=AWB]  what was sent out (last 30 days, or every sending of one shipment), to put a mistake back
//   GET ?load=N                one load: how much of it is still in stock (asked when a load is closed)
//   POST { action:'send_out', items:[{ awb, pieces? }] | load, kind:'self'|'agent', agent?, docket?, dockets?: { AWB: '…' }, code?, at?, note?, branch? }
//   POST { action:'put_back', id, awb }      POST { action:'still_here', awbs, branch? }
// "Sent out" takes cargo out of stock; the status is separate and may stay as it is.
import { requireSession, serviceHeaders, ADMIN_ROLES } from '../_lib/auth.js';
import { cleanOrderNo } from '../_lib/booking-map.js';
import { cargoOf } from '../_lib/cargoType.js';
import { customerUpdates } from '../_lib/customerEmail.js';
import { noteAgents } from '../_lib/agentTracking.js';
import { operationsOf } from '../_lib/pin.js';

const enc = encodeURIComponent;
const MAX = 200, ALL = 'ALL';
class UserError extends Error {}
const text = (v, n) => String(v ?? '').trim().slice(0, n) || null;

export default async function handler(req, res) {
    const session = await requireSession(req, res);
    if (!session) return;
    const rest = `${process.env.SUPABASE_URL}/rest/v1`;
    const isAdmin = ADMIN_ROLES.includes(session.role);
    const userName = session.employee?.full_name || session.user.email;
    const get = async (path) => { const r = await fetch(`${rest}/${path}`, { headers: serviceHeaders() }); if (!r.ok) throw new Error(`read failed (${r.status})`); return r.json(); };
    const rpc = async (fn, body) => {
        const r = await fetch(`${rest}/rpc/${fn}`, { method: 'POST', headers: serviceHeaders(), body: JSON.stringify(body) });
        const out = await r.json().catch(() => ({}));
        if (!r.ok) throw new UserError(out.message || `${fn} failed.`);
        return out;
    };
    // Loads page, Operations staff unlocked: they see every branch's cargo. Only to look: sending out stays with their own branch.
    const seesAll = isAdmin || (req.method === 'GET' && req.query?.for === 'load' && !req.query.view && !req.query.load && operationsOf(session, req));
    // Admins can act for any branch; everyone else is fixed to their own.
    const branchFor = (asked) => {
        const b = seesAll ? String(asked || session.branch || '').trim().toUpperCase() : session.branch;
        if (!b || b === ALL) throw new UserError('Choose the branch you are working at.');
        return b;
    };
    // the whole load may be sent by the branch it leaves from (or head office); another branch sends only its own boxes
    const whole = (load) => isAdmin || load.origin_branch === session.branch;

    try {
        if (req.method === 'GET') {
            const q = req.query || {};
            const every = seesAll && String(q.branch || session.branch || ALL).trim().toUpperCase() === ALL;
            const branch = every ? ALL : branchFor(q.branch);
            if (q.view === 'sent') {
                const awb = q.find ? cleanOrderNo(q.find) : null;
                const since = new Date(Date.now() - 30 * 864e5).toISOString();
                const rows = await get(`stock_exits?${every ? '' : `branch_code=eq.${enc(branch)}&`}${awb ? `stock_exit_items.bookings.awb=eq.${enc(awb)}` : `created_at=gte.${enc(since)}`}&select=id,branch_code,kind,agent,out_at,created_by_name,consolidations(mawb),stock_exit_items!inner(pieces,back_at,bookings!inner(awb,consignee,dest_city,current_status))&order=created_at.desc&limit=100`);
                return res.status(200).json({ branch, sent: rows.map(({ stock_exit_items: items, consolidations: c, ...x }) => ({ ...x, mawb: c?.mawb || null,
                    items: items.map(({ bookings: b, ...i }) => ({ ...i, ...b })) })) });
            }
            const shape = (l) => { const all = seesAll || whole(l); const { shipments_here, boxes_here, weight_here, ...x } = l;
                return { ...x, whole: whole(l), shipments: all ? l.shipments : shipments_here, boxes: all ? l.boxes : boxes_here, weight: +(all ? l.weight : weight_here) || 0 }; };
            // agents and statuses for the "Sent out" window: the ones that fit cargo leaving the branch
            const choices = async () => {
                const [agents, statuses] = await Promise.all([
                    get('suppliers?active=is.true&kind=in.(agent,both)&select=id,name,kind,city,services&order=name'),
                    get('statuses?active=is.true&is_exception=is.false&sort=gte.360&sort=lte.520&requires=eq.{}&select=code,label,stage&order=sort')]);
                return { agents, statuses };
            };
            if (q.load) {
                const c = (await get(`consolidations?id=eq.${enc(Number(q.load) || 0)}&select=id,origin_branch`))[0];
                if (!c || !(isAdmin || c.origin_branch === branch)) return res.status(404).json({ error: 'Load not found.' });
                const l = (await rpc('stock_loads', { p_branch: c.origin_branch })).find(x => x.id === c.id);
                return res.status(200).json({ load: l ? shape(l) : null, ...(await choices()) });
            }
            const names = get('branches?select=branch_code,branch_name,branch_type,status&order=branch_name.asc');
            const of = every ? (await names).map(b => b.branch_code) : [branch];
            const [stock, inLoads, branches, more] = await Promise.all([
                Promise.all(of.map(async b => (await rpc('stock_now', { p_branch: b })).map(r => ({ ...r, branch: b })))),
                Promise.all(of.map(b => rpc('stock_loads', { p_branch: b }))), names, choices()]);
            const awbs = [...new Set(stock.flat().map(r => r.awb))], parts = [];
            for (let i = 0; i < awbs.length; i += 150) parts.push(awbs.slice(i, i + 150));
            const [types, ...found] = await Promise.all([get('cargo_types?select=code,name'), ...parts.map(p => get(`bookings?awb=in.(${p.map(a => enc(`"${a}"`)).join(',')})&select=awb,booked_at,cargo_type_code,package_type`))]);
            const cargo = new Map(found.flat().map(b => [b.awb, { cargo: cargoOf(b, types), booked_at: b.booked_at || null }]));
            const rows = stock.flat(), loads = [...new Map(inLoads.flat().map(l => [l.id, l])).values()];   // a load with cargo of two branches: once
            return res.status(200).json({ branch, can_switch: seesAll, ...more,
                rows: rows.map(r => ({ ...r, weight: +r.weight || 0, cargo: null, booked_at: null, ...cargo.get(r.awb) })), loads: loads.map(shape),
                branches: branches.filter(b => b.status !== 'Dismissed' && b.branch_type !== 'main_office').map(({ branch_code, branch_name }) => ({ branch_code, branch_name })) });
        }

        if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
        const b = req.body || {};
        if (b.action === 'put_back') {
            const x = (await get(`stock_exits?id=eq.${enc(Number(b.id) || 0)}&select=id,branch_code`))[0];
            if (!x || (!isAdmin && x.branch_code !== session.branch)) throw new UserError('This was sent out by another branch.');
            const out = await rpc('stock_put_back', { p_exit: x.id, p_awb: cleanOrderNo(b.awb), p_user_id: session.user.id, p_user_name: userName });
            return res.status(200).json({ success: true, ...out });
        }
        const branch = branchFor(b.branch);
        if (b.action === 'still_here') {
            const awbs = [...new Set((Array.isArray(b.awbs) ? b.awbs : []).map(cleanOrderNo).filter(Boolean))];
            if (!awbs.length || awbs.length > MAX) throw new UserError(`Tick 1 to ${MAX} shipments.`);
            return res.status(200).json({ success: true, checked: await rpc('stock_still_here', { p_branch: branch, p_awbs: awbs }) });
        }
        if (b.action === 'send_out') {
            let load = null, items = null, all = false;
            if (b.load) {
                load = (await get(`consolidations?id=eq.${enc(Number(b.load) || 0)}&select=id,origin_branch`))[0];
                if (!load) throw new UserError('Load not found.');
                all = whole(load);
            } else {
                const by = new Map();
                for (const i of Array.isArray(b.items) ? b.items : []) {
                    const awb = cleanOrderNo(i?.awb);
                    const pieces = Array.isArray(i?.pieces) ? [...new Set(i.pieces.map(Number).filter(n => Number.isInteger(n) && n > 0))] : null;
                    if (awb) by.set(awb, pieces?.length ? { awb, pieces } : { awb });
                }
                items = [...by.values()];
                if (!items.length) throw new UserError('Tick at least one shipment.');
                if (items.length > MAX) throw new UserError(`At most ${MAX} shipments at a time.`);
            }
            const at = b.at ? new Date(b.at) : null;
            if (at && Number.isNaN(at.getTime())) throw new UserError('Check the date and time.');
            const dockets = b.dockets && typeof b.dockets === 'object' ? Object.fromEntries(Object.entries(b.dockets).map(([k, v]) => [cleanOrderNo(k), text(v, 60)]).filter(([k, v]) => k && v)) : null;
            const out = await rpc('stock_send_out', { p_branch: branch, p_items: items, p_load: load?.id ?? null, p_whole: all, p_kind: b.kind === 'agent' ? 'agent' : b.kind === 'self' ? 'self' : '',
                p_agent: text(b.agent, 60), p_docket: text(b.docket, 60), p_dockets: dockets, p_code: text(b.code, 40), p_at: at ? at.toISOString() : null, p_note: text(b.note, 300),
                p_user_id: session.user.id, p_user_name: userName });
            if (b.code) await customerUpdates(out.awbs);   // only when the status was changed, and only the updates switched on there
            const new_agents = b.kind === 'agent' ? await noteAgents([{ name: b.agent, kind: 'forwarding' }], { branch, by: userName }) : [];
            return res.status(200).json({ success: true, ...out, new_agents });
        }
        throw new UserError('Unknown action.');
    } catch (e) {
        if (e instanceof UserError) return res.status(400).json({ error: e.message });
        return res.status(500).json({ error: 'Stock could not be read or saved. Try again.' });
    }
}
