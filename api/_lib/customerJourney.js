// What a customer sees about their shipment. The company records many internal steps (sorting, consolidation, agent
// hand-overs, carrier scans, remarks); customers see only five clear steps:
//   Booked > Origin > In transit > Last mile > Delivered
// each once, with a friendly line, the town and the time. Never the raw records, codes, branch codes, agents or notes.

export const MILESTONES = [
    { key: 'booked',    title: 'Booked',     note: 'Your booking is confirmed. We have your shipment details.' },
    { key: 'origin',    title: 'Origin',     note: 'Your parcel is safely with us and being prepared to fly.' },
    { key: 'transit',   title: 'In transit', note: 'Your parcel has left and is travelling to the destination country.' },
    { key: 'lastmile',  title: 'Last mile',  note: 'Your parcel has arrived and is with our delivery team.' },
    { key: 'delivered', title: 'Delivered',  note: 'Your parcel has been delivered. Thank you for choosing Al-Farha Cargo!' }
];

// status code -> step. Codes not listed (pickup assigned, sorting, consolidation, agent assignment, reviews...) are
// internal and never shown on their own.
const OF = {
    BOOKED: 'booked',
    PICKED_UP: 'origin', RECEIVED_BRANCH: 'origin', ARRIVED_ORIGIN_HUB: 'origin',
    HANDED_TO_AGENT: 'transit', DEPARTED_ORIGIN: 'transit', IN_TRANSIT: 'transit', ARRIVED_TRANSIT_HUB: 'transit',
    ARRIVED_DEST_PORT: 'transit', IMPORT_CUSTOMS: 'transit', IMPORT_CLEARED: 'transit',
    ARRIVED_DEST_HUB: 'lastmile', ASSIGNED_DELIVERY_AGENT: 'lastmile', OUT_FOR_DELIVERY: 'lastmile', READY_FOR_COLLECTION: 'lastmile',
    DELIVERED: 'delivered', REVIEW_REQUESTED: 'delivered', REVIEWED: 'delivered'
};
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
    return t === t.toUpperCase() ? titleCase(t) : t;                     // "BUJUMBURA, BURUNDI" -> "Bujumbura, Burundi"
}

/**
 * @param b      the booking (current_status_code, current_stage, booked_at, delivered_at)
 * @param events tracking events in any order ({ status_code, location, event_at })
 * @returns { stage 1-5, current step, headline, milestones[5], notice }
 */
export function customerJourney(b, events = [], towns = {}) {
    const asc = [...events].filter(e => e && e.event_at).sort((x, y) => String(x.event_at).localeCompare(String(y.event_at)));
    const first = {};                                   // each step once: when it was first reached
    for (const e of asc) {
        const k = OF[e.status_code];
        if (k && !first[k]) first[k] = { at: e.event_at, place: placeOf(e.location, towns, k === 'booked' || k === 'origin') };
    }
    const keys = MILESTONES.map(m => m.key);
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
        place: i <= reached ? first[m.key]?.place || fallback[m.key] || null : null
    }));
    return { stage: reached + 1, current, headline: notice ? notice.text : milestones[reached].note, milestones, notice };
}
