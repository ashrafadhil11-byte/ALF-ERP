// File: api/_routes/visitors.js — who opens the customer tracking site (track-alf), without the staff. Head office only.
//   GET ?from=YYYY-MM-DD&to=YYYY-MM-DD   (Oman days, at most 92)
import { ADMIN_ROLES, requireSession, serviceHeaders } from '../_lib/auth.js';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
export default async function handler(req, res) {
    const session = await requireSession(req, res, ADMIN_ROLES);
    if (!session) return;
    if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
    const { from, to } = req.query || {};
    const span = DAY.test(from || '') && DAY.test(to || '') ? (Date.parse(to) - Date.parse(from)) / 864e5 : NaN;
    if (!(span >= 0 && span <= 92)) return res.status(400).json({ error: 'Choose up to three months.' });
    try {
        const r = await fetch(`${process.env.SUPABASE_URL}/rest/v1/rpc/track_visit_stats`, { method: 'POST', headers: serviceHeaders(), body: JSON.stringify({ p_from: from, p_to: to }) });
        if (!r.ok) throw new Error();
        return res.status(200).json(await r.json());
    } catch { return res.status(500).json({ error: 'Could not load the visitors. Try again.' }); }
}
