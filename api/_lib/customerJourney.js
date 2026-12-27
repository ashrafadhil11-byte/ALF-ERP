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
    SORTING: 'origin', CONSOLIDATED: 'origin', ASSIGNED_TO_AGENT: 'origin', DEPARTED_HUB: 'origin', EXPORT_CUSTOMS: 'origin', EXPORT_CLEARED: 'origin',
    HANDED_TO_AGENT: 'transit', CARRIER_COLLECTED: 'transit', DEPARTED_ORIGIN: 'transit', IN_TRANSIT: 'transit', CUSTOMS_DOCS_UPDATED: 'transit', ARRIVED_TRANSIT_HUB: 'transit',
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
    SORTING: 'Packed and prepared for shipping', CONSOLIDATED: 'Packed and prepared for shipping', ASSIGNED_TO_AGENT: 'Prepared for departure', DEPARTED_HUB: 'Left our hub',
    EXPORT_CUSTOMS: 'Export customs check', EXPORT_CLEARED: 'Cleared export customs',
    HANDED_TO_AGENT: 'Handed over for the flight', CARRIER_COLLECTED: 'Arrived at sorting hub', DEPARTED_ORIGIN: 'Departed', IN_TRANSIT: 'In transit', CUSTOMS_DOCS_UPDATED: 'Customs paperwork updated', ARRIVED_TRANSIT_HUB: 'Arrived at a transit hub',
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

