// Customer portal sign-in: the codes and hashes shared by api/_routes/portal.js (makes them) and api/wa-hook.js
// (receives them). Tables and rules: supabase/migrations/067_customer_portal.sql.
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { serviceHeaders } from './auth.js';

export const sha = (v) => createHash('sha256').update(String(v)).digest('hex');
export const codeHash = (ref, code) => sha(`${ref}:${code}`);
export const newSecret = () => randomBytes(32).toString('hex');
export const newCode = () => String(randomInt(0, 1e6)).padStart(6, '0');
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';           // no 0/O, 1/I/L
export const newRef = () => Array.from({ length: 6 }, () => LETTERS[randomInt(LETTERS.length)]).join('');

export const safeEqual = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x, y); };

/** the message the customer sends. It says what it does, so nobody is tricked into sending someone else's code. */
export const signInText = (ref, code) => `VERIFY ${ref} ${code}\nSign in to my Al-Farha Cargo shipments. Only send this if you opened the sign-in page yourself.`;
export function readSignIn(text) {
    const m = /^\s*VERIFY\s+([A-Z0-9]{6})\s+(\d{6})\b/i.exec(String(text || ''));
    return m ? { ref: m[1].toUpperCase(), code: m[2] } : null;
}

/** Meta signs every call: X-Hub-Signature-256 = sha256=<HMAC of the exact body with the app secret> */
export const metaSigned = (raw, header, secret) => Boolean(secret && header)
    && safeEqual(header, `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`);

/** text messages in a WhatsApp webhook call: [{ from, text }] */
export function incomingTexts(payload) {
    return (payload?.entry || []).flatMap(e => e?.changes || []).filter(c => c?.field === 'messages')
        .flatMap(c => c.value?.messages || []).filter(m => m?.type === 'text' && /^\d{8,15}$/.test(String(m.from || '')))
        .map(m => ({ from: String(m.from), text: String(m.text?.body || '') }));
}

export async function rpc(fn, body, select = '') {
    const r = await fetch(`${process.env.SUPABASE_URL}/rest/v1/rpc/${fn}${select}`, { method: 'POST', headers: serviceHeaders(), body: JSON.stringify(body) });
    const out = await r.json().catch(() => null);
    if (!r.ok) throw Object.assign(new Error(out?.message || `${fn} failed`), { code: out?.code });
    return out;
}
