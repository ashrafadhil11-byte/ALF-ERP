// =====================================================================
//  api/_lib/integrations/connectors.js
//  ALL 3rd-party APIs live in this one file. Add or change an API here.
// =====================================================================
//
//  HOW TO ADD A NEW API
//  1. Copy the TEMPLATE at the bottom, give it an id (e.g. `fedex`).
//  2. Fill in baseUrl, secrets, headers and endpoints.
//  3. Push to GitHub → Vercel deploys it.
//  4. Admin → Integrations → "Add API", pick your connector, paste the key, tick Active, press Test.
//
//  From any API file, call it with:
//     import { callApi } from './_lib/integrations/http.js';
//     const data = await callApi('fedex', 'track', { awb: '123' });
//
//  FIELDS
//   label          name shown in the admin page
//   kinds          'order_source' | 'carrier' | 'notification' | 'ai' | 'other'
//   baseUrl        default URL (can be overridden per integration in the admin page)
//   fallbackUrls   tried in order if the base URL fails (network error / 5xx / 404)
//   secrets        { fieldName: 'ENV_VAR_NAME' } — value comes from the admin page first,
//                  then from the Vercel env var. NEVER write real keys in this file.
//   config         non-secret settings with defaults, editable in the admin page
//   headers(ctx)   headers sent on every call; ctx = { params, secrets, config }
//   endpoints      { name: { method, path, query(ctx), body(ctx), headers(ctx), isOk(data,res), parse(data,ctx), timeoutMs } }
//                  path can be a string or ctx => string. body: object → JSON, string → sent as is (XML etc.)
//   testInput      label for the input box next to the Test button (e.g. 'Order no.')
//   test({ call, input })  what the Test button does; return { ok, message, sample? }
//   postal         ADDRESS LOOKUP ONLY: { priority, covers(code, cc), lookup({ call }, code, cc) → places }
//                  places = [{ postOffice, city, state, postalCode, countryCode, street?, building?,
//                              additionalNumber?, shortAddress?, lat?, lng? }]
//                  /api/postal-lookup tries each connector whose covers() is true, lowest priority first,
//                  and returns the first non-empty result. New country = new connector here.
//   fetchEvents({ call }, awb)  CARRIERS ONLY: return the tracking events (any order):
//                  [{ at: ISO time, description, location, remark, code: <our status code or null> }]
//                  The carrier sync job uses this to update shipment statuses automatically.
//   booking        COURIERS WE CAN BOOK WITH: { name, agent, supplier, testUrl, hasKey, services, awbDigits, order(o, config), read(reply), found(reply) }
//                  plus the endpoints book, label and find (by our reference). Optional: liveUrl (when booking is another address than
//                  tracking), check(o) → what is wrong, and quotes(reply) with the endpoint rates and quote(o, config): prices first. Used by api/_routes/courier.js.
//
// =====================================================================

import { searchOman } from '../oman-places.js';

const enc = encodeURIComponent;
const clean = (v) => String(v ?? '').trim();
const smsaBookingKey = ({ secrets, params }) => ({ apikey: params.test ? secrets.test_key : secrets.booking_key || secrets.api_key });
// MyDHL API: a user name and password (Basic). Nothing else of the DHL connector uses them.
const dhlLogin = ({ secrets }) => ({ Authorization: `Basic ${Buffer.from(`${secrets.booking_user}:${secrets.booking_password}`).toString('base64')}` });
/** Splits a text into lines of at most n letters, between words. */
const lines = (s, n) => clean(s).split(/\s+/).reduce((out, w) => {
    if (out.length && `${out[out.length - 1]} ${w}`.length <= n) out[out.length - 1] += ` ${w}`; else if (w) out.push(w);
    return out;
}, []);
const dhlDate = (o) => {         // "2026-12-24T17:00:00 GMT+04:00", the branch's own time; an hour ahead, because DHL refuses a time that has passed
    const zone = o.sender.country_code === 'IN' ? ['+05:30', 5.5] : ['+04:00', 4];
    return `${new Date(Date.now() + (zone[1] + 1) * 36e5).toISOString().slice(0, 19)} GMT${zone[0]}`;
};
// DHL finds places in the Gulf countries by city, its own form has no postcode there: we send none (an Omani one came back as "origin location is invalid") and keep the code in the address text
const DHL_NO_POSTCODE = ['OM', 'AE', 'SA', 'KW', 'QA', 'BH'];
// places DHL does not know by name → the city it knows them under (checked on mydhl.express.dhl)
const DHL_CITY = { 'OM:al awqadain': 'Salalah' };
// only for our own branches: DHL has no name for Duqm, so its parcels start in Muscat. Never for a receiver, whose parcel would go to the wrong city.
const DHL_FROM_CITY = { ...DHL_CITY, 'OM:duqm': 'Muscat' };
const dhlPlace = (p, cities = DHL_CITY) => ({
    postalCode: DHL_NO_POSTCODE.includes(p.country_code) ? '' : clean(p.postal_code),
    cityName: (cities[`${p.country_code}:${clean(p.city).toLowerCase()}`] || clean(p.city)).slice(0, 45), countryCode: p.country_code
});
const dhlAddress = (p) => {
    const text = clean(p.address), code = clean(p.postal_code);
    return code && DHL_NO_POSTCODE.includes(p.country_code) && !text.includes(code) ? `${text} ${code}` : text;
};
const dhlBoxes = (o) => o.boxes.map(b => ({ weight: b.weight, dimensions: { length: b.l, width: b.w, height: b.h } }));
const properCase = (s) => clean(s).toLowerCase().replace(/\b\w/g, c => c.toUpperCase());
const first = (...vals) => vals.find(v => v !== undefined && v !== null && clean(v) !== '' && clean(v) !== '0');
const num = (v) => {
    const n = parseFloat(clean(v).replace(/[^0-9.]/g, ''));
    return Number.isFinite(n) ? n : null;
};

// ---------------------------------------------------------------------
//  CARRIER TEXT → OUR STATUS CODE
//  First matching rule wins. Edit freely; codes must exist in the status master.
//  No match = the event still shows on the timeline, but the shipment status doesn't change.
// ---------------------------------------------------------------------
export const CARRIER_STATUS_RULES = [
    // waiting at the carrier's branch for the receiver to collect it — "Customer Must Collect it Within 5 Days Before
    // Returning To Shipper" (SMSA) is a pickup notice, not a return
    [/customer must collect|must be collected|collect (it |the shipment )?within|(hold|held|kept|waiting) (at .{0,30})?for (customer |consignee )?collection/i, 'READY_FOR_COLLECTION'],
    [/not delivered|undeliver|unable to deliver|delivery (attempt|exception|failed)|attempted/i, 'DELIVERY_FAILED'],
    // a real return only: not "before returning to shipper" / "will be returned to shipper" (a warning)
    [/(?<!before |will be |to be |or )return(ed|ing)? to (shipper|sender|origin)/i, 'RETURNED_TO_SHIPPER'],
    [/\bdelivered\b/i, 'DELIVERED'],
    [/out for delivery|with delivery courier/i, 'OUT_FOR_DELIVERY'],
    [/ready for (pick ?up|collection)|available for (pick ?up|collection)|consignee collection|awaiting collection/i, 'READY_FOR_COLLECTION'],
    // DHL's note while the shipment is still moving ("Customs clearance status updated. Note - The Customs clearance
    // process may start while the shipment is in transit…"): "Customs Paperwork Updated", still in the In transit step
    // (migration 058), not waiting at customs
    [/clearance status updated|clearance process may start|may start while the shipment is in transit/i, 'CUSTOMS_DOCS_UPDATED'],
    [/customs (released|cleared)|clearance (complete|completed|processing complete)|released by customs/i, 'IMPORT_CLEARED'],
    [/held (by|at) customs|customs hold|customs (delay|inspection)/i, 'CUSTOMS_HOLD'],
    [/customs|clearance/i, 'IMPORT_CUSTOMS'],
    [/arrived (at )?(the )?(delivery|destination) (facility|hub|station)|arrived at destination/i, 'ARRIVED_DEST_HUB'],
    [/depart|in transit|transit|forwarded|processed at|arrived at (sort|hub|facility)/i, 'IN_TRANSIT'],
    [/on hold|shipment hold/i, 'ON_HOLD']
];

