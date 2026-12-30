// Visits to the customer tracking site (track-alf), without the staff. The site sends a random visitor number, the
// language, the kind of device and the country with each lookup. The internet address is only used here, for a moment,
// to make a one-way code: a device that used the ERP in the last day has the same code, so its visits are left out.
import { createHash } from 'node:crypto';
import { serviceHeaders } from './auth.js';

const rpc = (fn, body) => fetch(`${process.env.SUPABASE_URL}/rest/v1/rpc/${fn}`, { method: 'POST', headers: serviceHeaders(), body: JSON.stringify(body), signal: AbortSignal.timeout(2500) });

/** one device on one connection: the same phone gives the same code in the ERP app and in its browser */
export function deviceCode(ip, ua) {
    const at = String(ip || '').split(',')[0].trim(), on = (/\(([^)]*)\)/.exec(String(ua || '')) || [])[1];
    return at && on ? createHash('sha256').update(`${process.env.TRACK_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || ''}|${at}|${on}`).digest('hex') : null;
}

const noted = new Map();
/** a signed-in member of staff is using the ERP on this device (written at most every six hours) */
export async function noteStaffDevice(req) {
    const h = req.headers || {}, code = deviceCode(h['x-forwarded-for'] || h['x-real-ip'], h['user-agent']);
    if (!code || (noted.get(code) || 0) > Date.now()) return;
    if (noted.size > 2000) noted.clear();
    noted.set(code, Date.now() + 6 * 36e5);
    try { const r = await rpc('staff_device_seen', { p_code: code }); if (!r.ok) noted.delete(code); } catch { noted.delete(code); }
}

const LANG = /^(en|ar|ml|te|hi|ta|bn|ur|ne)$/, DEVICES = ['iPhone', 'iPad', 'Android phone', 'Android tablet', 'Computer', 'Other'], VIA = ['link', 'typed', 'recent'];
/** what the tracking site says about a visit (its x-visit header), or null */
export function readVisit(header) {
    let v;
    try { v = JSON.parse(decodeURIComponent(String(header || ''))); } catch { return null; }
    if (!v || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v.id || '')) return null;
    return { id: v.id, lang: LANG.test(v.lang) ? v.lang : null, device: DEVICES.includes(v.device) ? v.device : null, via: VIA.includes(v.via) ? v.via : null,
        country: /^[A-Z]{2}$/.test(v.country || '') ? v.country : null, code: deviceCode(v.ip, v.ua) };
}

/** counts a visit; tracking never waits long for it or fails because of it */
export async function addVisit(v, kind, awb = null) {
    if (!v) return;
    try { await rpc('track_visit_add', { p_visitor: v.id, p_kind: kind, p_awb: awb, p_via: v.via, p_lang: v.lang, p_device: v.device, p_country: v.country, p_code: v.code }); } catch { /* not counted */ }
}
