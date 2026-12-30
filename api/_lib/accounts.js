// File: api/_lib/accounts.js — rate-card pricing + automatic invoice for counter bookings.
import { serviceHeaders } from './auth.js';
import { SERVICES } from './services.js';

const r3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;
const VOL_DIVISOR = 5000;   // cm³ → volumetric kg

/**
 * Most specific active card wins. Commodity first (e.g. Electronics), then the general card:
 *   dest+cargo → dest+any cargo → any dest+cargo → any+any   (for the commodity, then for '*')
 */
export function pickCard(cards, { dest, cargo, commodity, service }) {
    const d = String(dest || '').toUpperCase(), c = String(cargo || ''), m = String(commodity || '').toUpperCase();
    const live = (cards || []).filter(x => x.active !== false);
    // the contents decide first, then the service: one without its own price is charged the normal price ('*')
    for (const cm of [...(m && m !== 'GEN' && m !== '*' ? [m] : []), '*']) {
        for (const sv of [...(service ? [service] : []), '*']) {
            for (const [cd, cc] of [[d, c], [d, '*'], ['*', c], ['*', '*']]) {
                const hit = live.find(x => x.dest_country_code === cd && x.cargo_type_code === cc && String(x.commodity || '*').toUpperCase() === cm && (x.service_type || '*') === sv);
                if (hit) return hit;
            }
        }
    }
    return null;
}

/** the price of each service type to one destination, per cargo type: { '1': [{ service, text, own }] } (general contents) */
export function servicePrices(cards, { dest, cargos }) {
    const f = (n) => (+n || 0).toFixed(3);
    const text = (c) => ({ per_kg: `${f(c.rate)} a kg`, per_package: `${f(c.rate)} a package`, per_box: `${f(c.rate)} a box`, per_cbm: `${f(c.rate)} a CBM`,
        vol_band: 'By weight', box_size: 'By box size', doc_slab: `${f(c.slab?.base_price)} first ${+c.slab?.base_kg || 0} kg` })[c.method] || null;
    return Object.fromEntries((cargos || []).map(cargo => [cargo, SERVICES.map(service => {
        const card = pickCard(cards, { dest, cargo, service });
        return { service, text: card ? text(card) : null, own: Boolean(card && card.service_type === service) };
    })]));
}

/** Smallest defined size the box fits in (dimensions compared largest-to-largest, so orientation doesn't matter). */
export function fitSize(sizes, box) {
    const b = [box.l, box.w, box.h].map(Number).sort((x, y) => y - x);
    if (b.some(v => !(v > 0))) return null;
    return [...(sizes || [])]
        .map(s => ({ ...s, dims: [s.l, s.w, s.h].map(Number).sort((x, y) => y - x) }))
        .filter(s => s.dims.every((v, i) => v >= b[i]))
        .sort((x, y) => x.dims[0] * x.dims[1] * x.dims[2] - y.dims[0] * y.dims[1] * y.dims[2])[0] || null;
}

/**
 * Price for one group of boxes.
 *   per_kg       rate × chargeable kg            per_package  rate × pieces
 *   per_box      rate × boxes                    vol_band     band price for the chargeable kg (+ extra_per_kg above the last band)
 *   per_cbm      rate × cubic metres (L×W×H cm ÷ 1,000,000)
 *   box_size     each box priced by the smallest size it fits ("per dimension")
 *   doc_slab     documents: first slab (e.g. 0.5 kg) at a fixed price + each extra step — actual weight, no volumetric
 * The minimum charge applies to every method.
 */