// ---------------------------------------------------------------------
//  THE CARRIER'S FIRST UPDATES, IN OUR WORDS (applied by the carrier sync before saving)
//  - "booked / manifested / info received / not received yet ..."  -> "Record Created with <carrier>" (ERP only:
//    no status code, so customers never see it)
//  - the first "picked up / collected / first seen / received at facility" of the forwarding carrier
//    -> CARRIER_COLLECTED: "Collected by Carrier" in the ERP, "Arrived at sorting hub" for customers
// ---------------------------------------------------------------------
export const RECORD_CREATED = /\b(booked|manifest(ed)?|label (created|printed)|(shipment )?(information|info|data|details) received|not received yet|pre-?alert|(order|shipment|awb|consignment) (created|placed|registered)|awaiting (pick ?up|collection) from|pending pick ?up|electronic(ally)? (submitted|transmitted))\b/i;
export const COLLECTED = /\b(first seen|collected|picked ?up|pick ?up (done|completed|successful)|shipment received|received at .*(facility|hub|origin|station|branch)|bag received|accepted at)\b/i;
export function tidyCarrierEvents(events, carrierName, forwardLeg = true) {
    const name = clean(carrierName) || 'Carrier';
    let collected = false;
    return [...(Array.isArray(events) ? events : [])]
        .sort((x, y) => String(x?.at || '').localeCompare(String(y?.at || '')))
        .map(e => {
            const t = clean(e?.description);
            if (!e?.code && RECORD_CREATED.test(t) && !/\bnot (delivered|collected|picked)/i.test(t) && !COLLECTED.test(t.replace(/not received yet/i, '')))
                return { ...e, description: `Record Created with ${name}`, code: null };
            if (forwardLeg && !collected && (!e?.code || e.code === 'IN_TRANSIT') && COLLECTED.test(t) && !/\bnot (received|collected|picked)/i.test(t)) {
                collected = true;
                return { ...e, description: `Collected by ${name}`, code: 'CARRIER_COLLECTED' };
            }
            return e;
        });
}

/**
 * The carrier's pieces → our boxes. A box keeps the piece it was given before; new pieces go to the free boxes in
 * box order. Only when the carrier has exactly as many pieces as we have boxes (otherwise its updates stay whole-shipment).
 * @param ids   the carrier's piece IDs, in its order
 * @param boxes [{ piece_no, carrier_piece_id }]
 * @returns { map: { pieceId: boxNo }, assign: [{ piece_no, carrier_piece_id }] (new links to save) } or null
 */
export function matchCarrierPieces(ids, boxes) {
    const list = [...new Set((ids || []).map(clean).filter(Boolean))];
    const bx = [...(boxes || [])].sort((a, b) => a.piece_no - b.piece_no);
    if (list.length < 2 || list.length !== bx.length) return null;
    const map = {};
    for (const b of bx) if (b.carrier_piece_id && list.includes(b.carrier_piece_id)) map[b.carrier_piece_id] = b.piece_no;
    const free = bx.filter(b => !Object.values(map).includes(b.piece_no));
    const assign = [];
    for (const id of list) {
        if (map[id]) continue;
        const b = free.shift();
        if (!b) return null;
        map[id] = b.piece_no;
        assign.push({ piece_no: b.piece_no, carrier_piece_id: id });
    }
    return { map, assign };
}

export function carrierTextToStatus(text) {
    const t = String(text || '');
    if (/not received yet from shipper/i.test(t)) return null;
    const rule = CARRIER_STATUS_RULES.find(([re]) => re.test(t));
    return rule ? rule[1] : null;
}

/** Which connector tracks a shipment, from the forwarding agent name entered on "Handed to Forwarding Agent". */
export function carrierForAgent(agent) {
    const a = String(agent || '').toUpperCase();
    if (a.includes('SMSA')) return 'smsa';
    if (a.includes('DELHIVERY')) return 'delhivery';
    if (a.includes('ARAMEX')) return 'aramex';
    if (a.includes('DHL')) return 'dhl';
    if (a.includes('JAZEERA') || a.includes('JAZIRA')) return 'aljazeera';                       // Al-Jazeera Cargo (forwarding)
    if (/CARGO\s*TRACK|EAGLE\s*FREIGHT/.test(a)) return 'cargotrack';                           // Cargo Track (delivery, India)
    return '17track'; // FedEx, UPS, India Post, etc. — 17Track covers most carriers
}

/**
 * Payment as Al-Farha Online reports it — read when their order API sends it (today it does not; these are the field
 * names to ask for): payment_status paid | partial | pending, paid_amount, payment_mode cash | card | bank.
 * → { status: 'paid' | 'partial' | 'unpaid' | null, paid: number | null, method: 'cash' | 'card' | 'bank_transfer' | null }
 */
export function alfarhaPayment(o = {}) {
    const s = String(o.payment_status ?? o.pay_status ?? o.paid_status ?? o.paymentstatus ?? '').trim().toLowerCase();
    const n = (v) => { const x = parseFloat(String(v ?? '').replace(/[^0-9.]/g, '')); return Number.isFinite(x) ? x : null; };
    const paid = n(o.paid_amount ?? o.amount_paid ?? o.received_amount ?? o.paid);
    const m = String(o.payment_mode ?? o.payment_method ?? o.pay_mode ?? o.paymentmode ?? '').trim().toLowerCase();
    const method = /card|visa|master|pos/.test(m) ? 'card' : /bank|transfer|online|neft|upi/.test(m) ? 'bank_transfer' : /cash/.test(m) ? 'cash' : null;
    const status = /^(paid|full|complete|completed|success)/.test(s) ? 'paid' : /part/.test(s) ? 'partial' : /pend|unpaid|due|not/.test(s) ? 'unpaid'
        : paid > 0 ? 'partial' : null;
    return { status, paid, method };
}

