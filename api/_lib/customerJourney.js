// What a customer sees about their shipment. The company records many internal steps (sorting, consolidation, agent
// hand-overs, carrier scans, remarks); customers see only five clear steps:
//   Booked > Origin > In transit > Last mile > Delivered
// each once, with a friendly line, the town and the time. Never the raw records, codes, branch codes, agents or notes.
// Never the forwarding agent, the delivery agent, carriers or their docket numbers either.

export const MILESTONES = [
    { key: 'booked',    title: 'Booked',     note: 'Your booking is confirmed. We have your shipment details.' },
    { key: 'origin',    title: 'Origin',     note: 'Your parcel is safely with us and being prepared to fly.' },
    { key: 'transit',   title: 'In transit', note: 'Your parcel has left and is travelling to the destination country.' },
    { key: 'lastmile',  title: 'Last mile',  note: 'Your parcel has arrived and is with our delivery team.' },
    { key: 'delivered', title: 'Delivered',  note: 'Your parcel has been delivered. Thank you for choosing Al-Farha Cargo!' }
];

// status code -> step. Codes not listed (pickup assigned, reviews) are internal and never shown.
const OF = {
    BOOKED: 'booked',
    PICKED_UP: 'origin', RECEIVED_BRANCH: 'origin', ARRIVED_ORIGIN_HUB: 'origin', OUTBOUND_HUB: 'origin',
    SORTING: 'origin', CONSOLIDATED: 'origin', ASSIGNED_TO_AGENT: 'origin', EXPORT_CUSTOMS: 'origin', EXPORT_CLEARED: 'origin',
    HANDED_TO_AGENT: 'transit', CARRIER_COLLECTED: 'transit', DEPARTED_ORIGIN: 'transit', IN_TRANSIT: 'transit', ARRIVED_TRANSIT_HUB: 'transit',
    ARRIVED_DEST_PORT: 'transit', IMPORT_CUSTOMS: 'transit', IMPORT_CLEARED: 'transit',
    ARRIVED_DEST_HUB: 'lastmile', ASSIGNED_DELIVERY_AGENT: 'lastmile', OUT_FOR_DELIVERY: 'lastmile', READY_FOR_COLLECTION: 'lastmile',
    DELIVERED: 'delivered', REVIEW_REQUESTED: 'delivered', REVIEWED: 'delivered'
};
// the history under each step: every update a customer would care about, in plain words. Codes not listed
// (pickup assigned, reviews) stay internal. Exceptions sit under the step the parcel was in at the time.
const SAY = {
    BOOKED: 'Booking confirmed',
    PICKED_UP: 'Picked up from you', RECEIVED_BRANCH: 'Received at our branch', ARRIVED_ORIGIN_HUB: 'Arrived at our hub',
    OUTBOUND_HUB: 'On its way to our hub',
    SORTING: 'Packed and prepared for shipping', CONSOLIDATED: 'Packed and prepared for shipping', ASSIGNED_TO_AGENT: 'Prepared for departure',
    EXPORT_CUSTOMS: 'Export customs check', EXPORT_CLEARED: 'Cleared export customs',
    HANDED_TO_AGENT: 'Handed over for the flight', CARRIER_COLLECTED: 'Arrived at sorting hub', DEPARTED_ORIGIN: 'Departed', IN_TRANSIT: 'In transit', ARRIVED_TRANSIT_HUB: 'Arrived at a transit hub',
    ARRIVED_DEST_PORT: 'Arrived in the destination country', IMPORT_CUSTOMS: 'In customs clearance', IMPORT_CLEARED: 'Cleared customs',
    ARRIVED_DEST_HUB: 'Arrived at the delivery hub', ASSIGNED_DELIVERY_AGENT: 'With our local delivery team',
    OUT_FOR_DELIVERY: 'Out for delivery', READY_FOR_COLLECTION: 'Ready for collection',
    DELIVERED: 'Delivered',
    ON_HOLD: 'Briefly on hold', CUSTOMS_HOLD: 'Held for a customs check', DELIVERY_FAILED: 'Delivery attempted, we will try again',
    RETURNED_TO_FACILITY: 'Back at our facility', RETURNED_TO_SHIPPER: 'Being returned to the sender', CANCELLED: 'Booking cancelled'
};
const EXCEPTION = new Set(['ON_HOLD', 'CUSTOMS_HOLD', 'DELIVERY_FAILED', 'RETURNED_TO_FACILITY', 'RETURNED_TO_SHIPPER', 'CANCELLED']);

