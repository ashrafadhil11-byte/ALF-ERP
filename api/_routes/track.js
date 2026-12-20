// File: api/_routes/track.js — PUBLIC customer tracking + review (no sign-in).
//   GET  ?awb=X[&r=<review token>]   five customer steps (_lib/customerJourney.js): no names, phones, codes or remarks
//   POST { token, rating 1-5, comment? }   one review per delivered shipment
import { timingSafeEqual } from 'node:crypto';
import { serviceHeaders } from '../_lib/auth.js';
import { cleanOrderNo } from '../_lib/booking-map.js';
import { bookedDay, customerJourney, splitJourney, withOrderDate } from '../_lib/customerJourney.js';

const enc = encodeURIComponent;
const safeEqual = (a, b) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };

export default async function handler(req, res) {
    const rest = `${process.env.SUPABASE_URL}/rest/v1`;
    res.setHeader('Cache-Control', 'no-store');
    // with TRACK_KEY set, only the tracking site (track-alf, same key) is answered; anyone else is told it does not exist
    const key = process.env.TRACK_KEY;
    if (key && !safeEqual(String(req.headers?.['x-track-key'] || ''), key)) return res.status(404).json({ error: 'Not found' });
    try {
        if (req.method === 'GET') {
            const awb = cleanOrderNo(req.query?.awb);
            if (!awb || awb.length > 30) return res.status(400).json({ error: 'Enter your tracking number.' });
            const r = await fetch(`${rest}/bookings?awb=eq.${enc(awb)}&archived=is.false&select=id,awb,booked_at,order_date:raw->>order_date,origin_city,origin_country,dest_city,dest_country,pieces,current_status_code,current_stage,delivered_at,fwd_agent,delivery_agent,review_token,reviewed_at,review_rating,booking_pieces(piece_no,weight,status_code)`, { headers: serviceHeaders() });
            const b = (r.ok ? await r.json() : [])[0];
            if (!b) return res.status(404).json({ error: 'No shipment found with that tracking number.' });

            const er = await fetch(`${rest}/tracking_events?booking_id=eq.${b.id}&select=status_code,status,source,location,remark,event_at,pieces&order=event_at.desc&limit=200`, { headers: serviceHeaders() });
            const raw = er.ok ? await er.json() : [];
            // branch codes ("ALFSLL") become the branch's town
            const codes = [...new Set(raw.map(e => String(e.location || '').trim()).filter(l => /^[A-Z0-9]{3,10}$/.test(l)))];
            const towns = codes.length ? Object.fromEntries((await (await fetch(`${rest}/branches?branch_code=in.(${codes.map(enc).join(',')})&select=branch_code,location`, { headers: serviceHeaders() })).json().catch(() => [])).map(x => [x.branch_code, x.location || null])) : {};
            // customers get five clean steps, never the raw internal records
            // boxes moving separately (some with the delivery team or delivered, others still on the way)
            const split = splitJourney(b, raw, b.booking_pieces, towns);
            const j = withOrderDate(split ? split.journey : customerJourney(b, raw, towns), b);
            const token = String(req.query?.r || '');
            return res.status(200).json({
                awb: b.awb,
                status: j.notice?.title || split?.status || j.current.title,
                headline: split ? split.headline : j.headline,
                stage: j.stage,
                milestones: j.milestones,
                notice: j.notice,
                booked_at: bookedDay(b) || b.booked_at,
                delivered_at: b.delivered_at,
                origin: [b.origin_city, b.origin_country].filter(Boolean).join(', '),
                destination: [b.dest_city, b.dest_country].filter(Boolean).join(', '),
                pieces: b.pieces,
                ...(split ? { boxes: split.boxes } : {}),
                review: {
                    done: Boolean(b.reviewed_at),
                    rating: b.reviewed_at ? b.review_rating : null,
                    can_review: Boolean(token && b.review_token && token === b.review_token && !b.reviewed_at)
                }
            });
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
