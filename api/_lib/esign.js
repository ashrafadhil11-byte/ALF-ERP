// Online signing of the booking Declaration (shipper not in the office). Migration 068.
//   Staff: bookings POST { action:'esign_send', awb } → a private link for WhatsApp (staff tap Send).
//   Shipper: track-alf /s/<token> → api/track GET ?s=<token>, POST { action:'sign', token, name, signature, lang }.
// The link itself is the proof that it reached the shipper's WhatsApp (method 'whatsapp_link'): it works once,
// for LINK_DAYS days, and only while the booking still matches what the shipper was shown.
// The shipper never sees forwarding / delivery agents, branch codes, staff names or notes.
import { createHash, randomBytes } from 'node:crypto';
import { serviceHeaders } from './auth.js';
import { bookingMoney } from './accounts.js';

export const TRACK_SITE = 'https://track-alf.vercel.app';
export const LINK_DAYS = 3;
const enc = encodeURIComponent;
const rest = () => `${process.env.SUPABASE_URL}/rest/v1`;

export const newToken = () => randomBytes(16).toString('hex');
export const signLink = (token) => `${TRACK_SITE}/s/${token}`;
export const validToken = (t) => /^[a-f0-9]{32}$/.test(String(t || ''));

const MODES = { 1: 'AIR', 2: 'SEA', 3: 'LAND' };
const r3 = (n) => Math.round(Number(n) * 1000) / 1000;

/** what the shipper is shown and agrees to (and what "changed after signing" compares) */
export function snapshotOf(b, money) {
    const inv = money?.invoice;
    const total = inv ? r3(inv.total) : b.amount != null && b.amount !== '' ? r3(b.amount) : null;
    return {
        awb: b.awb,
        mode: MODES[String(b.cargo_type_code || '')] || null,
        booked_at: b.booked_at || null,
        shipper: b.shipper || null,
        receiver: b.consignee || null,
        destination: [b.dest_city, b.dest_country].filter(Boolean).join(', ') || null,
        pieces: b.pieces != null ? Number(b.pieces) : null,
        weight: b.chargeable_weight != null ? r3(b.chargeable_weight) : b.weight != null ? r3(b.weight) : null,
        total: Number.isFinite(total) ? total : null,
        currency: inv?.currency || (total != null ? 'OMR' : null)
    };
}

/** same booking content → same fingerprint (keys in a fixed order) */
export function hashOf(snap) {
    const keys = ['awb', 'mode', 'shipper', 'receiver', 'destination', 'pieces', 'weight', 'total', 'currency'];
    return createHash('sha256').update(JSON.stringify(keys.map(k => snap?.[k] ?? null))).digest('hex');
}

/** the number the link goes to: the shipper's WhatsApp, else their phone */
export const shipperPhone = (b) => String(b.shipper_whatsapp || b.shipper_phone || '').trim();

/** "+968 9123 5432" → "+968 •••• 5432" */
export function maskPhone(p) {
    const s = String(p || '').trim();
    const d = s.replace(/\D/g, '');
    if (d.length < 5) return s ? '••••' : '';
    const cc = s.startsWith('+') ? (s.match(/^\+(\d{1,3})[\s-]/)?.[1] || (d.startsWith('968') ? '968' : '')) : '';
    return `${cc ? `+${cc} ` : ''}•••• ${d.slice(-4)}`;
}

/** 22 Dec 2026 14:32 (Oman time) */
export function omanTime(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Muscat', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
        .formatToParts(d).map(x => [x.type, x.value]));
    return `${p.day} ${p.month} ${p.year} ${p.hour}:${p.minute}`;
}
const omanDay = (iso) => omanTime(iso).split(' ').slice(0, 2).join(' ');

/** the line under the signature on the Booking cum Invoice */
export const printLine = (s) => `Accepted online · ${omanTime(s.signed_at)} · ${s.method === 'whatsapp_otp' ? 'OTP' : 'WhatsApp'} ${maskPhone(s.phone)}`.trim();

/** the WhatsApp message staff send (English, then Arabic) */
export function sendMessage(snap, link, expiresAt) {
    const what = [snap.pieces ? `${snap.pieces} box${snap.pieces === 1 ? '' : 'es'}` : '', snap.destination ? `to ${snap.destination}` : '', snap.total != null ? `${snap.currency || ''} ${snap.total.toFixed(3)}`.trim() : '']
        .filter(Boolean).join(', ');
    return [
        `Al-Farha Cargo: please check your booking ${[snap.mode, snap.awb].filter(Boolean).join(' ')}${what ? ` (${what})` : ''} and sign the Declaration here:`,
        link,
        `This link works once and ends on ${omanDay(expiresAt)}.`,
        'الفرحة للشحن: يرجى مراجعة حجزك وتوقيع الإقرار عبر الرابط أعلاه.'
    ].join('\n');
}

/**
 * The booking's signing state for staff, from its links (newest first) and the booking as it is now:
 * none | waiting | signed (matches the booking as it is now) | changed (signed, then boxes / weight / total / destination edited) | ended (not signed in time / cancelled)
 */
export function esignState(rows, currentHash, now = Date.now()) {
    const list = rows || [];
    const latest = list[0];
    if (!latest) return { state: 'none' };
    const signed = list.find(r => r.status === 'signed');
    const base = { sent_at: latest.sent_at, sent_by: latest.sent_by, expires_at: latest.expires_at, phone: maskPhone(latest.phone) };
    // a signature that still matches the booking stands, even when another link was sent after it
    const valid = currentHash && list.find(r => r.status === 'signed' && r.snapshot_hash === currentHash);
    if (valid) return { state: 'signed', ...base, ...signedView(valid) };
    if (latest.status === 'sent' && Date.parse(latest.expires_at) > now) return { state: 'waiting', ...base, ...(signed ? { previous: signedView(signed) } : {}) };
    if (signed) {
        const v = signedView(signed);
        return currentHash && signed.snapshot_hash !== currentHash ? { state: 'changed', ...base, ...v } : { state: 'signed', ...base, ...v };
    }
    return { state: 'ended', ...base };
}
function signedView(s) {
    return { signed_at: s.signed_at, signer_name: s.signer_name, signature: s.signature || null, method: s.method, signed_phone: maskPhone(s.phone),
        ip: s.ip || null, user_agent: s.user_agent || null, lang: s.lang || null, print_line: printLine(s) };
}

