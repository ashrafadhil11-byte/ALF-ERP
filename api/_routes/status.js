// File: api/status.js — status list + status updates (single or bulk scan).
//   GET                      active statuses for dropdowns
//   GET  ?boxes=AWB          the shipment's boxes (for ticking which ones the update is for)
//   POST { awbs:[...], code, location?, remark?, event_at?, fwd_agent?, fwd_docket?, delivery_agent?, delivery_docket?,
//          dockets?: { AWB: 'docket' } (each shipment its own docket / LR), to_branch?, mawb?, driver?, pieces?: { AWB: [1,2] },
//          mawbs?: ['176-…'] (the loads these came from: staff of any branch may update what is inside a load) }
import { requireSession, serviceHeaders, ADMIN_ROLES } from '../_lib/auth.js';
import { cleanOrderNo } from '../_lib/booking-map.js';
import { customerUpdates } from '../_lib/customerEmail.js';
import { insideLoads } from '../_lib/loadAccess.js';
import { noteAgents } from '../_lib/agentTracking.js';
import { operationsOf } from '../_lib/pin.js';

const MAX_AWBS = 200;
const CAN_GO_BACK = ['super_admin', 'head_office', 'branch_manager'];
const enc = encodeURIComponent;

export default async function handler(req, res) {
    const session = await requireSession(req, res);
    if (!session) return;
    const rest = `${process.env.SUPABASE_URL}/rest/v1`;
    const get = async (path) => { const r = await fetch(`${rest}/${path}`, { headers: serviceHeaders() }); return r.ok ? r.json() : []; };

    try {
        if (req.method === 'GET' && req.query?.boxes) {
            const awb = cleanOrderNo(req.query.boxes);
            const br = await fetch(`${rest}/bookings?or=(awb.eq.${enc(awb)},external_ref.eq.${enc(awb)})&select=id,awb,consignee,dest_city,dest_country,branch_code,booked_branch,current_status,pieces,booking_pieces(piece_no,weight,l,w,h,commodity,status)&limit=1`, { headers: serviceHeaders() });
            const bk = (br.ok ? await br.json() : [])[0];
            // for=load (Loads page): Operations staff who unlocked with their PIN load any branch's boxes
            const mine = bk && (ADMIN_ROLES.includes(session.role) || (req.query.for === 'load' && operationsOf(session, req)) || bk.branch_code === session.branch || bk.booked_branch === session.branch);
            // another branch's shipment: only its boxes inside the load it was opened from
            const inside = bk && !mine && req.query.mawb ? await insideLoads(get, req.query.mawb, [bk.awb]) : {};
            if (!bk || (!mine && !(bk.awb in inside))) return res.status(404).json({ error: `Shipment ${awb} not found.` });
            const { booking_pieces: all = [], ...booking } = bk;
            const boxes = inside[bk.awb] ? all.filter(x => inside[bk.awb].includes(x.piece_no)) : all;
            return res.status(200).json({ booking, boxes: boxes.sort((a, b) => a.piece_no - b.piece_no) });
        }
        if (req.method === 'GET') {
            const [r, a] = await Promise.all([
                fetch(`${rest}/statuses?active=is.true&select=code,label,customer_label,stage,sort,is_exception,requires&order=is_exception,stage,sort`, { headers: serviceHeaders() }),
                fetch(`${rest}/suppliers?active=is.true&kind=in.(agent,both)&select=id,name,kind,city,services&order=name`, { headers: serviceHeaders() })
            ]);
            // agents saved under Accounts → Suppliers & agents, offered when assigning a forwarding agent
            return res.status(200).json({ statuses: r.ok ? await r.json() : [], agents: a.ok ? await a.json() : [] });
        }
        if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

        const b = req.body || {};
        const awbs = [...new Set((Array.isArray(b.awbs) ? b.awbs : []).map(cleanOrderNo).filter(Boolean))];
        if (!awbs.length) return res.status(400).json({ error: 'Scan at least one AWB.' });
        if (awbs.length > MAX_AWBS) return res.status(400).json({ error: `At most ${MAX_AWBS} AWBs per update.` });

        const sr = await fetch(`${rest}/statuses?code=eq.${enc(b.code || '')}&active=is.true&select=*`, { headers: serviceHeaders() });
        const status = (sr.ok ? await sr.json() : [])[0];
        if (!status) return res.status(400).json({ error: 'Choose a valid status.' });

        // Extra details some statuses need (set per status in the status master).
        const need = (field, label) => {
            if (status.requires.includes(field) && !String(b[label] || '').trim()) throw new UserError(`"${status.label}" needs ${label.replace('_', ' ')}.`);
        };
        // dockets: one for all (fwd_docket / delivery_docket) or one per shipment (dockets: { AWB: … })
        const dockets = b.dockets && typeof b.dockets === 'object'
            ? Object.fromEntries(Object.entries(b.dockets).map(([k, v]) => [cleanOrderNo(k), String(v ?? '').trim().slice(0, 60)]).filter(([k, v]) => k && v)) : {};
        const needDockets = (field, agentKey, docketKey, what) => {
            if (!status.requires.includes(field)) return;
            if (!String(b[agentKey] || '').trim()) throw new UserError(`"${status.label}" needs the ${what}.`);
            const missing = awbs.filter(a => !dockets[a] && !String(b[docketKey] || '').trim());
            if (missing.length) throw new UserError(`"${status.label}" needs the docket number${missing.length < awbs.length ? ` for ${missing.slice(0, 10).join(', ')}` : ''}.`);
        };
        needDockets('agent_docket', 'fwd_agent', 'fwd_docket', 'forwarding agent');
        needDockets('delivery_docket', 'delivery_agent', 'delivery_docket', 'delivery agent');
        need('to_branch', 'to_branch');
        need('mawb', 'mawb');
        need('driver', 'driver');

        // Non-admins may only update shipments held by their own branch, or inside a load (MAWB) they are updating.
        const picked = b.pieces && typeof b.pieces === 'object' ? { ...b.pieces } : {};
        const list = awbs.map(a => `"${a.replace(/"/g, '')}"`).join(',');
        const br = await fetch(`${rest}/bookings?awb=in.(${enc(list)})&select=awb,branch_code,booked_branch,fwd_agent,fwd_docket`, { headers: serviceHeaders() });
        const found = br.ok ? await br.json() : [];
        const missing = awbs.filter(a => !found.some(f => f.awb === a));
        if (missing.length) return res.status(400).json({ error: `Not found: ${missing.slice(0, 10).join(', ')}${missing.length > 10 ? '…' : ''}` });
        if (!ADMIN_ROLES.includes(session.role)) {
            const other = found.filter(f => f.branch_code !== session.branch && f.booked_branch !== session.branch).map(f => f.awb);   // held or booked here
            // cancelling stays with the branch that holds the shipment
            const inside = other.length && status.code !== 'CANCELLED' ? await insideLoads(get, [b.mawb, ...(Array.isArray(b.mawbs) ? b.mawbs : [])], other) : {};
            const blocked = other.filter(a => {
                if (!(a in inside)) return true;
                if (!inside[a]) return false;                      // the whole shipment is in the load
                const asked = Array.isArray(picked[a]) && picked[a].length ? picked[a].map(Number) : inside[a];
                picked[a] = asked.filter(n => inside[a].includes(n));   // only its boxes in this load
                return !picked[a].length;
            });
            if (blocked.length) return res.status(403).json({ error: `Held by another branch: ${blocked.slice(0, 10).join(', ')}` });
        }

        // "Handed to Forwarding Agent" uses the agent + docket chosen at "Assigned Forwarding Agent"
        if (status.code === 'HANDED_TO_AGENT' && !String(b.fwd_agent || '').trim()) {
            const none = found.filter(f => !f.fwd_agent || !f.fwd_docket).map(f => f.awb);
            if (none.length) return res.status(400).json({ error: `Assign a forwarding agent first ("Assigned Forwarding Agent"): ${none.slice(0, 10).join(', ')}${none.length > 10 ? '…' : ''}` });
        }

        const extras = [
            b.to_branch && `To: ${b.to_branch}`,
            b.mawb && `MAWB: ${b.mawb}`,
            b.driver && `Driver: ${b.driver}`,
            b.fwd_agent && `Agent: ${b.fwd_agent}${b.fwd_docket ? ` / ${b.fwd_docket}` : dockets[awbs[0]] && awbs.length === 1 ? ` / ${dockets[awbs[0]]}` : ''}`,
            b.delivery_agent && `Delivery agent: ${b.delivery_agent}${b.delivery_docket ? ` / ${b.delivery_docket}` : dockets[awbs[0]] && awbs.length === 1 ? ` / ${dockets[awbs[0]]}` : ''}`
        ].filter(Boolean);
        const remark = [String(b.remark || '').trim(), ...extras].filter(Boolean).join(' • ') || null;

        // Boxes: shipments where only some boxes were ticked go one by one; the rest in one batch.
        const partial = awbs.filter(a => Array.isArray(picked[a]) && picked[a].length);
        for (const a of partial) {
            const rp = await fetch(`${rest}/rpc/set_status_pieces`, {
                method: 'POST', headers: serviceHeaders(),
                body: JSON.stringify({
                    p_awb: a, p_pieces: picked[a].map(Number).filter(Number.isInteger), p_code: status.code, p_user_id: session.user.id,
                    p_user_name: session.employee?.full_name || session.user.email, p_branch: session.branch || 'HQ',
                    p_location: b.location ? String(b.location).trim() : null, p_remark: remark,
                    p_allow_back: CAN_GO_BACK.includes(session.role), p_source: 'scan', p_event_at: b.event_at || null
                })
            });
            const po = await rp.json().catch(() => ({}));
            if (!rp.ok) return res.status(400).json({ error: `${a}: ${po.message || 'Status update failed.'}` });
            // those boxes' own delivery agent + docket (the other boxes keep theirs; the shipment's stays as it was)
            if (b.delivery_agent && Array.isArray(po.pieces) && po.pieces.length) {
                const bk = (await (await fetch(`${rest}/bookings?awb=eq.${enc(a)}&select=id`, { headers: serviceHeaders() })).json().catch(() => []))[0];
                if (bk) await fetch(`${rest}/booking_pieces?booking_id=eq.${bk.id}&piece_no=in.(${po.pieces.join(',')})`, {
                    method: 'PATCH', headers: { ...serviceHeaders(), Prefer: 'return=minimal' },
                    body: JSON.stringify({ delivery_agent: String(b.delivery_agent).trim().slice(0, 60), delivery_docket: dockets[a] || String(b.delivery_docket || '').trim().slice(0, 60) || null })
                });
            }
        }
        const whole = awbs.filter(a => !partial.includes(a));
        // an agent name used for the first time: a manager is asked how to track it (agentTracking.js)
        const askAbout = () => noteAgents([{ name: b.fwd_agent, kind: 'forwarding' }, { name: b.delivery_agent, kind: 'delivery' }], { branch: session.branch, by: session.employee?.full_name || session.user.email });
        if (!whole.length) { await customerUpdates(partial); return res.status(200).json({ success: true, updated: partial.length, status: status.label, new_agents: await askAbout() }); }
        const r = await fetch(`${rest}/rpc/set_status`, {
            method: 'POST',
            headers: serviceHeaders(),
            body: JSON.stringify({
                p_awbs: whole,
                p_code: status.code,
                p_user_id: session.user.id,
                p_user_name: session.employee?.full_name || session.user.email,
                p_branch: session.branch || 'HQ',
                p_location: b.location ? String(b.location).trim() : null,
                p_remark: remark,
                p_event_at: b.event_at || new Date().toISOString(),
                p_allow_back: CAN_GO_BACK.includes(session.role),
                p_source: 'scan'
            })
        });
        const out = await r.json();
        if (!r.ok) return res.status(400).json({ error: out.message || 'Status update failed.' });

        // agent + docket on the shipments (each its own docket when given): carrier sync tracks them
        const saveAgent = async (agentKey, docketKey) => {
            if (!b[agentKey] && !b[docketKey]) return;
            const groups = {};
            for (const a of whole) (groups[dockets[a] || String(b[docketKey] || '').trim() || ''] ||= []).push(a);   // only some boxes: saved on those boxes above
            for (const [docket, group] of Object.entries(groups)) {
                await fetch(`${rest}/bookings?awb=in.(${enc(group.map(a => `"${a.replace(/"/g, '')}"`).join(','))})`, {
                    method: 'PATCH',
                    headers: { ...serviceHeaders(), Prefer: 'return=minimal' },
                    body: JSON.stringify({ [agentKey]: String(b[agentKey] || '').trim() || null, [docketKey]: docket || null })
                });
            }
        };
        if (status.requires.includes('agent_docket') || b.fwd_agent || b.fwd_docket) await saveAgent('fwd_agent', 'fwd_docket');
        // (a box with its own agent keeps it: a box's agent wins over the shipment's)
        if (status.requires.includes('delivery_docket') || b.delivery_agent || b.delivery_docket) await saveAgent('delivery_agent', 'delivery_docket');
        await customerUpdates(awbs);   // email the customer when this is one of the chosen updates (never fails the save)
        return res.status(200).json({ success: true, updated: out + partial.length, status: status.label, new_agents: await askAbout() });
    } catch (e) {
        if (e instanceof UserError) return res.status(400).json({ error: e.message });
        return res.status(500).json({ error: 'Internal server error.' });
    }
}

class UserError extends Error {}
