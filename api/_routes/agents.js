// File: api/_routes/agents.js — how each delivery / forwarding agent is tracked (17TRACK or by hand).
//   GET                                                    { agents:[…] } waiting ones first, with the shipments still on the way
//   GET ?key=DPWORLD                                       { agent, sample } one agent, for the question
//   GET ?find=dp world                                     { couriers:[{ code, name, site, exact }] } from 17TRACK's list
//   POST { key, method:'17track'|'manual', carrier_code? } the answer (managers and admins; it counts for every branch)
import { requireSession, serviceHeaders } from '../_lib/auth.js';
import { agentKey, agentRows, courierByCode, findCouriers } from '../_lib/agentTracking.js';

const MANAGERS = ['super_admin', 'head_office', 'branch_manager'];
const CLOSED = 'DELIVERED,REVIEW_REQUESTED,REVIEWED,CANCELLED,RETURNED_TO_SHIPPER';
const enc = encodeURIComponent;

export default async function handler(req, res) {
    const session = await requireSession(req, res, MANAGERS);
    if (!session) return;
    const rest = `${process.env.SUPABASE_URL}/rest/v1`;
    try {
        if (req.method === 'GET' && req.query?.find) {
            try { return res.status(200).json({ couriers: await findCouriers(String(req.query.find).slice(0, 60)) }); }
            catch { return res.status(200).json({ couriers: [], failed: true }); }   // the answer can still be saved without it
        }
        if (req.method === 'GET') {
            const rows = await agentRows();
            const r = await fetch(`${rest}/bookings?archived=is.false&current_status_code=not.in.(${CLOSED})&or=(fwd_agent.not.is.null,delivery_agent.not.is.null)&select=awb,fwd_agent,fwd_docket,delivery_agent,delivery_docket&order=booked_at.desc&limit=2000`, { headers: serviceHeaders() });
            const open = {};
            for (const b of r.ok ? await r.json() : []) {
                const last = Boolean(String(b.delivery_agent || '').trim());
                (open[agentKey(last ? b.delivery_agent : b.fwd_agent)] ||= []).push({ awb: b.awb, docket: (last ? b.delivery_docket : b.fwd_docket) || null });
            }
            if (req.query?.key) {
                const agent = rows[agentKey(req.query.key)];
                if (!agent) return res.status(404).json({ error: 'This agent is not in the list.' });
                return res.status(200).json({ agent, open: open[agent.key]?.length || 0, sample: open[agent.key]?.[0] || null });
            }
            const agents = Object.values(rows).map(a => ({ ...a, open: open[a.key]?.length || 0 }))
                .sort((a, b) => Number(Boolean(a.method)) - Number(Boolean(b.method)) || a.name.localeCompare(b.name));
            return res.status(200).json({ agents });
        }
        if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

        const b = req.body || {}, key = agentKey(b.key);
        if (!['17track', 'manual'].includes(b.method)) return res.status(400).json({ error: 'Choose 17TRACK or by hand.' });
        if (!key || !(await agentRows())[key]) return res.status(404).json({ error: 'This agent is not in the list.' });
        let courier = null;
        if (b.method === '17track' && b.carrier_code) {
            courier = await courierByCode(b.carrier_code).catch(() => null);
            if (!courier) return res.status(400).json({ error: '17TRACK does not have this courier. Choose one from the list.' });
        }
        const r = await fetch(`${rest}/agent_tracking?key=eq.${enc(key)}`, {
            method: 'PATCH', headers: { ...serviceHeaders(), Prefer: 'return=representation' },
            body: JSON.stringify({ method: b.method, carrier_code: courier?.code || null, carrier_name: courier?.name || null,
                decided_at: new Date().toISOString(), decided_by_name: session.employee?.full_name || session.user.email })
        });
        const saved = r.ok ? (await r.json())[0] : null;
        if (!saved) return res.status(500).json({ error: 'The answer was not saved. Try again.' });
        return res.status(200).json({ success: true, agent: saved });
    } catch (e) {
        return res.status(500).json({ error: 'The agents could not be read or saved. Try again.' });
    }
}
