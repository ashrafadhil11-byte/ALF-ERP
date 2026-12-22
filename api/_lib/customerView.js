// What a customer sees for one shipment (five steps, no names, phones, agents, codes or remarks).
// Used by the public tracking (api/track) and by staff when they send the customer a WhatsApp status update.
import { serviceHeaders } from './auth.js';
import { bookedDay, customerJourney, splitJourney, withOrderDate } from './customerJourney.js';

const enc = encodeURIComponent;

/** null when there is no such shipment */
export async function customerView(awb, token = '') {
    const rest = `${process.env.SUPABASE_URL}/rest/v1`;
    const r = await fetch(`${rest}/bookings?awb=eq.${enc(awb)}&archived=is.false&select=id,awb,booked_at,order_date:raw->>order_date,origin_city,origin_country,dest_city,dest_country,pieces,current_status_code,current_stage,delivered_at,fwd_agent,delivery_agent,review_token,reviewed_at,review_rating,booking_pieces(piece_no,weight,status_code)`, { headers: serviceHeaders() });
    const b = (r.ok ? await r.json() : [])[0];
    if (!b) return null;

    const er = await fetch(`${rest}/tracking_events?booking_id=eq.${b.id}&select=status_code,status,source,location,remark,event_at,pieces&order=event_at.desc&limit=200`, { headers: serviceHeaders() });
    const raw = er.ok ? await er.json() : [];
    // branch codes ("ALFSLL") become the branch's town
    const codes = [...new Set(raw.map(e => String(e.location || '').trim()).filter(l => /^[A-Z0-9]{3,10}$/.test(l)))];
    const towns = codes.length ? Object.fromEntries((await (await fetch(`${rest}/branches?branch_code=in.(${codes.map(enc).join(',')})&select=branch_code,location`, { headers: serviceHeaders() })).json().catch(() => [])).map(x => [x.branch_code, x.location || null])) : {};
    // boxes moving separately (some with the delivery team or delivered, others still on the way)
    const split = splitJourney(b, raw, b.booking_pieces, towns);
    const j = withOrderDate(split ? split.journey : customerJourney(b, raw, towns), b);
    return {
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
    };
}