export function priceFor(card, { kg = 0, pieces = 1, boxes = 1, dims = [], actualKg } = {}) {
    if (!card) return null;
    const w = Math.max(0, Number(kg) || 0);
    let amount = 0, detail = '', unmatched = 0;
    if (card.method === 'per_kg') { amount = card.rate * w; detail = `${w} kg × ${card.rate}`; }
    else if (card.method === 'per_package') { amount = card.rate * (pieces || 1); detail = `${pieces || 1} pkg × ${card.rate}`; }
    else if (card.method === 'per_box') { amount = card.rate * (boxes || 1); detail = `${boxes || 1} box × ${card.rate}`; }
    else if (card.method === 'per_cbm') {
        const cbm = r3(dims.reduce((s, d) => s + ((+d.l || 0) * (+d.w || 0) * (+d.h || 0)) / 1e6, 0));
        amount = card.rate * cbm; detail = `${cbm} CBM × ${card.rate}`;
        if (dims.some(d => !(d.l > 0 && d.w > 0 && d.h > 0))) unmatched = dims.filter(d => !(d.l > 0 && d.w > 0 && d.h > 0)).length;
    }
    else if (card.method === 'box_size') {
        const names = [];
        dims.forEach(d => { const s = fitSize(card.sizes, d); if (s) { amount += +s.price; names.push(s.name); } else unmatched++; });
        const count = names.reduce((m, n) => ((m[n] = (m[n] || 0) + 1), m), {});
        detail = Object.entries(count).map(([n, c]) => `${c} × ${n}`).join(', ') || 'no box sizes matched';
    }
    else if (card.method === 'doc_slab') {
        const s = card.slab || {}, baseKg = +s.base_kg || 0, base = +s.base_price || 0, stepKg = +s.step_kg || 0, step = +s.step_price || 0;
        const aw = Math.max(0, Number(actualKg ?? kg) || 0);
        const extraSteps = aw > baseKg && stepKg > 0 ? Math.ceil(Math.round((aw - baseKg) / stepKg * 1e6) / 1e6) : 0;
        amount = base + extraSteps * step;
        detail = extraSteps ? `${aw} kg: first ${baseKg} kg ${base} + ${extraSteps} × ${stepKg} kg × ${step}` : `${aw} kg: up to ${baseKg} kg`;
    }
    else if (card.method === 'vol_band') {
        const bands = [...(card.bands || [])].map(b => ({ upto: +b.upto, price: +b.price })).filter(b => b.upto > 0).sort((a, b) => a.upto - b.upto);
        const band = bands.find(b => w <= b.upto);
        if (band) { amount = band.price; detail = `up to ${band.upto} kg`; }
        else if (bands.length) {
            const last = bands[bands.length - 1];
            amount = last.price + (w - last.upto) * (+card.extra_per_kg || 0);
            detail = `${last.upto} kg band + ${r3(w - last.upto)} kg × ${card.extra_per_kg || 0}`;
        }
    }
    const min = +card.min_charge || 0;
    if (amount < min) { amount = min; detail = `minimum charge`; }
    return { amount: r3(amount), currency: card.currency, method: card.method, detail, unmatched };
}

/**
 * Freight for a whole shipment: boxes are grouped by commodity (General, Electronics …) and each group
 * is priced with its own card. boxes: [{ weight, l, w, h, commodity }]
 * → { amount, currency, lines:[{ commodity, description, amount }], missing:[commodities with no card], missing_codes, unmatched }
 */
export function quoteShipment(cards, { service, dest, cargo, boxes = [], commodityNames = {} }) {
    const groups = {};
    boxes.forEach(b => { const c = String(b.commodity || 'GEN').toUpperCase(); (groups[c] ||= []).push(b); });
    const lines = [], missing = [], missing_codes = [];
    let currency = null, unmatched = 0;
    for (const [com, list] of Object.entries(groups)) {
        const card = pickCard(cards, { dest, cargo, commodity: com, service });
        const name = commodityNames[com] || (com === 'GEN' ? 'General' : com);
        if (!card) { missing.push(name); missing_codes.push(com); continue; }
        const actual = list.reduce((s, b) => s + (+b.weight || 0), 0);
        const vol = list.reduce((s, b) => s + ((+b.l || 0) * (+b.w || 0) * (+b.h || 0)) / VOL_DIVISOR, 0);
        const kg = Math.round(Math.max(actual, vol) * 100) / 100;
        const p = priceFor(card, { kg, actualKg: Math.round(actual * 100) / 100, pieces: list.length, boxes: list.length, dims: list });
        currency = card.currency;
        unmatched += p.unmatched || 0;
        lines.push({ commodity: com, description: `Freight${service ? ' · ' + service : ''}${Object.keys(groups).length > 1 || com !== 'GEN' ? ' · ' + name : ''} (${p.detail})`, amount: p.amount });
    }
    return { amount: r3(lines.reduce((s, l) => s + l.amount, 0)), currency, lines, missing, missing_codes, unmatched };
}

/**
 * Extra charge price for this shipment: among items with the same name, the most specific one wins
 * (cargo + destination → cargo → destination → any). Returns null when the charge doesn't apply.
 */
export function matchCharge(items, { name, cargo, dest }) {
    const c = String(cargo || ''), d = String(dest || '').toUpperCase();
    const same = (items || []).filter(x => x.active !== false && x.name === name);
    for (const [cc, dd] of [[c, d], [c, '*'], ['*', d], ['*', '*']]) {
        const hit = same.find(x => (x.cargo_type_code || '*') === cc && (x.dest_country_code || '*') === dd);
        if (hit) return hit;
    }
    return null;
}