// the step a booking stage stands for, when its events don't say
const BY_STAGE = { 1: 'booked', 2: 'origin', 3: 'origin', 4: 'transit', 5: 'transit', 6: 'transit', 7: 'lastmile', 8: 'delivered', 9: 'delivered' };

// a warmer line for a few current states inside a step (the step itself stays the same)
const NOW = {
    IMPORT_CUSTOMS: 'Your parcel has landed and is going through customs. This is routine.',
    IMPORT_CLEARED: 'Customs cleared! Your parcel is moving to our delivery team.',
    OUT_FOR_DELIVERY: 'Out for delivery! Your parcel is on its way to your door. Please keep your phone close.',
    READY_FOR_COLLECTION: 'Your parcel is ready to collect from our office.'
};

// a problem the customer should know about: one calm notice, only while it is the current state
const NOTICE = {
    ON_HOLD:              { tone: 'wait', title: 'A short pause', text: 'Your parcel is briefly on hold. Our team is on it and will move it again soon.' },
    CUSTOMS_HOLD:         { tone: 'wait', title: 'With customs', text: 'Customs are checking your parcel. This is routine; we will update you as soon as it is released.' },
    DELIVERY_FAILED:      { tone: 'wait', title: 'We missed you', text: 'We tried to deliver but could not reach you. We will try again, so please keep your phone close.' },
    RETURNED_TO_FACILITY: { tone: 'wait', title: 'Back at our facility', text: 'Your parcel is safe with us and will go out again soon.' },
    RETURNED_TO_SHIPPER:  { tone: 'stop', title: 'Returned to sender', text: 'This parcel is being returned to the sender. Please contact us for help.' },
    CANCELLED:            { tone: 'stop', title: 'Cancelled', text: 'This booking was cancelled. Please contact us if this is unexpected.' }
};

