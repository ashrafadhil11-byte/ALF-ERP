// File: api/_routes/track.js — PUBLIC customer tracking + review (no sign-in).
//   GET  ?awb=X[&r=<review token>]   five customer steps (_lib/customerJourney.js): no names, phones, codes or remarks
//   POST { token, rating 1-5, comment? }   one review per delivered shipment
//   POST { action:'visit' }                 the site was opened without a number
//   GET  ?s=<link token>                    online signing (_lib/esign.js): the booking and whether the link is open
//   POST { action:'sign', token, name, signature, lang, client_ip?, client_ua? }   the shipper accepts the Declaration
import { timingSafeEqual } from 'node:crypto';
import { serviceHeaders } from '../_lib/auth.js';
import { cleanOrderNo } from '../_lib/booking-map.js';
import { customerView } from '../_lib/customerView.js';
import { esignAccept, publicLink } from '../_lib/esign.js';
import { addVisit, readVisit } from '../_lib/visits.js';

const enc = encodeURIComponent;
const safeEqual = (a, b) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };

export default async function handler(req, res) {
    const rest = `${process.env.SUPABASE_URL}/rest/v1`;
    res.setHeader('Cache-Control', 'no-store');
    // with TRACK_KEY set, only the tracking site (track-alf, same key) is answered; anyone else is told it does not exist
    const key = process.env.TRACK_KEY;
    if (key && !safeEqual(String(req.headers?.['x-track-key'] || ''), key)) return res.status(404).json({ error: 'Not found' });
    const visit = key ? readVisit(req.headers?.['x-visit']) : null;   // only our own site's word counts
    try {
        if (req.method === 'POST' && req.body?.action === 'visit') { await addVisit(visit, 'home'); return res.status(200).json({ ok: true }); }
        if (req.method === 'GET' && req.query?.s !== undefined) return res.status(200).json(await publicLink(String(req.query.s)));
        if (req.method === 'POST' && req.body?.action === 'sign') {
            const b = req.body;
            try {
                return res.status(200).json({ success: true, ...(await esignAccept({ token: String(b.token || ''), name: b.name, signature: b.signature, lang: b.lang,
                    ip: b.client_ip, userAgent: b.client_ua })) });
            } catch (e) { return res.status(e.status || 500).json({ error: e.message }); }
        }
        if (req.method === 'GET') {
            const awb = cleanOrderNo(req.query?.awb);
            if (!awb || awb.length > 30) return res.status(400).json({ error: 'Enter your tracking number.' });
            const view = await customerView(awb, String(req.query?.r || ''));
            await addVisit(visit, view ? 'track' : 'missing', view ? view.awb : awb);
            if (!view) return res.status(404).json({ error: 'No shipment found with that tracking number.' });
            return res.status(200).json(view);
        }

        if (req.method === 'POST') {
            const { token, rating, comment } = req.body || {};
            if (!/^[a-f0-9]{32}$/.test(String(token || ''))) return res.status(400).json({ error: 'This review link is not valid.' });
            const r = await fetch(`${rest}/rpc/review_submit`, {
                method: 'POST', headers: serviceHeaders(),
                body: JSON.stringify({ p_token: token, p_rating: parseInt(rating, 10), p_comment: String(comment || '').slice(0, 1000) })
            });
            const out = await r.json().catch(() => ({}));
            if (!r.ok) return res.status(400).json({ error: out.message || 'Could not save your review.' });
            return res.status(200).json({ success: true, awb: out });
        }
        return res.status(405).json({ error: 'Method not allowed' });
    } catch (e) {
        return res.status(500).json({ error: 'Tracking is unavailable right now.' });
    }
}