// Booking-form payment choice → invoice terms
export const PAY_MAP = { cash: 'cash', card: 'card', bank_transfer: 'bank', bank: 'bank', credit: 'credit', pay_on_delivery: 'pay_on_delivery' };
const KINDS = ['freight', 'package', 'charge', 'material'];

/** Clean invoice lines coming from a page. */
export function cleanLines(lines) {
    return (Array.isArray(lines) ? lines : []).slice(0, 60).map(l => ({
        kind: KINDS.includes(l.kind) ? l.kind : 'freight',
        description: String(l.description || '').trim().slice(0, 200),
        qty: Number(l.qty) > 0 ? Number(l.qty) : 1,
        rate: Number(l.rate) >= 0 ? Math.round(Number(l.rate) * 1000) / 1000 : 0,
        product_id: l.product_id ? Number(l.product_id) : null
    })).filter(l => l.rate > 0);
}

/**
 * Invoice (and receipt when paid now) for a booking saved at the counter. Never throws — returns { invoice } or { error }.
 * lines: itemised charges from the booking form; without them one freight line for fields.amount is used.
 */
export async function autoInvoice({ awb, branch, fields, userName, lines }) {
    const kg = fields.chargeable_weight || fields.weight;
    let items = cleanLines(lines);
    if (!items.length) {
        const amount = r3(fields.amount);
        if (!(amount > 0)) return {};
        items = [{ kind: 'freight', description: `Freight ${awb}${fields.dest_country ? ' to ' + fields.dest_country : ''}${kg ? ` · ${kg} kg` : ''}`, qty: 1, rate: amount }];
    }
    const rest = `${process.env.SUPABASE_URL}/rest/v1`;
    try {
        const br = await fetch(`${rest}/bookings?awb=eq.${encodeURIComponent(awb)}&select=id`, { headers: serviceHeaders() });
        const bookingId = ((br.ok ? await br.json() : [])[0] || {}).id || null;
        const r = await fetch(`${rest}/rpc/invoice_create`, {
            method: 'POST', headers: serviceHeaders(),
            body: JSON.stringify({
                p_branch: branch.branch_code, p_booking_id: bookingId, p_awb: awb,
                p_customer_name: fields.shipper || null, p_customer_phone: fields.shipper_phone || null,
                p_currency: branch.currency || 'OMR', p_lines: items, p_tax_rate: +branch.tax_rate || 0,
                p_pay_method: PAY_MAP[fields.payment_method] || 'credit',
                p_due_days: 30, p_notes: null, p_user_name: userName, p_pay_account: fields.pay_account || null
            })
        });
        const out = await r.json().catch(() => ({}));
        if (r.ok && out.payment && PAY_MAP[fields.payment_method] === 'card') await applyCardFee(rpcCall, out.payment, fields.card_fee_pct, userName).catch(() => null);
        return r.ok ? { invoice: out } : { error: out.message || 'Invoice not created.' };
    } catch (e) {
        return { error: e.message };
    }
}


// ---------------------------------------------------------------- a shipment's payment
const rest = () => `${process.env.SUPABASE_URL}/rest/v1`;
const rpcCall = async (fn, args) => {
    const r = await fetch(`${rest()}/rpc/${fn}`, { method: 'POST', headers: serviceHeaders(), body: JSON.stringify(args) });
    const out = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(out.message || `${fn} failed`), { status: 400 });
    return out;
};

/** the shipment's invoice (not void) with total / paid / balance → { status: 'paid' | 'partial' | 'unpaid' | 'none', invoice } */
export async function bookingMoney(awb) {
    const r = await fetch(`${rest()}/invoices?awb=eq.${encodeURIComponent(awb)}&status=neq.void&select=id,invoice_no,currency,total,paid,discount,balance,status,issued_at&order=issued_at.desc&limit=1`, { headers: serviceHeaders() });
    const inv = (r.ok ? await r.json() : [])[0] || null;
    if (!inv) return { status: 'none', invoice: null };
    const total = r3(inv.total), paid = r3(inv.paid), balance = r3(inv.balance), discount = r3(inv.discount);   // paid includes the discount
    return { status: balance <= 0 && total > 0 ? 'paid' : paid > 0 ? 'partial' : 'unpaid', invoice: { ...inv, total, paid, balance, discount } };
}

/**
 * Records money received for a shipment (cash / card / bank transfer; full or part). A shipment without an invoice
 * (e.g. an Al-Farha Online order) first gets one for `charge`. Returns { money, receipt }.
 */
/** The company banks a branch can take card / transfer payments into: its own and Main Office's (receive_accounts). */
export async function receiveAccounts(branchCode) {
    try { return (await rpcCall('receive_accounts', { p_branch: branchCode })) || []; } catch { return []; }
}