const titleCase = (s) => String(s).toLowerCase().replace(/(^|[\s,(/-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase());

/**
 * the town to show for a recorded place. A branch code is the branch that *recorded* the step, which is where the parcel
 * is only while it is still with us, so it becomes the branch's town only when `branchOk`. "Global", "HQ" and codes vanish.
 */
export function placeOf(raw, towns = {}, branchOk = true) {
    const t = String(raw || '').trim();
    if (!t || /^(global|hq|head office|all|n\/?a|-)$/i.test(t)) return null;
    if (t in towns) return branchOk ? towns[t] || null : null;
    if (/^[A-Z0-9]{3,10}$/.test(t) && /\d/.test(t)) return null;        // looks like a code, not a town
    if (t.length > 60) return null;
    const c = tidyPlace(t);
    if (!c) return null;
    // "BUJUMBURA, Burundi" -> "Bujumbura, Burundi" (short codes like UAE stay)
    if (c === c.toUpperCase()) return titleCase(c);
    return c.split(/([\s,]+)/).map(w => /^[A-Z]{4,}$/.test(w) ? w[0] + w.slice(1).toLowerCase() : w).join('');
}

// carriers and forwarding / delivery partners: their names are internal
const CARRIERS = /\b(smsa(\s+express)?|dhl(\s+express)?|aramex|delhivery|al[- ]?jazeera(\s+cargo)?|cargo\s*track|17\s*track|fedex|ups|naqel|zajil|eagle\s+freight(\s+express)?|blue\s*dart|dtdc)\b/gi;
/** a place that names one of this shipment's agents is not shown at all */
const namesAgent = (place, agents) => agents.some(a => { const w = String(a || '').toLowerCase().split(/\W+/).filter(x => x.length >= 4); return w.length && w.some(x => place.toLowerCase().includes(x)); });

/** carrier scan places in plain words: "Muscat GW" -> "Muscat", "Muscat - OM" -> "Muscat", "Chiplun_Walope_D (Maharashtra)" -> "Chiplun" */
export function tidyPlace(raw) {
    let t = String(raw || '').trim();
    if (t.includes('_')) t = t.split('_')[0];                                       // Delhivery facility codes
    t = t.replace(/([a-z])([A-Z])/g, '$1 $2');                                     // "BathaBorder" -> "Batha Border"
    t = t.replace(/\([^)]*\)/g, ' ')                                                // "(Maharashtra)"
        .replace(/\s+-\s+[A-Z]{2,3}$/, '')                                          // "- OM" country code
        .replace(/,\s*[A-Z]{2}$/, '')                                               // ", OM" country code
        .replace(CARRIERS, ' ')                                                     // carrier names never reach customers
        .replace(/\b(GW|gateway|hub|st|station|facility|dc|sc|branch|depot|terminal|warehouse|airport|office|sort(ing)?|cent(er|re)|processing)\b\.?/gi, ' ')
        .replace(/\s+/g, ' ').replace(/\s*,\s*$/, '').replace(/^\s*,\s*/, '').trim();
    return t.length >= 2 ? t : null;
}

/**
 * @param b      the booking (current_status_code, current_stage, booked_at, delivered_at)
 * @param events tracking events in any order ({ status_code, location, event_at })
 * @returns { stage 1-5, current step, headline, milestones[5], notice }
 */
export function customerJourney(b, events = [], towns = {}) {
    const agents = [b?.fwd_agent, b?.delivery_agent].filter(Boolean);
    const asc = [...events].filter(e => e && e.event_at).sort((x, y) => String(x.event_at).localeCompare(String(y.event_at)));
    const keys = MILESTONES.map(m => m.key);
    const first = {};                                   // each step once: when it was first reached
    const updates = Object.fromEntries(keys.map(k => [k, []]));
    let at = 'booked';                                  // the step the parcel is in, as the events go by
    for (const e of asc) {
        const k = OF[e.status_code];
        if (k && keys.indexOf(k) >= keys.indexOf(at)) at = k;
        const step = k || (EXCEPTION.has(e.status_code) ? at : null);
        if (!step) continue;
        let place = placeOf(e.location, towns, step === 'booked' || step === 'origin');
        if (place && namesAgent(place, agents)) place = null;
        if (k && !first[k]) first[k] = { at: e.event_at, place };
        let say = SAY[e.status_code];
        if (e.status_code === 'OUTBOUND_HUB') {
            const town = (String(e.remark || '').match(/^\s*To:\s*([A-Za-z][A-Za-z .'-]{1,30})\s*$/i) || [])[1];
            const t = town && placeOf(town, towns, true);
            if (t && !namesAgent(t, agents)) say = `On its way to our ${t} hub`;
        }
        if (!say) continue;
        const list = updates[step], prev = list[list.length - 1];
        if (prev && prev.title === say) { if (!prev.place && place) prev.place = place; continue; }   // same news twice: once
        list.push({ title: say, at: e.event_at, place, alert: EXCEPTION.has(e.status_code) || undefined });
    }
    let reached = Math.max(-1, ...Object.keys(first).map(k => keys.indexOf(k)));
    const fromStatus = OF[b?.current_status_code] || BY_STAGE[b?.current_stage];
    if (fromStatus) reached = Math.max(reached, keys.indexOf(fromStatus));
    if (reached < 0) reached = 0;
    if (b?.booked_at && !first.booked) first.booked = { at: b.booked_at, place: null };
    if (b?.delivered_at && reached === keys.length - 1 && !first.delivered) first.delivered = { at: b.delivered_at, place: null };
    // no place recorded: the first two steps happen in the origin city, the last two in the destination city
    const from = b?.origin_city || null, to = b?.dest_city || null;
    const fallback = { booked: from, origin: from, lastmile: to, delivered: to };
    const notice = NOTICE[b?.current_status_code] || null;
    const current = MILESTONES[reached];
    const milestones = MILESTONES.map((m, i) => ({
        key: m.key, title: m.title,
        note: i === reached && NOW[b?.current_status_code] ? NOW[b.current_status_code] : m.note,
        done: i <= reached, current: i === reached,
        at: i <= reached ? first[m.key]?.at || null : null,
        place: i <= reached ? first[m.key]?.place || fallback[m.key] || null : null,
        updates: i <= reached ? updates[m.key] : []
    }));
    return { stage: reached + 1, current, headline: notice ? notice.text : milestones[reached].note, milestones, notice };
}

/** Shipments imported from Al-Farha Online were booked on the order date, not the day they reached the ERP.
 *  When the order date is earlier, the customer sees that date (day only: the order has no time). */
const muscatDay = (ts) => new Date(ts).toLocaleDateString('en-CA', { timeZone: 'Asia/Muscat' });
export function bookedDay(b) {
    const od = String(b?.order_date || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(od) || Number.isNaN(Date.parse(od))) return null;
    return !b.booked_at || od < muscatDay(b.booked_at) ? od : null;
}
export function withOrderDate(j, b) {
    const day = bookedDay(b);
    if (!day) return j;
    const later = (at) => at && String(at).slice(0, 10) !== day && muscatDay(at) > day;
    return { ...j, milestones: j.milestones.map(m => m.key !== 'booked' ? m : {
        ...m, at: later(m.at) || !m.at ? day : m.at,
        updates: (m.updates || []).map(u => later(u.at) ? { ...u, at: day } : u)
    }) };
}