// ---------------------------------------------------------------------
//  CARRIER UPDATES IN OUR WORDS (SMSA, DHL, Aramex, Delhivery and the rest)
//  The carrier's own text is never shown. First matching rule wins:
//    [pattern, customer line, step hint, alert]   step hint: the earliest step this news can belong to
//    [pattern, HIDE]                               internal (record created, SMS / calls sent, weights ...)
//  A carrier update that matches nothing falls back to its status code, or stays hidden.
// ---------------------------------------------------------------------
const HIDE = null;
export const CARRIER_SAY = [
    // ERP-only: the carrier's first record, notifications, contact attempts, address chatter
    [/record created|information received|not received yet|manifest|weight captured|pickup attempt/i, HIDE],
    [/sms sent|whatsapp|notification sent|email|call attempt|delivery method set|customer contacted - delivery address updated/i, HIDE],
    [/\b(sent to|received by) the delivery partner|third party service/i, 'With our local delivery team', 'lastmile'],
    // delivered / returned
    [/must collect|awaiting collection|ready for (pick ?up|collection)|available for (pick ?up|collection)/i, 'Ready for collection at the local branch', 'lastmile'],
    [/return(ed|ing)? to (shipper|sender)/i, 'Being returned to the sender', null, true],
    [/not delivered|undeliver/i, 'Delivery attempted, we will try again', 'lastmile', true],
    [/\bdelivered\b/i, 'Delivered', 'delivered'],
    // problems at the door (before "out for delivery": SMSA writes "Attempted Delivery - ...")
    [/refused/i, 'Delivery attempted, the parcel was not accepted', 'lastmile', true],
    [/address is incorrect|incorrect address|address validation/i, 'Delivery on hold while the address is confirmed', 'lastmile', true],
    [/next business day/i, 'Delivery attempted, we will try again next working day', 'lastmile', true],
    [/could not be attempted/i, 'Delivery delayed, we will try again', 'lastmile', true],
    [/attempting to contact/i, 'On hold while we contact the receiver', 'lastmile', true],
    [/changed delivery address|rescheduled delivery|delivery rescheduled|rescheduled/i, 'Delivery rescheduled at the receiver\'s request', 'lastmile'],
    [/rerouted|new address/i, 'On its way to the updated delivery address', 'lastmile'],
    [/mobile off|no response|no answer|unable to contact|permanently closed/i, 'Delivery attempted, we could not reach the receiver', 'lastmile', true],
    [/attempt/i, 'Delivery attempted, we will try again', 'lastmile', true],
    [/out (for|with courier for) delivery|trip planned/i, 'Out for delivery', 'lastmile'],
    [/scheduled for delivery/i, 'Scheduled for delivery', 'lastmile'],
    [/under return process|departed .*origin facility/i, 'Moving between local delivery hubs', 'lastmile'],
    [/champion has contacted|customer responded/i, 'Receiver contacted to arrange delivery', 'lastmile'],
    // customs and duties
    [/awaiting for payment|payment of .*fees/i, 'On hold until import duties are paid', 'transit', true],
    [/payment is received/i, 'Import duties paid', 'transit'],
    [/missing (paperwork|documents)/i, 'On hold for documents, our team will contact you', null, true],
    [/inspection by customs|held (by|at) customs|customs hold/i, 'Held for a routine customs check', 'transit', true],
    [/customs released|cleared from customs|clearance (processing )?complete|import customs cleared/i, 'Cleared customs', 'transit'],
    [/arrived at destination country|under clearance/i, 'Arrived in the destination country', 'transit'],
    [/customs|clearance/i, 'In customs clearance', 'transit'],
    // delays and holds
    [/delay/i, 'A short delay, it will move again soon', null, true],
    [/on hold/i, 'Briefly on hold, our team is on it', null, true],
    // moving through the network
    [/arrived (at )?(the )?delivery facility|arrived at .*delivery facility|forwarded to delivery office/i, 'Arrived at the delivery hub', 'lastmile'],
    [/remote area/i, 'Forwarded to the local sorting hub', 'transit'],
    [/departed at the border/i, 'Crossed the border, heading to the destination', 'transit'],
    [/departed origin country/i, 'Departed on its international journey', 'transit'],
    [/transit hub/i, 'Arrived at a transit hub', 'transit'],
    [/next planned movement/i, 'Booked on the next departure', 'transit'],
    [/collected by|picked up|first seen|arrived at sorting hub|received at .*(sorting|origin)|origin sorting/i, 'Arrived at sorting hub', 'transit'],
    [/depart|left for next/i, 'Departed the hub', 'transit'],
    [/processed|processing/i, 'Processed at a sorting hub', 'transit'],
    [/arrived|received at|bag received/i, 'Arrived at a sorting hub', 'transit'],
    [/in transit/i, 'In transit', 'transit']
];
// ---------------------------------------------------------------------
//  WHICH COUNTRY A SCAN HAPPENED IN: so a hub arrival reads "sorting hub" (origin country), "transit hub"
//  (a country on the way) or "destination hub" (the receiver's country). Unknown country = the plain words.
// ---------------------------------------------------------------------
const COUNTRY_WORDS = [
    ['oman', /\b(oman|muscat|salalah|sohar|duqm|nizwa|sur|ibri|barka|seeb|thumrait)\b/],
    ['united arab emirates', /\b(united arab emirates|u\.?a\.?e|dubai|jafza|jebel ali|abu dhabi|sharjah|ajman|al ain|fujairah|ras al khaimah)\b/],
    ['saudi arabia', /\b(saudi|ksa|riyadh|jeddah|dammam|makkah|mecca|madinah|medina|buraidah|khubar|khobar|dhahran|yanbu|taif|tabuk|abha|hail|jubail|batha ?border|qassim)\b/],
    ['qatar', /\b(qatar|doha)\b/], ['kuwait', /\bkuwait\b/], ['bahrain', /\b(bahrain|manama)\b/],
    ['india', /\b(india|delhi|mumbai|bombay|bangalore|bengaluru|chennai|hyderabad|kolkata|cochin|kochi|ahmedabad|patna|gurgaon|lucknow|karnataka|kerala|tamil nadu|haryana|uttar pradesh|maharashtra|gujarat|bihar|odisha|punjab|rajasthan|telangana|andhra pradesh|west bengal|madhya pradesh|uttarakhand|jharkhand|assam|goa)\b/],
    ['pakistan', /\b(pakistan|lahore|karachi|islamabad)\b/], ['bangladesh', /\b(bangladesh|dhaka|chittagong)\b/],
    ['nepal', /\b(nepal|kathmandu)\b/], ['sri lanka', /\b(sri lanka|colombo)\b/], ['burundi', /\b(burundi|bujumbura)\b/],
    ['united kingdom', /\b(united kingdom|uk|london|heathrow|east midlands|stansted)\b/], ['germany', /\b(germany|leipzig)\b/],
    ['hungary', /\b(hungary|budapest)\b/], ['romania', /\b(romania|timisoara)\b/], ['hong kong', /\bhong kong\b/],
    ['united states', /\b(usa|united states|cincinnati)\b/], ['canada', /\bcanada\b/], ['ireland', /\bireland\b/], ['armenia', /\b(armenia|yerevan)\b/]
];
export const countryOf = (raw) => {
    const t = String(raw || '').toLowerCase().replace(/([a-z])(?=border)/, '$1 ');
    return t ? (COUNTRY_WORDS.find(([, re]) => re.test(t)) || [])[0] || null : null;
};
const ARRIVED = new Set(['Arrived at sorting hub', 'Arrived at a sorting hub', 'Arrived at a transit hub']);
/** a hub arrival or departure, worded by the country it happened in */
function byCountry(say, location, b) {
    const here = countryOf(location), from = countryOf(b?.origin_country), to = countryOf(b?.dest_country);
    if (!here) return say;
    // only call it a transit hub when both ends are known and this is neither
    if (ARRIVED.has(say)) return here === from ? 'Arrived at sorting hub' : here === to ? 'Arrived at destination hub' : from && to ? 'Arrived at transit hub' : say;
    if (say === 'Departed on its international journey' && from && here !== from) return here === to ? 'Departed the destination hub' : to ? 'Departed the transit hub' : say;
    return say;
}