/**
 * The bank a card / transfer receipt goes into. Card: only banks with a card machine (pos). Staff must choose one when
 * any is set up (required); with none set up, or for automatic receipts (Al-Farha Online), null = the old card / bank lines.
 */
export function pickPayAccount(list, method, account, required = true) {
    const m = PAY_MAP[method] || method;
    if (m !== 'card' && m !== 'bank') return null;
    const ok = (list || []).filter(a => m === 'bank' || a.pos);
    const a = ok.find(x => x.account_code === String(account || ''));
    if (a) return a.account_code;
    if (account && (list || []).some(x => x.account_code === String(account))) throw Object.assign(new Error('That bank has no card machine — choose the bank whose machine was used.'), { status: 400 });
    if (!ok.length || !required) return null;
    throw Object.assign(new Error(m === 'card' ? 'Choose which card machine (bank) was used.' : 'Choose which bank account the transfer came into.'), { status: 400 });
}

/** a card charge % typed on the payment form: a number 0–20, or null (= the card machine's own %, already booked) */
export const cardFeePct = (v) => (v === '' || v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));

/** books a different bank charge on one card payment (payment_card_fee books only the change) */
export async function applyCardFee(call, payment, pct, userName) {
    const p = cardFeePct(pct);
    if (p === null || !payment?.id) return null;
    return call('payment_card_fee', { p_payment_id: payment.id, p_pct: p, p_user_name: userName });
}

export async function bookingPayment({ booking, branch, userName, amount, method, reference, charge, account, required = true, roundOff = false, roundOffBig = false, cardFee = null, discount = '' }) {
    let money = await bookingMoney(booking.awb);
    if (!money.invoice) {
        const c = r3(charge);
        if (!(c > 0)) throw Object.assign(new Error('This shipment has no invoice yet — enter the charge first.'), { status: 400 });
        const made = await autoInvoice({ awb: booking.awb, branch, userName,
            fields: { amount: c, shipper: booking.shipper, shipper_phone: booking.shipper_phone, dest_country: booking.dest_country, weight: booking.weight, chargeable_weight: booking.chargeable_weight, payment_method: 'credit' } });
        if (made.error) throw Object.assign(new Error(made.error), { status: 400 });
        money = await bookingMoney(booking.awb);
    }
    const amt = r3(amount);
    let receipt = null;
    if (amt > 0) {
        if (money.invoice.balance <= 0) throw Object.assign(new Error('This shipment is already paid in full.'), { status: 409 });
        if (amt > money.invoice.balance + 0.0005) throw Object.assign(new Error(`That is more than the balance (${money.invoice.currency} ${money.invoice.balance.toFixed(3)}).`), { status: 400 });
        const m = PAY_MAP[method];
        if (!['cash', 'card', 'bank'].includes(m)) throw Object.assign(new Error('Choose cash, card or bank transfer.'), { status: 400 });
        const acct = pickPayAccount(m === 'cash' ? [] : await receiveAccounts(branch.branch_code), m, account, required);
        // round-off: the small leftover is written off and the invoice is paid in full (payment_record_round)
        // discount (the reason): what is left after this payment is given as a discount (payment_record_discount)
        receipt = await rpcCall(discount ? 'payment_record_discount' : roundOff ? 'payment_record_round' : 'payment_record', { p_invoice_id: money.invoice.id, p_amount: amt, p_method: m, p_reference: String(reference || '').trim().slice(0, 80) || null, p_user_name: userName, p_account: acct, ...(discount ? { p_reason: discount } : roundOff && roundOffBig ? { p_big: true } : {}) });
        if (m === 'card') { const fee = await applyCardFee(rpcCall, receipt, cardFee, userName); if (fee) receipt = { ...receipt, card_fee: fee.card_fee, card_fee_pct: fee.card_fee_pct }; }
        money = await bookingMoney(booking.awb);
    }
    return { money, receipt };
}

export const discountReason = (v) => String(v || '').trim().slice(0, 200);
/** gives (part of) what is still due on a shipment as a discount; no amount = all of it */
export async function bookingDiscount({ awb, userName, amount, reason }) {
    const { invoice } = await bookingMoney(awb);
    if (!invoice) throw Object.assign(new Error('This shipment has no invoice yet.'), { status: 400 });
    const discount = await rpcCall('invoice_discount', { p_invoice_id: invoice.id, p_amount: amount === '' || amount == null ? null : r3(amount), p_reason: discountReason(reason), p_user_name: userName });
    return { discount, money: await bookingMoney(awb) };
}