// ---------------- database ----------------
const COLS = 'id,booking_id,awb,status,method,phone,snapshot,snapshot_hash,sent_by,sent_at,expires_at,signed_at,signer_name,signature,lang,ip,user_agent';

export async function linksFor(bookingId, limit = 10) {
    const r = await fetch(`${rest()}/booking_signatures?booking_id=eq.${enc(bookingId)}&select=${COLS}&order=sent_at.desc&limit=${limit}`, { headers: serviceHeaders() });
    return r.ok ? r.json() : [];
}

export async function currentSnapshot(bookingOrId) {
    let b = bookingOrId;
    if (typeof b === 'string') {
        const r = await fetch(`${rest()}/bookings?id=eq.${enc(b)}&select=*&limit=1`, { headers: serviceHeaders() });
        b = (r.ok ? await r.json() : [])[0];
        if (!b) return null;
    }
    return snapshotOf(b, await bookingMoney(b.awb).catch(() => null));
}

/** staff: make a new link (the open one stops working) */
export async function esignSend(booking, userName) {
    const phone = shipperPhone(booking);
    if (!phone.replace(/\D/g, '')) throw Object.assign(new Error('This booking has no shipper phone or WhatsApp number.'), { status: 400 });
    const snap = await currentSnapshot(booking);
    if (esignState(await linksFor(booking.id), hashOf(snap)).state === 'signed') throw Object.assign(new Error('This booking is already signed online.'), { status: 409 });
    const token = newToken();
    const r = await fetch(`${rest()}/rpc/esign_send`, {
        method: 'POST', headers: serviceHeaders(),
        body: JSON.stringify({ p_booking_id: booking.id, p_token: token, p_phone: phone, p_snapshot: snap, p_hash: hashOf(snap), p_user_name: userName, p_days: LINK_DAYS })
    });
    const out = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(out.message || 'Could not make the signing link.'), { status: 400 });
    const link = signLink(token);
    return { link, phone, expires_at: out.expires_at, message: sendMessage(snap, link, out.expires_at) };
}

/** staff: the booking's signing state */
export async function esignStatus(booking) {
    const rows = await linksFor(booking.id);
    if (!rows.length) return { state: 'none' };
    const snap = await currentSnapshot(booking);
    return esignState(rows, snap ? hashOf(snap) : null);
}

/** shipper: what the link shows. state open | signed | ended (used, too old, replaced, or the booking changed) */
export async function publicLink(token) {
    if (!validToken(token)) return { state: 'ended' };
    const r = await fetch(`${rest()}/booking_signatures?token=eq.${enc(token)}&select=booking_id,status,snapshot,snapshot_hash,expires_at,signed_at,signer_name&limit=1`, { headers: serviceHeaders() });
    const s = (r.ok ? await r.json() : [])[0];
    if (!s || s.status === 'cancelled') return { state: 'ended' };
    if (s.status === 'signed') return { state: 'signed', signed_at: s.signed_at, signer_name: s.signer_name, booking: s.snapshot };
    if (Date.parse(s.expires_at) <= Date.now()) return { state: 'ended' };
    const now = await currentSnapshot(s.booking_id);
    if (!now || hashOf(now) !== s.snapshot_hash) return { state: 'ended' };
    return { state: 'open', booking: s.snapshot, expires_at: s.expires_at };
}

const ACCEPT_ERRORS = {
    ENDED: [410, 'This link has ended. Please ask us for a new one.'],
    SIGNED: [409, 'This booking is already signed. Thank you.'],
    CHANGED: [410, 'This booking was changed. Please ask us for a new link.'],
    NAME: [400, 'Please write your name.'],
    SIGNATURE: [400, 'Please sign in the box.']
};

/** shipper: accept and sign */
export async function esignAccept({ token, name, signature, lang, ip, userAgent }) {
    if (!validToken(token)) throw Object.assign(new Error(ACCEPT_ERRORS.ENDED[1]), { status: 410 });
    const r0 = await fetch(`${rest()}/booking_signatures?token=eq.${enc(token)}&select=booking_id&limit=1`, { headers: serviceHeaders() });
    const row = (r0.ok ? await r0.json() : [])[0];
    if (!row) throw Object.assign(new Error(ACCEPT_ERRORS.ENDED[1]), { status: 410 });
    const now = await currentSnapshot(row.booking_id);
    const r = await fetch(`${rest()}/rpc/esign_accept`, {
        method: 'POST', headers: serviceHeaders(),
        body: JSON.stringify({ p_token: token, p_hash: now ? hashOf(now) : '', p_name: String(name || '').slice(0, 120), p_signature: String(signature || ''),
            p_lang: String(lang || '').slice(0, 8), p_ip: String(ip || '').slice(0, 64), p_user_agent: String(userAgent || '').slice(0, 300) })
    });
    const out = await r.json().catch(() => ({}));
    if (!r.ok) {
        const [status, msg] = ACCEPT_ERRORS[String(out.message || '').trim()] || [500, 'Could not save. Please try again.'];
        throw Object.assign(new Error(msg), { status });
    }
    return { signed_at: out.signed_at };
}