/** a carrier's text -> { say, hint, alert } in our words; HIDE when it is internal; undefined when no rule knows it */
/** A carrier's hold, in our words for its reason ("On hold awaiting for payment of shipment related fees" ->
 *  "On hold until import duties are paid") instead of the plain "Briefly on hold". */
function holdSay(e) {
    if (e?.source !== 'carrier_api' || !EXCEPTION.has(e.status_code)) return null;
    const c = carrierSay(e.remark);
    return c && c.alert ? c.say : null;
}

export function carrierSay(text) {
    const t = String(text || '').replace(/\s+/g, ' ');
    const r = CARRIER_SAY.find(([re]) => re.test(t));
    if (!r) return undefined;
    return r[1] === HIDE ? HIDE : { say: r[1], hint: r[2] || null, alert: r[3] || undefined };
}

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
export function customerJourney(b, events = [], towns = {}, opts = {}) {
    const agents = [b?.fwd_agent, b?.delivery_agent].filter(Boolean);
    const asc = [...events].filter(e => e && e.event_at).sort((x, y) => String(x.event_at).localeCompare(String(y.event_at)));
    const keys = MILESTONES.map(m => m.key);
    const first = {};                                   // each step once: when it was first reached
    const updates = Object.fromEntries(keys.map(k => [k, []]));
    let atAll = 'booked';                               // the step the parcel is in, as the events go by
    const atBox = {};                                   // ... and each box's, when boxes move separately
    const further = (a, k) => keys.indexOf(k) > keys.indexOf(a) ? k : a;
    for (const e of asc) {
        // a carrier's update the sync kept without a code: our own words for its text (coded ones use SAY below)
        const c = e.source === 'carrier_api' && !e.status_code ? carrierSay(e.status) : undefined;
        if (c === HIDE) continue;
        const mine = Array.isArray(e.pieces) && e.pieces.length ? e.pieces : null;
        const at = mine ? mine.map(n => atBox[n] || atAll).reduce(further) : atAll;
        let k = OF[e.status_code];
        if (!k && c?.hint && !c.alert) k = further(at, c.hint);
        if (k && keys.indexOf(k) >= keys.indexOf(at)) {
            if (mine) for (const n of mine) atBox[n] = further(atBox[n] || atAll, k);
            else { atAll = further(atAll, k); for (const n of Object.keys(atBox)) atBox[n] = further(atBox[n], k); }
        }
        const step = k || (EXCEPTION.has(e.status_code) || c ? at : null);
        if (!step) continue;
        let place = placeOf(e.location, towns, step === 'booked' || step === 'origin');
        if (place && namesAgent(place, agents)) place = null;
        if (k && !first[k]) first[k] = { at: e.event_at, place };
        let say = c?.say || holdSay(e) || SAY[e.status_code];
        if (say && (c || e.status_code === 'CARRIER_COLLECTED')) say = byCountry(say, e.location, b);
        if (e.status_code === 'OUTBOUND_HUB') {
            const town = (String(e.remark || '').match(/^\s*To:\s*([A-Za-z][A-Za-z .'-]{1,30})\s*$/i) || [])[1];
            const t = town && placeOf(town, towns, true);
            if (t && !namesAgent(t, agents)) say = `On its way to our ${t} hub`;
        }
        if (!say) continue;
        const list = updates[step], prev = list[list.length - 1];
        // which boxes this update was for (only when not every box: boxes of one shipment can move separately)
        const boxes = Array.isArray(e.pieces) && e.pieces.length ? [...e.pieces].sort((x, y) => x - y) : undefined;
        const same = (u) => String(u.boxes || '') === String(boxes || '');
        // same news twice in the same place: once (a new town is new news: Dubai, then Leipzig)
        if (prev && prev.title === say && same(prev) && (!prev.place || !place || prev.place === place)) { if (!prev.place && place) prev.place = place; continue; }
        // the same hub arrival in the same town twice in a step (carrier pick-up scan + its sorting scan): once
        if (say.startsWith('Arrived at') && list.some(u => u.title === say && same(u) && (u.place || null) === (place || null))) continue;
        list.push({ title: say, at: e.event_at, place, boxes, alert: EXCEPTION.has(e.status_code) || c?.alert || undefined });
    }
    let reached = Math.max(-1, ...Object.keys(first).map(k => keys.indexOf(k)));
    const fromStatus = OF[b?.current_status_code] || BY_STAGE[b?.current_stage];
    if (fromStatus) reached = Math.max(reached, keys.indexOf(fromStatus));
    if (reached < 0) reached = 0;
    if (Number.isInteger(opts.reached)) reached = opts.reached;          // boxes moving separately: the box furthest behind
    const ahead = new Set(opts.ahead || []);                               // steps some boxes reached beyond that
    if (b?.booked_at && !first.booked) first.booked = { at: b.booked_at, place: null };
    if (b?.delivered_at && reached === keys.length - 1 && !first.delivered) first.delivered = { at: b.delivered_at, place: null };
    // no place recorded: the first two steps happen in the origin city, the last two in the destination city
    const from = b?.origin_city || null, to = b?.dest_city || null;
    const fallback = { booked: from, origin: from, lastmile: to, delivered: to };
    const notice = NOTICE[b?.current_status_code] || null;
    const current = MILESTONES[reached];
    // a step the parcel (or some of its boxes) is still in shows its latest scan; a step it has passed, when it got there
    const latest = (k) => [...updates[k]].reverse().find(u => u.place) || null;
    const head = (m, i) => (i === reached || (i > reached && ahead.has(m.key))) && latest(m.key) || first[m.key] || null;
    const milestones = MILESTONES.map((m, i) => ({
        key: m.key, title: m.title,
        note: i === reached && NOW[b?.current_status_code] ? NOW[b.current_status_code] : m.note,
        done: i <= reached, current: i === reached,
        ...(i > reached && ahead.has(m.key) ? { ahead: true } : {}),
        at: i <= reached || ahead.has(m.key) ? head(m, i)?.at || null : null,
        place: i <= reached || ahead.has(m.key) ? head(m, i)?.place || fallback[m.key] || null : null,
        updates: i <= reached || ahead.has(m.key) ? updates[m.key] : []
    }));
    return { stage: reached + 1, current, headline: notice ? notice.text : milestones[reached].note, milestones, notice };
}

// ---------------------------------------------------------------------
//  BOXES MOVING SEPARATELY: e.g. 1 of 3 boxes with the local delivery team (or delivered), the other 2 still on the way.
//  The page then shows each group of boxes that share a status, how many boxes are at each step, and
//  "Partially delivered" / "Moving separately". The shipment's step is the step of the box furthest behind.
//  Never the delivery agent or its docket (a box's own agent stays in the ERP).
// ---------------------------------------------------------------------
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const lower = (t) => t.charAt(0).toLowerCase() + t.slice(1);

/**
 * @param b       the booking (as customerJourney)
 * @param events  tracking events ({ status_code, location, event_at, pieces? })
 * @param pieces  the shipment's boxes ({ piece_no, weight, status_code })
 * @returns null when every box is at the same status; else
 *   { journey (customerJourney, step = the box furthest behind, milestones with boxes counts),
 *     status, headline, boxes: { total, delivered, groups[{ boxes[], weight, step, stage, title, at, place, alert? }] } }
 */
export function splitJourney(b, events = [], pieces = [], towns = {}) {
    const bx = (pieces || []).filter(p => p && Number.isInteger(p.piece_no)).sort((x, y) => x.piece_no - y.piece_no);
    const codes = [...new Set(bx.map(p => p.status_code || ''))];
    if (bx.length < 2 || codes.length < 2) return null;
    const keys = MILESTONES.map(m => m.key);
    const evs = [...events].filter(e => e && e.event_at && e.status_code).sort((x, y) => String(y.event_at).localeCompare(String(x.event_at)));
    const forBox = (n) => (e) => !Array.isArray(e.pieces) || !e.pieces.length || e.pieces.includes(n);
    // each box's step: its status, or (a hold / failed attempt) the step its own updates had reached
    const stepOf = (p) => {
        if (OF[p.status_code]) return OF[p.status_code];
        const mine = evs.filter(forBox(p.piece_no)).map(e => OF[e.status_code]).filter(Boolean);
        return mine.reduce((a, k) => keys.indexOf(k) > keys.indexOf(a) ? k : a, 'booked');
    };
    const groups = codes.map(code => {
        const list = bx.filter(p => (p.status_code || '') === code);
        const step = stepOf(list[0]);
        const last = evs.find(e => e.status_code === code && (!Array.isArray(e.pieces) || !e.pieces.length || e.pieces.some(n => list.some(p => p.piece_no === n))));
        let place = last ? placeOf(last.location, towns, step === 'booked' || step === 'origin') : null;
        if (place && namesAgent(place, [b?.fwd_agent, b?.delivery_agent].filter(Boolean))) place = null;
        return {
            boxes: list.map(p => p.piece_no),
            weight: Math.round(list.reduce((s, p) => s + (+p.weight || 0), 0) * 100) / 100,
            step, stage: keys.indexOf(step) + 1,
            title: (code === 'BOOKED' ? 'Booked' : (last && holdSay(last)) || SAY[code]) || MILESTONES[keys.indexOf(step)].title,
            at: last?.event_at || null, place: place || null,
            ...(EXCEPTION.has(code) ? { alert: true } : {})
        };
    }).sort((x, y) => y.stage - x.stage || x.boxes[0] - y.boxes[0]);     // furthest along first
    const slowest = Math.min(...groups.map(g => g.stage)) - 1;
    const count = Object.fromEntries(keys.map(k => [k, 0]));
    for (const g of groups) count[g.step] += g.boxes.length;
    const furthest = Math.max(...groups.map(g => g.stage)) - 1;            // steps between: some boxes passed through them
    const j = customerJourney(b, events, towns, { reached: slowest, ahead: keys.filter((k, i) => i > slowest && i <= furthest) });
    j.milestones = j.milestones.map(m => count[m.key] ? { ...m, boxes: count[m.key] } : m);
    const total = bx.length;
    const delivered = groups.filter(g => g.step === 'delivered').reduce((s, g) => s + g.boxes.length, 0);
    const rest = total - delivered;
    const status = delivered ? 'Partially delivered' : 'Moving separately';
    const headline = j.notice ? j.notice.text : delivered
        ? `${delivered} of your ${total} boxes ${delivered === 1 ? 'has' : 'have'} been delivered. The other ${rest} ${rest === 1 ? 'is' : 'are'} on ${rest === 1 ? 'its' : 'their'} way.`
        : `Your ${total} boxes are travelling separately: ${groups.map(g => `${plural(g.boxes.length, 'box', 'boxes')} ${lower(g.title)}`).join(', ')}.`;
    return { journey: j, status, headline, boxes: { total, delivered, groups } };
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