// Al-Farha Online sends phone numbers without the country code ("91607441", "6201902617"): the code comes from the
// order's country (sender: order_from, receiver: receiver_country). [dial code, national length (0 = any)]
const DIAL = {
    oman: ['968', 8], india: ['91', 10], nepal: ['977', 10], pakistan: ['92', 10], bangladesh: ['880', 10], 'sri lanka': ['94', 9],
    philippines: ['63', 10], indonesia: ['62', 0], 'united arab emirates': ['971', 9], uae: ['971', 9], 'saudi arabia': ['966', 9], ksa: ['966', 9],
    qatar: ['974', 8], kuwait: ['965', 8], bahrain: ['973', 8], yemen: ['967', 9], egypt: ['20', 10], sudan: ['249', 9], ethiopia: ['251', 9],
    kenya: ['254', 9], uganda: ['256', 9], tanzania: ['255', 9], somalia: ['252', 0], afghanistan: ['93', 9], myanmar: ['95', 0], jordan: ['962', 9],
    syria: ['963', 9], lebanon: ['961', 0], iran: ['98', 10], iraq: ['964', 10], thailand: ['66', 9], malaysia: ['60', 0], vietnam: ['84', 9],
    'united kingdom': ['44', 10], uk: ['44', 10], 'united states': ['1', 10], usa: ['1', 10], canada: ['1', 10], australia: ['61', 9]
};
/** "6201902617" + "India" → "+91 6201902617"; a number that already has a code keeps it; unknown country → as sent */
export function alfarhaPhone(v, country) {
    let t = String(v ?? '').trim().replace(/^'/, '');
    if (!t) return null;
    if (/^(\+|00)/.test(t)) { const d = t.replace(/^00/, '').replace(/\D/g, ''); return d ? `+${d}` : null; }
    let d = t.replace(/\D/g, '').replace(/^0+/, '');                                                                          // trunk 0
    if (!d) return null;
    const hit = DIAL[String(country ?? '').trim().toLowerCase()];
    if (!hit) return d;
    const [code, len] = hit;
    if (d.startsWith(code) && (len ? d.length === code.length + len : d.length > code.length + 7)) d = d.slice(code.length);   // sent with its code, no +
    else if (len && d.length !== len) {
        // too long / short for this country: another country's number sent with its own code and no + (a Saudi
        // "966506210546" on an Oman order) keeps that code, not this one
        const other = foreignDial(d);
        if (other) return `+${other[0]} ${d.slice(other[0].length)}`;
    }
    return `+${code} ${d}`;
}
/** "966506210546" → ['966', 9]: the known code (longest first) whose national length fits exactly, else null */
function foreignDial(d) {
    const fits = [...new Map(Object.values(DIAL).map(x => [x[0], x])).values()]
        .filter(([c, n]) => n && d.startsWith(c) && d.length === c.length + n)
        .sort((a, b) => b[0].length - a[0].length);
    return fits[0] || null;
}
/** Al-Farha Online "order_item": [{ items: "CLOTHS, UTENSILLS,", unit: "KG" }] → "Cloths, Utensills" (the shipment's contents) */
export function alfarhaItems(resp = {}) {
    const list = Array.isArray(resp?.order_item) ? resp.order_item : [];
    const words = list.flatMap(i => String(i?.items ?? i?.item ?? '').split(/[,;\n]+/)).map(x => x.replace(/\s+/g, ' ').trim()).filter(Boolean);
    return [...new Set(words.map(w => w.toLowerCase()))].map(w => w.replace(/\b\w/g, c => c.toUpperCase())).join(', ').slice(0, 500) || null;
}

// Saudi National Address short address: 4 letters + 4 digits, e.g. RAAA2919
/** Al-Farha Online "order_box" (top level, beside data): [{ box_num, o_box_weight, o_box_packed_items }] → the booking's
 *  boxes in box order, same shape as a counter booking ({ weight, l, w, h, vol }). Empty when the order has no box list. */
export function alfarhaBoxes(resp = {}) {
    const list = Array.isArray(resp?.order_box) ? resp.order_box : [];
    return list.filter(b => b && typeof b === 'object').sort((a, b) => (+a.box_num || 0) - (+b.box_num || 0))
        .map(b => ({ weight: Number.isFinite(+b.o_box_weight) && +b.o_box_weight > 0 ? +b.o_box_weight : null, l: 0, w: 0, h: 0, vol: null }));
}
/** a box's packed items in whatever form their API sends ("3 shirts, 2 shoes" / "shirts x3" / lines / an array) → [{ item, qty }] */
export function packedItems(v) {
    if (v == null || v === '') return [];
    const parts = Array.isArray(v) ? v : String(v).split(/[\n;,]+/);
    return parts.map(p => {
        if (p && typeof p === 'object') {
            const item = String(p.item ?? p.name ?? p.description ?? '').trim();
            const qty = +(p.qty ?? p.quantity ?? p.count ?? 1) || 1;
            return item ? { item: item.slice(0, 120), qty } : null;
        }
        const t = String(p ?? '').replace(/\s+/g, ' ').trim();
        if (!t) return null;
        let m = t.match(/^(\d+(?:\.\d+)?)\s*(?:x|×|pcs?|nos?\.?)?\s+(.+)$/i);           // "3 shirts", "3 x shirts", "3 pcs shirts"
        if (m) return { item: m[2].slice(0, 120), qty: +m[1] || 1 };
        m = t.match(/^(.+?)\s*(?:x|×|-|:|\()\s*(\d+(?:\.\d+)?)\s*(?:pcs?|nos?\.?)?\)?$/i);   // "shirts x3", "shirts - 3", "shirts (3)"
        if (m) return { item: m[1].trim().slice(0, 120), qty: +m[2] || 1 };
        return { item: t.slice(0, 120), qty: 1 };
    }).filter(x => x && x.item);
}

export const SA_SHORT = /^[A-Z]{4}\d{4}$/i;
// Countries zippopotam.us covers
const ZIPPO = new Set('AD AR AS AT AU BD BE BG BR CA CH CZ DE DK DO ES FI FO FR GB GF GG GL GP GT GU HR HU IM IN IS IT JE JP LI LK LT LU MC MD MH MK MP MQ MX MY NL NO NZ PH PK PL PM PR PT RE RU SE SI SJ SK SM TH TR US VA VI YT ZA'.split(' '));

const toIso = (v) => {
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
};
/** a local time without zone ("2026-11-20T18:45:00") + its zone ("+03:00") → ISO; a time that has a zone keeps it */
export const zonedIso = (v, zone) => {
    const s = String(v || '').trim();
    const z = String(zone || '').trim();
    if (s && /^[+-]\d{2}:?\d{2}$/.test(z) && !/(Z|[+-]\d{2}:?\d{2})$/i.test(s)) return toIso(s + (z.includes(':') ? z : z.slice(0, 3) + ':' + z.slice(3)));
    return toIso(s);
};

export default {

    // -----------------------------------------------------------------
    //  Al-Farha Online — order details (booking source)
    //  Docs: POST /api/order-details?order_no=...  header X-API-KEY
    // -----------------------------------------------------------------
    alfarhaonline: {
        label: 'Al-Farha Online (order details)',
        kinds: ['order_source'],
        baseUrl: 'https://api-direct.alfarhaonline.com',
        fallbackUrls: ['https://alfarhaonline.com'],
        secrets: { api_key: 'ALFARHA_ORDER_API_KEY' },
        headers: ({ secrets }) => ({ 'X-API-KEY': secrets.api_key }),
        endpoints: {
            getOrder: {
                method: 'POST',
                path: '/api/order-details',
                query: ({ params }) => ({ order_no: clean(params.orderNo).replace(/^'/, '') }),
                isOk: (data, res) => res.ok && data?.response === 'success' && Array.isArray(data.data) && data.data.length > 0,
                parse: (data) => data
            }
        },

        // Response → bookings row. Note: total_box / total_weight are at the TOP level, not inside data[0].
        toBooking(resp, orderNo, branch) {
            const o = resp.data[0];
            const rawType = clean(o.cargotype).toUpperCase();
            const CARGO = { D2D: 'Parcel', MAIL: 'Document', AIR: 'Air Freight', SEA: 'Sea Freight' };
            const address = [o.receiver_housename, o.receiver_street, o.receiver_landmark, o.receiver_postoffice,
                o.receiver_district, o.receiver_state, first(o.receiver_pincode)].map(clean).filter(v => v && v !== 'X').join(', ');
            const boxes = alfarhaBoxes(resp);   // each box and its weight (updated API)
            const pieces = Math.max(parseInt(first(resp.total_box, o.total_box, o.pcs, o.pieces, 1), 10) || 0, boxes.length);
            const awb = clean(first(o.o_unique_id, orderNo)).replace(/^'/, '').replace(/\s+/g, '').toUpperCase();
            return {
                awb,
                external_ref: clean(orderNo).replace(/^'/, '').replace(/\s+/g, '').toUpperCase(),
                source: 'alfarhaonline',
                branch_code: branch.branch_code,
                shipper: properCase(o.sender_name) || null,
                shipper_phone: alfarhaPhone(first(o.sender_phone, o.sender_whatsappno), first(o.order_from, 'Oman')),
                // the shipper's ID (civil ID / passport) as Al-Farha Online has it ("0" or empty = none)
                shipper_id_no: (() => { const id = clean(first(o.sender_id, o.sender_civil_id, o.sender_idno)); return id && !/^0+$/.test(id) ? id : null; })(),
                consignee: properCase(o.receiver_name) || null,
                consignee_phone: alfarhaPhone(first(o.receiver_mobile, o.receiver_phone, o.receiver_whatsapp), o.receiver_country),
                consignee_address: address || null,
                // each contact / address part in its own field (the review form shows them to edit)
                shipper_whatsapp: (() => { const v = clean(o.sender_whatsappno); return v && !/^0+$/.test(v) ? alfarhaPhone(v, first(o.order_from, 'Oman')) : null; })(),
                receiver_whatsapp: (() => { const v = clean(o.receiver_whatsapp); return v && !/^0+$/.test(v) ? alfarhaPhone(v, o.receiver_country) : null; })(),
                receiver_id_no: (() => { const v = clean(first(o.receiver_aadhar_id, o.receiver_id)); return v && !/^(0+|x)$/i.test(v) ? v : null; })(),
                receiver_state: properCase(o.receiver_state) || null,
                receiver_district: properCase(o.receiver_district) || null,
                receiver_parts: (() => { const t = (v) => { const x = clean(first(v)); return x && !/^(0+|x|-)$/i.test(x) ? x : ''; };
                    return { house: t(o.receiver_housename), street: properCase(t(o.receiver_street)), landmark: properCase(t(o.receiver_landmark)), po: properCase(t(o.receiver_postoffice)),
                        district: properCase(t(o.receiver_district)), state: properCase(t(o.receiver_state)), pin: t(o.receiver_pincode), id_no: t(first(o.receiver_aadhar_id, o.receiver_id)) }; })(),
                origin_city: branch.location || branch.branch_name || null,
                origin_country: properCase(first(o.order_from, 'Oman')),
                dest_city: properCase(first(o.receiver_district, o.receiver_postoffice)) || null,
                dest_country: properCase(o.receiver_country) || null,
                package_type: CARGO[rawType] || (rawType ? clean(o.cargotype) : 'Parcel'),
                weight: num(first(resp.total_weight, o.total_weight, o.weight, o.actual_weight, o.chargeable_weight)),
                pieces: Number.isFinite(pieces) && pieces > 0 ? pieces : 1,
                boxes: boxes.length ? boxes : undefined,
                declared_value: num(first(o.declared_value)),
                contents: alfarhaItems(resp),
                // the order's invoice total (updated API: grand_amount, at the top level)
                amount: num(first(resp.grand_amount, o.grand_amount, o.amount, o.total_amount, o.net_amount, o.grand_total)),
                payment_method: alfarhaPayment(o).method,
                raw: { ...o, total_box: resp.total_box, total_weight: resp.total_weight, grand_amount: resp.grand_amount ?? o.grand_amount,
                       order_box: Array.isArray(resp.order_box) ? resp.order_box : undefined, order_item: Array.isArray(resp.order_item) ? resp.order_item : undefined },
                fetched_at: new Date().toISOString()
            };
        },

        testInput: 'Order no.',
        async test({ call, input }) {
            if (!clean(input.value)) return { ok: false, message: 'Enter an order number to test with.' };
            const resp = await call('getOrder', { orderNo: input.value });
            const o = resp.data[0];
            const bx = alfarhaBoxes(resp);
            return { ok: true, message: `Found ${o.o_unique_id}: ${o.sender_name} → ${o.receiver_name}, ${o.receiver_country} (${resp.total_box} box, ${resp.total_weight} kg${resp.grand_amount != null ? `, total ${resp.grand_amount}` : ''}${bx.length ? ` · boxes ${bx.map(b => b.weight ?? '?').join(' + ')} kg` : ''})` };
        }
    },

    // -----------------------------------------------------------------
    //  SMSA Express — tracking (endpoint from alfwebapp Database.gs)
    // -----------------------------------------------------------------
    smsa: {
        label: 'SMSA Express (tracking and booking)',
        kinds: ['carrier'],
        baseUrl: 'https://ecomapis.smsaexpress.com',
        // booking_key: only if SMSA gives a separate key for booking · test_key: their test system's own key
        secrets: { api_key: 'SMSA_API_KEY', booking_key: 'SMSA_BOOKING_KEY', test_key: 'SMSA_TEST_KEY' },
        requiredSecrets: ['api_key'],
        config: { booking: '' },          // '' (off) | test | live
        headers: ({ secrets }) => ({ apikey: secrets.api_key }),
        endpoints: {
            track: { method: 'GET', path: ({ params }) => `/api/track/single/${enc(clean(params.awb))}` },
            book: { method: 'POST', path: '/api/shipment/b2c/new', headers: smsaBookingKey, body: ({ params }) => params.order, timeoutMs: 30000 },
            label: { method: 'GET', path: ({ params }) => `/api/shipment/b2c/query/${enc(clean(params.awb))}`, headers: smsaBookingKey, timeoutMs: 20000 },
            find: { method: 'GET', path: ({ params }) => `/api/track/reference/${enc(clean(params.reference))}`, headers: smsaBookingKey, timeoutMs: 20000 }
        },
        // Booking (api/_routes/courier.js), from SMSA's guide: portal.smsaexpress.com/docs/api (needs the SMSA login).
        // The guide has no cancel for these shipments (only for pickup returns): a manager cancels with SMSA directly.
        booking: {
            name: 'SMSA Express', agent: 'SMSA', supplier: /smsa/i,
            testUrl: 'https://ecomapis-sandbox.azurewebsites.net',
            services: [
                { code: 'EIDL', name: 'International Delivery Lite', abroad: true }, { code: 'EIED', name: 'International Economy', abroad: true },
                { code: 'EDDL', name: 'Domestic Delivery Lite', abroad: false }, { code: 'EDDH', name: 'Domestic Delivery Heavy', abroad: false }
            ],
            awbDigits: 12,
            hasKey: (secrets, test) => Boolean(test ? secrets.test_key : secrets.booking_key || secrets.api_key),
            order(o) {
                const address = (p) => ({
                    ContactName: clean(p.name).slice(0, 150), ContactPhoneNumber: clean(p.phone), Country: p.country_code, City: clean(p.city).slice(0, 50),
                    AddressLine1: clean(p.address).slice(0, 100), AddressLine2: clean(p.address).slice(100, 200), District: clean(p.district), PostalCode: clean(p.postal_code)
                });
                return {
                    ConsigneeAddress: { ...address(o.receiver), ConsigneeID: '' }, ShipperAddress: address(o.sender),
                    OrderNumber: o.reference, DeclaredValue: +(+o.value).toFixed(2), CODAmount: 0, Parcels: o.pieces, ShipDate: o.ship_date,
                    ShipmentCurrency: o.currency, Weight: +o.weight, WeightUnit: 'KG', ContentDescription: o.contents, WaybillType: 'PDF', VatPaid: true, DutyPaid: false,
                    ServiceCode: o.service
                };
            },
            // { awb, pieces, labels }; awb is empty when the reply has no shipment number
            read(d) {
                const list = Array.isArray(d?.waybills) ? d.waybills : [];
                return { awb: clean(d?.sawb), pieces: list.map(w => clean(w.awb)).filter(Boolean), labels: list.filter(w => w.awbFile).map(w => ({ awb: clean(w.awb), pdf: w.awbFile })) };
            },
            found: (d) => clean(d?.AWB ?? d?.awb)
        },
        // SMSA scan type codes from the old system; anything else goes through the text rules.
        scanCodes: { AF: 'ARRIVED_DEST_HUB', CC: 'READY_FOR_COLLECTION', CR: 'IMPORT_CLEARED', DE: 'DELIVERY_FAILED', IC: 'IMPORT_CUSTOMS', ST77: 'IN_TRANSIT', HIP: null, PU: null },
        async fetchEvents({ call }, awb) {
            const d = await call('track', { awb });
            // a reply without a scan list is an error to show, not "nothing new" (this hid a broken reply before)
            const scans = d && typeof d === 'object' ? (d.Scans ?? d.scans) : undefined;
            if (!Array.isArray(scans)) {
                const said = d && typeof d === 'object' ? (d.message || d.Message || d.error || JSON.stringify(d).slice(0, 120)) : String(d || '').slice(0, 120);
                throw new Error(`SMSA reply not understood${said ? `: ${said}` : ''}`);
            }
            return scans.map(s => ({
                at: zonedIso(s.ScanDateTime, s.ScanTimeZone),
                description: clean(s.ScanDescription) || `SMSA ${clean(s.ScanType)}`,
                location: clean(s.City) || null,
                remark: clean(s.ReceivedBy) ? `Received by ${clean(s.ReceivedBy)}` : null,
                code: s.ScanType in this.scanCodes ? this.scanCodes[s.ScanType] : carrierTextToStatus(s.ScanDescription)
            }));
        },
        testInput: 'AWB',
        async test({ call, input }) {
            const events = await this.fetchEvents({ call }, input.value);
            return { ok: true, message: `${events.length} scans returned`, sample: events[0] };
        }
    },

    // -----------------------------------------------------------------
    //  DHL — Shipment Tracking Unified API
    // -----------------------------------------------------------------
    // -----------------------------------------------------------------
    //  Delhivery B2B (India) — LR tracking, no API key: GET /v2/track/{LR}
    //  Gives the latest status only (+ manifested / picked-up / delivered times), times in India time (+05:30).
    // -----------------------------------------------------------------
    delhivery: {
        label: 'Delhivery B2B (LR tracking, no key)',
        kinds: ['carrier'],
        baseUrl: 'https://btob.api.delhivery.com',
        secrets: {},
        noKey: true,                      // works without an Integrations row (add one only to switch it off)
        endpoints: {
            track: { method: 'GET', path: ({ params }) => `/v2/track/${enc(clean(params.awb).replace(/\s+/g, ''))}` }
        },
        statusCode(status, remark) {
            const s = String(status || '').toUpperCase().replace(/[\s-]+/g, '_');
            const map = { DELIVERED: 'DELIVERED', OUT_FOR_DELIVERY: 'OUT_FOR_DELIVERY', OFD: 'OUT_FOR_DELIVERY', IN_TRANSIT: 'IN_TRANSIT', INTRANSIT: 'IN_TRANSIT',
                PICKED_UP: null, MANIFESTED: null, PENDING: null, RTO: 'RETURNED_TO_SHIPPER', RETURNED: 'RETURNED_TO_SHIPPER', UNDELIVERED: 'DELIVERY_FAILED' };
            return s in map ? map[s] : carrierTextToStatus(`${remark || ''} ${status || ''}`);
        },
        async fetchEvents({ call }, lr) {
            let d;
            try { d = await call('track', { awb: lr }); }
            catch (e) { if (e.status === 404) throw new Error(`Delhivery does not know LR ${clean(lr)} (check the LR number)`); throw e; }
            if (!d || typeof d !== 'object' || !d.status) throw new Error(`Delhivery reply not understood: ${JSON.stringify(d).slice(0, 120)}`);
            const IST = '+05:30';
            const where = (v) => clean(v).replace(/_/g, ' ') || null;
            const out = [];
            if (d.manifested_date) out.push({ at: zonedIso(d.manifested_date, IST), description: 'Record Created with Delhivery', location: where(d.origin_branch) || clean(d.origin_city) || null, remark: d.mwbn ? `Waybill ${clean(d.mwbn)}` : null, code: null });
            if (d.pickup_date) out.push({ at: zonedIso(d.pickup_date, IST), description: 'Picked up by Delhivery', location: where(d.origin_branch) || clean(d.origin_city) || null, remark: null, code: null });
            const latest = zonedIso(d.delivered_date || d.timestamp, IST);
            if (latest) out.push({ at: latest, description: clean(d.scan_remark) || clean(d.status), location: where(d.location), remark: d.estimated_date && !d.delivered_date ? `Expected ${String(d.estimated_date).slice(0, 10)}` : null, code: this.statusCode(d.status, d.scan_remark) });
            return out.filter(e => e.at);
        },
        testInput: 'LR number',
        async test({ call, input }) {
            const events = await this.fetchEvents({ call }, input.value);
            const last = events[events.length - 1];
            return { ok: true, message: `${last?.description || 'No status'}${last?.location ? ' · ' + last.location : ''}`, sample: last };
        }
    },

    // -----------------------------------------------------------------
    //  Al-Jazeera Cargo (forwarding agent) — their invoice record (no key). Docket = their invoice no., e.g. MBL-01357.
    // -----------------------------------------------------------------
    aljazeera: {
        label: 'Al-Jazeera Cargo (forwarding, invoice no., no key)',
        kinds: ['carrier'],
        baseUrl: 'https://jazeera-cargo-link.base44.app',
        secrets: {},
        noKey: true,
        endpoints: {
            invoice: { method: 'GET', path: '/api/apps/6a2e2a80f22654c79c5c32a8/entities/Invoice',
                query: ({ params }) => ({ q: JSON.stringify({ invoice_number: clean(params.no).toUpperCase() }) }) }
        },
        async fetchEvents({ call }, no) {
            const d = await call('invoice', { no });
            const r = (Array.isArray(d) ? d : []).find(x => x && !x.is_deleted);
            if (!r) throw new Error(`Al-Jazeera Cargo does not know invoice ${clean(no)} (check the number)`);
            const utc = (v) => zonedIso(v, '+00:00');
            const where = clean(r.destination) ? `${clean(r.destination)}${clean(r.destination_country) ? ', ' + clean(r.destination_country) : ''}` : null;
            const ref = [r.tracking_number && `Tracking ${clean(r.tracking_number)}`, r.live_tracking_link && clean(r.live_tracking_link)].filter(Boolean).join(' · ') || null;
            const out = [];
            if (r.booking_date) out.push({ at: utc(`${String(r.booking_date).slice(0, 10)}T08:00:00`), description: 'Record Created with Al-Jazeera Cargo', location: clean(r.origin) || null, remark: null, code: null });
            for (const h of Array.isArray(r.status_history) ? r.status_history : []) {
                if (h?.status && h.at) out.push({ at: utc(h.at), description: clean(h.status), location: null, remark: null, code: carrierTextToStatus(h.status) });
            }
            // the current status (their history does not always hold the latest one)
            const last = out[out.length - 1];
            if (clean(r.status) && (!last || last.description !== clean(r.status))) {
                out.push({ at: utc(r.updated_date) || new Date().toISOString(), description: clean(r.status), location: where, remark: ref, code: carrierTextToStatus(r.status) });
            } else if (last && ref) last.remark = ref;
            return out.filter(e => e.at);
        },
        testInput: 'Invoice no. (e.g. MBL-01357)',
        async test({ call, input }) {
            const events = await this.fetchEvents({ call }, input.value);
            const last = events[events.length - 1];
            return { ok: true, message: `${last?.description || 'No status'}${last?.location ? ' · ' + last.location : ''}`, sample: last };
        }
    },

    // -----------------------------------------------------------------
    //  Cargo Track (delivery agent, India — e.g. Eagle Freight) — LR number (no key), e.g. CT18479. Times are India time.
    // -----------------------------------------------------------------
    cargotrack: {
        label: 'Cargo Track (delivery, LR number, no key)',
        kinds: ['carrier'],
        baseUrl: 'https://cargotrack.co.in',
        secrets: {},
        noKey: true,
        endpoints: {
            lr: { method: 'GET', path: '/api_proxy.php', query: ({ params }) => ({ endpoint: 'lr', search: clean(params.lr).toUpperCase() }),
                isOk: (d, res) => res.ok && d && d.status === true }
        },
        async fetchEvents({ call }, lr) {
            let d;
            try { d = await call('lr', { lr }); }
            catch (e) { throw new Error(`Cargo Track does not know LR ${clean(lr)} (check the LR number)`); }
            const c = d.current_status || (Array.isArray(d.data) ? d.data[0] : null);
            if (!c) throw new Error(`Cargo Track has no status for LR ${clean(lr)}`);
            const IST = '+05:30';
            const day = (v) => { const m = String(v || '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/); return m ? `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}T12:00:00` : v; };   // m/d/yyyy
            const at = (v) => v ? zonedIso(String(day(v)).replace(' ', 'T'), IST) : null;
            const who = clean(c.company) || 'Cargo Track';
            const out = [];
            if (c.sending_date) out.push({ at: at(c.sending_date), description: `Sent to the delivery partner (${who})`, location: null, remark: `LR ${clean(c.lr_no)}`, code: null });
            if (c.received_date) out.push({ at: at(c.received_date), description: 'Received by the delivery partner', location: null, remark: null, code: 'ARRIVED_DEST_HUB' });
            if (c.out_for_delivery) out.push({ at: at(c.out_for_delivery), description: 'Out for delivery', location: null, remark: null, code: 'OUT_FOR_DELIVERY' });
            if (c.not_delivered) out.push({ at: at(c.not_delivered), description: 'Delivery attempt failed', location: null, remark: clean(c.reason) || null, code: 'DELIVERY_FAILED' });
            if (c.delivered) {
                // their "delivered" time is sometimes a little before "out for delivery": keep delivered last
                const ofd = out.find(e => e.code === 'OUT_FOR_DELIVERY')?.at;
                let t = at(c.delivered);
                if (ofd && t && t <= ofd) t = new Date(Date.parse(ofd) + 60e3).toISOString();
                // the receiver's address is for staff only (remark), never a "place" customers could see
                out.push({ at: t, description: 'Delivered', location: null, remark: [clean(c.reason), clean(c.receiver_address)].filter(Boolean).join(' · ') || null, code: 'DELIVERED' });
            }
            return out.filter(e => e.at).sort((a, b) => a.at.localeCompare(b.at));
        },
        testInput: 'LR number (e.g. CT18479)',
        async test({ call, input }) {
            const events = await this.fetchEvents({ call }, input.value);
            const last = events[events.length - 1];
            return { ok: true, message: `${last?.description || 'No status'}${last?.remark ? ' · ' + last.remark : ''}`, sample: last };
        }
    },

    dhl: {
        label: 'DHL (tracking and booking)',
        kinds: ['carrier'],
        baseUrl: 'https://api-eu.dhl.com',
        // booking_user, booking_password: DHL Express's own login for the MyDHL API (another one than the tracking key)
        secrets: { api_key: 'DHL_API_KEY', booking_user: 'DHL_BOOKING_USER', booking_password: 'DHL_BOOKING_PASSWORD' },
        requiredSecrets: ['api_key'],
        config: { service: 'express', booking: '', account_number: '' },       // booking: '' (off) | test | live
        endpoints: {
            rates: { method: 'POST', path: '/rates', headers: dhlLogin, body: ({ params }) => params.order, timeoutMs: 25000 },
            book: { method: 'POST', path: '/shipments', headers: dhlLogin, body: ({ params }) => params.order, timeoutMs: 40000 },
            find: {
                method: 'GET', path: '/tracking', headers: dhlLogin, timeoutMs: 20000,
                query: ({ params, config }) => ({
                    shipmentReference: clean(params.reference), shipmentReferenceType: 'CU', shipperAccountNumber: clean(config.account_number),
                    dateRangeFrom: new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10), dateRangeTo: new Date(Date.now() + 864e5).toISOString().slice(0, 10),
                    trackingView: 'shipment-details-only', levelOfDetail: 'shipment'
                })
            },
            track: {
                method: 'GET',
                path: '/track/shipments',
                headers: ({ secrets }) => ({ 'DHL-API-Key': secrets.api_key }),
                query: ({ params, config }) => ({ trackingNumber: clean(params.awb), service: config.service || undefined })
            }
        },
        // Booking (api/_routes/courier.js), from DHL's MyDHL API 3.4.1: developer.dhl.com/api-reference/dhl-express-mydhl-api
        // DHL has no endpoint to print a label again or to cancel a shipment that was booked without a pickup.
        booking: {
            name: 'DHL Express', agent: 'DHL', supplier: /dhl/i, awbDigits: 10,
            testUrl: 'https://express.api.dhl.com/mydhlapi/test', liveUrl: 'https://express.api.dhl.com/mydhlapi',
            reasons: [
                { code: 'personal_belongings_or_personal_use', name: 'Personal use' }, { code: 'gift', name: 'Gift' },
                { code: 'commercial_purpose_or_sale', name: 'Sale' }, { code: 'sample', name: 'Sample' }, { code: 'return', name: 'Return' }
            ],
            hasKey: (secrets, test, config) => Boolean(secrets.booking_user && secrets.booking_password && clean(config.account_number)),
            check(o) {
                if (/[^\x20-\x7e]/.test(o.contents)) return 'Write what is inside in English letters. DHL accepts nothing else there.';
                if (lines(dhlAddress(o.receiver), 45).length > 3 || lines(dhlAddress(o.receiver), 45).some(l => l.length > 45)) return 'The address is too long for DHL. Shorten it to about 130 letters.';
                if (lines(dhlAddress(o.sender), 45).length > 3) return 'The address of the branch is too long for DHL. Shorten it in Branches to about 130 letters.';
                if (o.receiver.city.length > 45) return 'The city is too long for DHL (45 letters).';
                return null;
            },
            quote(o, config) {
                return {
                    customerDetails: { shipperDetails: dhlPlace(o.sender, DHL_FROM_CITY), receiverDetails: dhlPlace(o.receiver) },
                    accounts: [{ typeCode: 'shipper', number: clean(config.account_number) }],
                    plannedShippingDateAndTime: dhlDate(o), unitOfMeasurement: 'metric', isCustomsDeclarable: o.declare, nextBusinessDay: true,
                    ...(o.declare ? { monetaryAmount: [{ typeCode: 'declaredValue', value: o.value, currency: o.currency }] } : {}),
                    packages: dhlBoxes(o)
                };
            },
            // [{ code, name, price, currency, arrives }], cheapest first: our own price (BILLC), never DHL's public one
            quotes: (d) => (d?.products || []).map(p => {
                const t = (p.totalPrice || []).find(x => x.currencyType === 'BILLC' && x.price > 0);
                return { code: clean(p.productCode), name: properCase(p.productName), price: t ? +t.price : null, currency: t ? clean(t.priceCurrency) : null, arrives: clean(p.deliveryCapabilities?.estimatedDeliveryDateAndTime).slice(0, 10) || null };
            }).filter(p => p.code).sort((a, b) => (a.price ?? Infinity) - (b.price ?? Infinity)),
            order(o, config) {
                const party = (p, cities) => {
                    const [a, b, c] = lines(dhlAddress(p), 45).map(l => l.slice(0, 45));
                    return {
                        postalAddress: { ...dhlPlace(p, cities), addressLine1: a, ...(b ? { addressLine2: b } : {}), ...(c ? { addressLine3: c } : {}) },
                        contactInformation: { phone: clean(p.phone), companyName: clean(p.name).slice(0, 100), fullName: clean(p.name) }
                    };
                };
                const day = dhlDate(o);
                return {
                    plannedShippingDateAndTime: day, pickup: { isRequested: false }, productCode: o.service,
                    accounts: [{ typeCode: 'shipper', number: clean(config.account_number) }],
                    customerReferences: [{ value: o.reference, typeCode: 'CU' }],
                    outputImageProperties: {
                        encodingFormat: 'pdf',
                        imageOptions: [
                            { typeCode: 'label', templateName: 'ECOM26_84_001' }, { typeCode: 'waybillDoc', templateName: 'ARCH_8X4', isRequested: true },
                            ...(o.declare ? [{ typeCode: 'invoice', templateName: 'COMMERCIAL_INVOICE_P_10', isRequested: true, invoiceType: o.reason === 'commercial_purpose_or_sale' ? 'commercial' : 'proforma' }] : [])
                        ]
                    },
                    customerDetails: { shipperDetails: party(o.sender, DHL_FROM_CITY), receiverDetails: party(o.receiver) },
                    content: {
                        packages: dhlBoxes(o), isCustomsDeclarable: o.declare, description: o.contents.slice(0, 70).trim(), unitOfMeasurement: 'metric',
                        incoterm: 'DAP',         // the receiver pays the duty
                        ...(o.declare ? {
                            declaredValue: o.value, declaredValueCurrency: o.currency,
                            exportDeclarations: [{
                                // one line for the whole shipment: we do not know the weight of each thing inside, and never guess it for customs
                                lineItems: [{ number: 1, description: o.contents, price: o.value, quantity: { value: 1, unitOfMeasurement: 'SET' }, manufacturerCountry: o.origin, exportReasonType: o.reason, weight: { grossValue: o.weight } }],
                                invoice: { number: o.reference, date: day.slice(0, 10) }, exportReasonType: o.reason
                            }]
                        } : {})
                    }
                };
            },
            read(d) {
                const awb = clean(d?.shipmentTrackingNumber);
                const names = { label: 'Labels', waybillDoc: 'Waybill', invoice: 'Customs invoice' };
                return { awb, pieces: (d?.packages || []).map(p => clean(p.trackingNumber)).filter(Boolean),
                    labels: (d?.documents || []).filter(x => x.content && /pdf/i.test(x.imageFormat)).map(x => ({ awb, name: names[x.typeCode] || clean(x.typeCode), pdf: x.content })) };
            },
            found: (d) => clean([...(d?.shipments || [])].sort((a, b) => String(b.shipmentTimestamp || '').localeCompare(String(a.shipmentTimestamp || '')))[0]?.shipmentTrackingNumber)
        },
        async fetchEvents({ call }, awb) {
            const d = await call('track', { awb });
            const s = d.shipments?.[0] || {};
            const ids = (v) => (Array.isArray(v) ? v : []).map(clean).filter(Boolean);
            // arriving at the shipment's destination facility (DHL's "Destination: DENVER - Colorado - USA") is the last mile
            const dest = clean(s.destination?.address?.addressLocality).toUpperCase();
            const atDest = (ev) => dest && clean(ev.location?.address?.addressLocality).toUpperCase() === dest && /\barrived\b/i.test(clean(ev.description));
            const out = (s.events || []).map(ev => ({
                at: toIso(ev.timestamp),
                description: clean(ev.description || ev.status || ev.statusCode) || 'DHL update',
                location: clean(ev.location?.address?.addressLocality) || null,
                remark: clean(ev.remark) || null,
                code: ev.statusCode === 'delivered' ? 'DELIVERED' : ev.statusCode === 'failure' ? 'DELIVERY_FAILED'
                    : atDest(ev) ? 'ARRIVED_DEST_HUB' : carrierTextToStatus(ev.description || ev.status),
                carrierPieces: ids(ev.pieceIds)          // the DHL pieces this scan is for (none = the whole shipment)
            }));
            // every piece of the shipment, in DHL's order (the sync matches them to our boxes)
            out.pieceIds = [...new Set([...ids(s.details?.pieceIds), ...out.flatMap(e => e.carrierPieces)])];
            return out;
        },
        testInput: 'AWB',
        async test({ call, input }) {
            const d = await call('track', { awb: input.value });
            const s = (d.shipments || [])[0];
            return { ok: Boolean(s), message: s ? `Status: ${s.status?.description || s.status?.statusCode}` : 'No shipment found' };
        }
    },

    // -----------------------------------------------------------------
    //  17Track — multi-carrier tracking (v2.4)
    // -----------------------------------------------------------------
    '17track': {
        label: '17Track (multi-carrier tracking)',
        kinds: ['carrier'],
        baseUrl: 'https://api.17track.net',
        secrets: { api_key: 'TRACK17_API_KEY' },
        headers: ({ secrets }) => ({ '17token': secrets.api_key }),
        endpoints: {
            register: { method: 'POST', path: '/track/v2.4/register', body: ({ params }) => [{ number: clean(params.awb), ...(params.carrier ? { carrier: params.carrier } : {}) }] },
            track: { method: 'POST', path: '/track/v2.4/gettrackinfo', body: ({ params }) => [{ number: clean(params.awb), ...(params.carrier ? { carrier: params.carrier } : {}) }] }
        },
        // 17Track milestone stages → our codes (checked before the text rules).
        stages: { Delivered: 'DELIVERED', OutForDelivery: 'OUT_FOR_DELIVERY', AvailableForPickup: 'READY_FOR_COLLECTION', DeliveryFailure: 'DELIVERY_FAILED', Returning: 'RETURNED_TO_SHIPPER', Returned: 'RETURNED_TO_SHIPPER' },
        async fetchEvents({ call }, awb) {
            const d = await call('track', { awb });
            const item = d?.data?.accepted?.[0];
            if (!item) {
                // Not known to 17Track yet: register it; events arrive on a later sync.
                await call('register', { awb });
                return [];
            }
            return (item.track_info?.tracking?.providers || []).flatMap(p => p.events || []).map(ev => ({
                at: toIso(ev.time_iso || ev.time_utc),
                description: clean(ev.description) || '17Track update',
                location: clean(ev.location) || null,
                remark: clean(ev.sub_status) || null,
                code: this.stages[ev.stage] || carrierTextToStatus(ev.description)
            }));
        },
        testInput: 'Tracking no.',
        async test({ call, input }) {
            const d = await call('track', { awb: input.value });
            const accepted = d?.data?.accepted?.length || 0;
            return { ok: d?.code === 0, message: accepted ? 'Tracking info found' : 'Number not registered yet (use register first)' };
        }
    },

    // -----------------------------------------------------------------
    //  Aramex — SOAP tracking (credentials: Integrations page or env)
    // -----------------------------------------------------------------
    aramex: {
        label: 'Aramex (tracking, SOAP)',
        kinds: ['carrier'],
        baseUrl: 'https://ws.aramex.net',
        secrets: { username: 'ARAMEX_USERNAME', password: 'ARAMEX_PASSWORD', account_pin: 'ARAMEX_ACCOUNT_PIN' },
        config: { account_number: '', account_entity: 'MCT', account_country_code: 'OM' },
        endpoints: {
            track: {
                method: 'POST',
                path: '/shippingapi/tracking/service_1_0.svc',
                headers: () => ({ 'Content-Type': 'text/xml; charset=utf-8', Accept: 'text/xml', SOAPAction: 'http://ws.aramex.net/ShippingAPI/v1/Service_1_0/TrackShipments' }),
                body: ({ params, secrets, config }) => {
                    const x = (v) => clean(v).replace(/[<>&'"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]));
                    return `<?xml version="1.0" encoding="utf-8"?>
<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:v1="http://ws.aramex.net/ShippingAPI/v1/" xmlns:arr="http://schemas.microsoft.com/2003/10/Serialization/Arrays">
 <soapenv:Body><v1:ShipmentTrackingRequest>
  <v1:ClientInfo><v1:UserName>${x(secrets.username)}</v1:UserName><v1:Password>${x(secrets.password)}</v1:Password><v1:Version>v1.0</v1:Version>
   <v1:AccountNumber>${x(config.account_number)}</v1:AccountNumber><v1:AccountPin>${x(secrets.account_pin)}</v1:AccountPin>
   <v1:AccountEntity>${x(config.account_entity)}</v1:AccountEntity><v1:AccountCountryCode>${x(config.account_country_code)}</v1:AccountCountryCode></v1:ClientInfo>
  <v1:Shipments><arr:string>${x(params.awb)}</arr:string></v1:Shipments>
  <v1:GetLastTrackingUpdateOnly>false</v1:GetLastTrackingUpdateOnly>
 </v1:ShipmentTrackingRequest></soapenv:Body></soapenv:Envelope>`;
                },
                isOk: (data, res) => res.ok && typeof data === 'string' && !/<HasErrors>true<\/HasErrors>/.test(data)
            }
        },
        async fetchEvents({ call }, awb) {
            const xml = await call('track', { awb });
            const tag = (block, name) => {
                const m = block.match(new RegExp(`<(?:\\w+:)?${name}>([\\s\\S]*?)</(?:\\w+:)?${name}>`));
                return m ? m[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').trim() : '';
            };
            const blocks = xml.match(/<(?:\w+:)?TrackingResult>[\s\S]*?<\/(?:\w+:)?TrackingResult>/g) || [];
            return blocks.map(b => ({
                at: toIso(tag(b, 'UpdateDateTime')),
                description: tag(b, 'UpdateDescription') || 'Aramex update',
                location: tag(b, 'UpdateLocation') || null,
                remark: tag(b, 'Comments') || null,
                code: carrierTextToStatus(tag(b, 'UpdateDescription'))
            }));
        },
        testInput: 'AWB',
        async test({ call, input }) {
            const xml = await call('track', { awb: input.value });
            const updates = (xml.match(/<TrackingResult>/g) || []).length;
            return { ok: true, message: `${updates} tracking updates returned` };
        }
    },

    // =================================================================
    //  POSTAL / ADDRESS LOOKUP  (used by /api/postal-lookup)
    // =================================================================

    // Oman — built-in list (api/_lib/oman-places.js): governorate → wilayat → town with Oman Post codes.
    // Answers a 3-digit code ("211") or a place name ("Ruwi"). No network, no key; runs before Zipcodebase.
    oman_local: {
        label: 'Oman postal codes (built-in list)',
        kinds: ['other'],
        endpoints: {},
        postal: {
            priority: 1,
            covers: (code, cc) => cc === 'OM',
            async lookup(_ctx, code) { return searchOman(code); }
        },
        testInput: 'Postal code or place (e.g. 211)',
        async test({ input }) {
            const r = searchOman(input.value);
            return { ok: r.length > 0, message: r.slice(0, 5).map(p => `${p.postalCode} ${p.postOffice}, ${p.state}`).join(' · ') || 'No match' };
        }
    },

    // India Post — 6-digit PIN → post offices. Free, no key.
    india_post: {
        label: 'India Post (PIN code lookup, free)',
        kinds: ['other'],
        baseUrl: 'https://api.postalpincode.in',
        endpoints: { pin: { method: 'GET', path: ({ params }) => `/pincode/${enc(params.code)}` } },
        postal: {
            priority: 10,
            covers: (code, cc) => (cc === 'IN' || !cc) && /^\d{6}$/.test(code),
            async lookup({ call }, code) {
                const d = await call('pin', { code });
                return (d?.[0]?.PostOffice || []).map(p => ({
                    postOffice: p.Name, city: p.District || p.Block || '', state: p.State || '', postalCode: code, countryCode: 'IN'
                }));
            }
        },
        testInput: 'PIN code',
        async test({ call, input }) { const d = await call('pin', { code: clean(input.value) }); return { ok: true, message: `${(d?.[0]?.PostOffice || []).length} post offices` }; }
    },

    // UK — postcodes.io (Royal Mail / ONS open data). Full or partial postcode. Free, no key.
    postcodes_io: {
        label: 'UK postcodes (postcodes.io, free)',
        kinds: ['other'],
        baseUrl: 'https://api.postcodes.io',
        endpoints: { search: { method: 'GET', path: '/postcodes', query: ({ params }) => ({ q: params.code, limit: 15 }) } },
        postal: {
            priority: 10,
            covers: (code, cc) => cc === 'GB' && /^[A-Z]{1,2}\d/i.test(code),
            async lookup({ call }, code) {
                const d = await call('search', { code });
                return (d?.result || []).map(r => ({
                    postOffice: r.admin_ward || r.parish || '', city: r.admin_district || '',
                    state: r.admin_county || r.region || r.country || '', postalCode: r.postcode, countryCode: 'GB',
                    lat: r.latitude, lng: r.longitude
                }));
            }
        },
        testInput: 'Postcode',
        async test({ call, input }) { const d = await call('search', { code: clean(input.value) }); return { ok: true, message: `${(d?.result || []).length} postcodes` }; }
    },

    // Saudi Arabia — National Address (SPL). Short Address (ABCD1234) or 5-digit zip. Needs an API key:
    // National Address developer portal → Profile → subscription key → paste in Integrations.
    // If the portal shows a different URL or path, change it in Integrations (no code change needed).
    saudi_address: {
        label: 'Saudi National Address (Short Address / zip)',
        kinds: ['other'],
        baseUrl: 'https://apina.address.gov.sa',
        secrets: { api_key: 'SAUDI_ADDRESS_API_KEY' },
        config: {
            short_address_path: '/NationalAddressByShortAddress/NationalAddressByShortAddress',
            zip_path: '/NationalAddress/v3.1/address/address-fixed-params',
            language: 'E'
        },
        // The old portal reads ?api_key=, the Azure portal reads this header — send both.
        headers: ({ secrets }) => ({ 'Ocp-Apim-Subscription-Key': secrets.api_key }),
        endpoints: {
            short: {
                method: 'GET', path: ({ config }) => config.short_address_path,
                query: ({ params, secrets, config }) => ({ shortaddress: params.code, language: config.language, format: 'json', encode: 'utf8', api_key: secrets.api_key })
            },
            zip: {
                method: 'GET', path: ({ config }) => config.zip_path,
                query: ({ params, secrets, config }) => ({ zipcode: params.code, language: config.language, format: 'json', encode: 'utf8', page: 1, api_key: secrets.api_key })
            }
        },
        postal: {
            priority: 5,
            covers: (code, cc) => cc === 'SA' && (SA_SHORT.test(code) || /^\d{5}$/.test(code)),
            async lookup({ call }, code) {
                const isShort = SA_SHORT.test(code);
                const d = await call(isShort ? 'short' : 'zip', { code: code.toUpperCase() });
                return (d?.Addresses || d?.addresses || []).map(a => ({
                    postOffice: clean(a.District), city: clean(a.City), state: clean(a.RegionName || a.Region),
                    postalCode: clean(a.PostCode), countryCode: 'SA',
                    street: clean(a.Street), building: clean(a.BuildingNumber), additionalNumber: clean(a.AdditionalNumber),
                    shortAddress: isShort ? code.toUpperCase() : clean(a.ShortAddress),
                    lat: num(a.Latitude), lng: num(a.Longitude)
                }));
            }
        },
        testInput: 'Short address (e.g. RAAA2919)',
        async test({ call, input }) {
            const d = await call('short', { code: clean(input.value).toUpperCase() });
            const a = (d?.Addresses || [])[0];
            return { ok: Boolean(a), message: a ? `${a.BuildingNumber} ${a.Street}, ${a.District}, ${a.City} ${a.PostCode}` : 'No address found for that short address' };
        }
    },

    // ~70 countries incl. USA, Canada (first 3 chars), Australia, Germany, France, Japan… Free, no key.
    zippopotam: {
        label: 'Zippopotam (US, CA, AU, EU & more — free)',
        kinds: ['other'],
        baseUrl: 'https://api.zippopotam.us',
        endpoints: { lookup: { method: 'GET', path: ({ params }) => `/${enc(params.cc.toLowerCase())}/${enc(params.code)}` } },
        postal: {
            priority: 20,
            covers: (code, cc) => ZIPPO.has(cc),
            async lookup({ call }, code, cc) {
                // Canada and UK are indexed by the first part only (FSA / outward code)
                const q = cc === 'CA' ? code.replace(/\s+/g, '').slice(0, 3)
                    : cc === 'GB' ? code.split(/\s+/)[0]
                    : code;
                const d = await call('lookup', { cc, code: q.toUpperCase() });
                return (d?.places || []).map(p => ({
                    postOffice: p['place name'], city: clean(p['place name'].replace(/\s*\(.*\)/, '')), state: p.state || '', stateCode: p['state abbreviation'] || '',
                    postalCode: cc === 'CA' ? code.toUpperCase() : d['post code'], countryCode: cc,
                    lat: num(p.latitude), lng: num(p.longitude)
                }));
            }
        },
        testInput: 'US zip (e.g. 10001)',
        async test({ call, input }) {
            const d = await call('lookup', { cc: 'us', code: clean(input.value) });
            return { ok: true, message: (d?.places || []).map(p => `${p['place name']}, ${p['state abbreviation']}`).join(' · ') || 'No match' };
        }
    },

    // Zipcodebase — paid global fallback (any country). Key: Integrations or ZIPCODEBASE_API_KEY.
    zipcodebase: {
        label: 'Zipcodebase (global postcodes, needs key)',
        kinds: ['other'],
        baseUrl: 'https://app.zipcodebase.com',
        secrets: { api_key: 'ZIPCODEBASE_API_KEY' },
        headers: ({ secrets }) => ({ apikey: secrets.api_key }),
        endpoints: { search: { method: 'GET', path: '/api/v1/search', query: ({ params }) => ({ codes: params.code, country: params.cc || undefined }) } },
        postal: {
            priority: 90,
            covers: (code) => !SA_SHORT.test(code),
            async lookup({ call }, code, cc) {
                const d = await call('search', { code, cc });
                return (d?.results?.[code] || []).map(r => ({
                    postOffice: r.city || r.province || code, city: r.city_en || r.city || r.county || '',
                    state: r.state || r.state_en || r.province || '', postalCode: r.postal_code || code,
                    countryCode: r.country_code || cc, lat: num(r.latitude), lng: num(r.longitude)
                }));
            }
        },
        testInput: 'Postcode',
        async test({ call, input }) { const d = await call('search', { code: clean(input.value) }); return { ok: true, message: `${Object.values(d?.results || {}).flat().length} places` }; }
    },

    // -----------------------------------------------------------------
    //  Generic REST — checks any API answers (no code needed)
    // -----------------------------------------------------------------
    generic_rest: {
        label: 'Generic REST API (connectivity check)',
        kinds: ['order_source', 'carrier', 'notification', 'ai', 'other'],
        secrets: { header_name: '', header_value: '' },
        requiredSecrets: [],
        config: { test_path: '' },
        headers: ({ secrets }) => (secrets.header_name && secrets.header_value ? { [secrets.header_name]: secrets.header_value } : {}),
        endpoints: { ping: { method: 'GET', path: ({ config }) => config.test_path || '', isOk: (d, res) => res.status < 500 } },
        async test({ call }) {
            await call('ping');
            return { ok: true, message: 'API answered.' };
        }
    }

    ,
    // -----------------------------------------------------------------
    //  AI — the assistant (api/_lib/assistant.js) uses whichever AI integration is active.
    //  Paste the key in Admin → Integrations; nothing works until a key is there.
    // -----------------------------------------------------------------
    // Customer update emails through a Google Apps Script web app (docs/email/Code.gs) in the company's Google account.
    // Base URL = the web app's /exec address. send_on = status codes to email (comma separated).
    email_gas: {
        label: 'Customer emails (Google Apps Script)',
        kinds: ['notification'],
        secrets: { secret: 'EMAIL_GAS_SECRET' },
        requiredSecrets: ['secret'],
        config: { from_name: 'Al-Farha Cargo', reply_to: '', track_url: 'https://track-alf.vercel.app', send_on: 'BOOKED,IMPORT_CUSTOMS,OUT_FOR_DELIVERY,DELIVERED' },
        testInput: 'email address',
        endpoints: {
            send: { method: 'POST', path: '', timeoutMs: 25000,
                body: ({ params, secrets, config }) => ({ secret: secrets.secret, from_name: config.from_name || 'Al-Farha Cargo', reply_to: config.reply_to || '', messages: params.messages }),
                isOk: (d) => d && d.ok === true }
        },
        async test({ call, input, row }) {
            const { buildEmail } = await import('../customerEmail.js');
            const to = String(input.value || '').trim();
            const m = buildEmail({ awb: '311000045', shipper: 'Test Customer', consignee: 'Fathima S.', origin_city: 'Salalah', dest_city: 'Kochi', dest_country: 'India',
                pieces: 3, chargeable_weight: 42.5, booked_at: new Date().toISOString() }, 'OUT_FOR_DELIVERY', { track_url: row?.config?.track_url });
            const d = await call('send', { messages: [{ to, ...m, subject: '[Test] ' + m.subject }] });
            const r = d.results?.[0];
            if (r && !r.ok) return { ok: false, message: r.error || 'Not sent.' };
            return { ok: true, message: `Sample email sent to ${to}${d.quota != null ? ` · ${d.quota} emails left today` : ''}.` };
        }
    },
    // Customers sign in to the portal by sending us a code on WhatsApp (api/wa-hook.js receives it from Meta).
    // Receiving only: nothing is ever sent from here, so there is no access token.
    whatsapp_cloud: {
        label: 'WhatsApp Cloud API (customer portal sign-in)',
        kinds: ['notification'],
        secrets: { app_secret: 'WA_APP_SECRET', verify_token: 'WA_VERIFY_TOKEN' },
        requiredSecrets: ['app_secret', 'verify_token'],
        config: { business_number: '' },
        endpoints: {},
        async test({ row }) {
            const has = (k, env) => Boolean(row?.secret?.[k] || process.env[env]);
            if (!has('app_secret', 'WA_APP_SECRET')) return { ok: false, message: 'Add the App secret (Meta app → Settings → Basic).' };
            if (!has('verify_token', 'WA_VERIFY_TOKEN')) return { ok: false, message: 'Add a verify token: any long random word, the same one you type at Meta.' };
            if (!/^\d{10,15}$/.test(String(row?.config?.business_number || '').replace(/\D/g, ''))) return { ok: false, message: 'Add the business number with its country code, e.g. 96890000000.' };
            return { ok: true, message: 'Settings are complete. To check Meta reaches us, press "Verify and save" on the webhook page at Meta, then sign in to the portal once.' };
        }
    },
    claude: {
        label: 'Claude (Anthropic) — AI assistant',
        kinds: ['ai'],
        baseUrl: 'https://api.anthropic.com',
        secrets: { api_key: 'ANTHROPIC_API_KEY' },
        requiredSecrets: ['api_key'],
        config: { model: 'claude-sonnet-5-5' },
        headers: ({ secrets }) => ({ 'x-api-key': secrets.api_key, 'anthropic-version': '2023-06-01' }),
        endpoints: {
            messages: { method: 'POST', path: '/v1/messages', timeoutMs: 45000, body: ({ params, config }) => ({ model: config.model, max_tokens: 1500, ...params }) }
        },
        async test({ call }) {
            const d = await call('messages', { max_tokens: 20, messages: [{ role: 'user', content: 'Reply with the word OK.' }] });
            return { ok: true, message: `Answered: ${(d?.content || []).map(c => c.text || '').join('').slice(0, 40)}` };
        }
    },
    openai_compat: {
        label: 'OpenAI-compatible (OpenAI, Azure, Groq, local…) — AI assistant',
        kinds: ['ai'],
        baseUrl: 'https://api.openai.com/v1',
        secrets: { api_key: 'OPENAI_API_KEY' },
        requiredSecrets: ['api_key'],
        config: { model: 'gpt-4o-mini' },
        headers: ({ secrets }) => ({ Authorization: `Bearer ${secrets.api_key}` }),
        endpoints: {
            chat: { method: 'POST', path: '/chat/completions', timeoutMs: 45000, body: ({ params, config }) => ({ model: config.model, ...params }) }
        },
        async test({ call }) {
            const d = await call('chat', { max_tokens: 20, messages: [{ role: 'user', content: 'Reply with the word OK.' }] });
            return { ok: true, message: `Answered: ${String(d?.choices?.[0]?.message?.content || '').slice(0, 40)}` };
        }
    }

    // -----------------------------------------------------------------
    //  AI SLOT (reserved — see docs/ROADMAP.md "Phase G — AI")
    //  When we add AI: create a connector here with kinds: ['ai'], its key in
    //  secrets (e.g. { api_key: 'AI_API_KEY' }) and endpoints such as `chat`.
    //  The rest of the ERP will call it through callApi('<id>', 'chat', {...}),
    //  so the provider can be swapped later without touching any page.
    // -----------------------------------------------------------------

    // -----------------------------------------------------------------
    //  TEMPLATE — copy, rename, fill in, remove the comment markers
    // -----------------------------------------------------------------
    // myapi: {
    //     label: 'My API (what it does)',
    //     kinds: ['carrier'],
    //     baseUrl: 'https://api.example.com',
    //     secrets: { api_key: 'MYAPI_API_KEY' },
    //     config: { account_no: '' },
    //     headers: ({ secrets }) => ({ Authorization: `Bearer ${secrets.api_key}` }),
    //     endpoints: {
    //         track: { method: 'GET', path: ({ params }) => `/v1/track/${encodeURIComponent(params.awb)}` },
    //         create: { method: 'POST', path: '/v1/shipments', body: ({ params, config }) => ({ account: config.account_no, ...params }) }
    //     },
    //     testInput: 'AWB',
    //     async test({ call, input }) {
    //         const d = await call('track', { awb: input.value });
    //         return { ok: true, message: JSON.stringify(d).slice(0, 120) };
    //     }
    // },
};
