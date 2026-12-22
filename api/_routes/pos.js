// File: api/_routes/pos.js — POS tablets: a counter tablet that sells packing materials without an ERP account.
// Tablet: its key is an HttpOnly cookie (scripts and people at the tablet cannot read or copy it; only its hash is stored)
// and opens nothing but this file: every other route asks for an ERP sign-in.
//   POST { action:'start' }                    a new key (cookie) and a 6-digit code (10 minutes) to show on the tablet
//   GET  ?view=tablet                          waiting | expired | removed | active + what the branch sells, names, banks
//   POST { action:'sale', kind, staff_id, … }  kind: invoice (walk-in) | carton_sale (Al-Farha order)
// Manager (their own branch) / head office (any branch), signed in:
//   GET  ?view=manage[&branch]                 tablets and names
//   POST { action:'lookup', code }             which device is asking, shown before activating
//   POST { action:'activate', code, name } | { action:'remove', id } | { action:'staff_add', name } | { action:'staff_remove', id }
import { randomBytes, randomInt, createHash } from 'node:crypto';
import { requireSession, serviceHeaders, ADMIN_ROLES } from '../_lib/auth.js';
import accounts from './accounts.js';

const enc = encodeURIComponent;
const CODE_MIN = 10, STARTS = 12, STARTS_ALL = 200;   // new codes in 10 minutes: from one address, from everywhere
const IDLE_DAYS = 30;                                 // a tablet not used for this long must be activated again
const MAX_QTY = 200;                                  // per item in one tablet sale; bigger sales are made in the ERP
const COOKIE = 'alf_pos';
const keyOf = (req) => (String(req.headers.cookie || '').match(/(?:^|;\s*)alf_pos=([0-9a-f]{64})(?:;|$)/) || [])[1] || '';
const setKey = (res, key) => res.setHeader('Set-Cookie', `${COOKIE}=${key}; Path=/api/pos; HttpOnly; Secure; SameSite=Strict; Max-Age=${key ? 34560000 : 0}`);
const ipOf = (req) => String(req.headers['x-forwarded-for'] || '').split(',')[0].trim().slice(0, 60) || 'unknown';
function deviceOf(ua = '') {
    const os = /Android/i.test(ua) ? (/Mobile/i.test(ua) ? 'Android phone' : 'Android tablet') : /iPad/i.test(ua) ? 'iPad' : /iPhone/i.test(ua) ? 'iPhone' : /Windows/i.test(ua) ? 'Windows computer' : /Macintosh/i.test(ua) ? 'Mac or iPad' : 'Unknown device';
    const app = /Edg/i.test(ua) ? 'Edge' : /SamsungBrowser/i.test(ua) ? 'Samsung Internet' : /Chrome|CriOS/i.test(ua) ? 'Chrome' : /Firefox/i.test(ua) ? 'Firefox' : /Safari/i.test(ua) ? 'Safari' : '';
    return app ? `${os} · ${app}` : os;
}
function placeOf(h) {
    let city = ''; try { city = decodeURIComponent(h['x-vercel-ip-city'] || ''); } catch { /* not readable */ }
    return [city, h['x-vercel-ip-country']].filter(Boolean).join(', ').slice(0, 80) || null;
}
const sha = (v) => createHash('sha256').update(String(v)).digest('hex');
const str = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
class UserError extends Error { constructor(m, s = 400) { super(m); this.status = s; } }

export default async function handler(req, res) {
    const rest = `${process.env.SUPABASE_URL}/rest/v1`;
    const db = async (path, method = 'GET', body) => {
        const r = await fetch(`${rest}/${path}`, { method, headers: { ...serviceHeaders(), Prefer: 'return=representation' }, body: body ? JSON.stringify(body) : undefined });
        const out = await r.json().catch(() => null);
        if (!r.ok) { const e = new Error(out?.message || 'Could not reach the database.'); e.code = out?.code; throw e; }
        return out || [];
    };
    // the ERP's own counter sale, as counter staff of the tablet's branch: same checks, same prices, nothing else
    const asStaff = (t, name, method, query, body) => new Promise((resolve, reject) => {
        const out = { code: 200, status(c) { this.code = c; return this; }, setHeader() {}, json(b) { resolve({ code: this.code, body: b }); return this; } };
        accounts({ method, query, body, headers: {}, internalSession: { user: { id: null, email: null }, employee: { full_name: name }, role: 'staff', branch: t.branch_code } }, out).catch(reject);
    });
    const now = () => new Date().toISOString();

    try {
        const b = req.body || {}, q = req.query || {};
        const token = keyOf(req);
        res.setHeader('Cache-Control', 'no-store');
        // only the ERP's own pages may post here, never a form or script on another site
        const from = req.headers['sec-fetch-site'];
        if (req.method === 'POST' && from && from !== 'same-origin') return res.status(403).json({ error: 'Not allowed.' });

        // ---------- the tablet ----------
        if (req.method === 'POST' && b.action === 'start') {
            const ip = ipOf(req);
            const recent = await db(`pos_tablets?created_at=gt.${enc(new Date(Date.now() - CODE_MIN * 60e3).toISOString())}&select=ip&limit=${STARTS_ALL}`);
            if (recent.length >= STARTS_ALL || recent.filter(r => r.ip === ip).length >= STARTS) throw new UserError('Too many new codes. Wait 10 minutes and try again.', 429);
            // tablets that were never activated
            await db(`pos_tablets?branch_code=is.null&code_expires_at=lt.${enc(new Date(Date.now() - 864e5).toISOString())}`, 'DELETE');
            await db(`pos_tablets?code=not.is.null&code_expires_at=lt.${enc(now())}`, 'PATCH', { code: null });
            const key = randomBytes(32).toString('hex'), expires = new Date(Date.now() + CODE_MIN * 60e3).toISOString();
            for (let i = 0; ; i++) {
                const code = String(randomInt(0, 1e6)).padStart(6, '0');
                try { await db('pos_tablets', 'POST', { token_hash: sha(key), code, code_expires_at: expires, ip, device: deviceOf(req.headers['user-agent']), place: placeOf(req.headers) }); setKey(res, key); return res.status(200).json({ code, expires_at: expires }); }
                catch (e) { if (e.code !== '23505' || i > 4) throw e; }       // the same code is waiting on another tablet
            }
        }
        if ((req.method === 'GET' && q.view === 'tablet') || b.action === 'sale') {
            const t = token ? (await db(`pos_tablets?token_hash=eq.${sha(token)}&select=*`))[0] : null;
            if (t?.branch_code && !t.removed_at && Date.now() - new Date(t.last_seen_at || t.activated_at) > IDLE_DAYS * 864e5) {
                t.removed_at = now(); await db(`pos_tablets?id=eq.${t.id}`, 'PATCH', { removed_at: t.removed_at });
            }
            if (!t || t.removed_at) return b.action === 'sale' ? res.status(403).json({ error: 'This tablet is not active any more. Ask your manager for a new code.', removed: true }) : res.status(200).json({ status: 'removed' });
            if (!t.branch_code) {
                if (b.action === 'sale') return res.status(403).json({ error: 'This tablet is not active yet.' });
                return res.status(200).json({ status: t.code && new Date(t.code_expires_at) > new Date() ? 'waiting' : 'expired' });
            }
            const staff = await db(`pos_staff?branch_code=eq.${enc(t.branch_code)}&active=is.true&select=id,name&order=name`);
            if (b.action === 'sale') {
                if (!['invoice', 'carton_sale'].includes(b.kind)) throw new UserError('Unknown sale.');
                if (Array.isArray(b.lines) && b.lines.some(l => +l?.qty > MAX_QTY)) throw new UserError(`The most of one item in a sale is ${MAX_QTY}. Ask your manager to make this sale in the ERP.`);
                const by = staff.find(s => s.id === +b.staff_id);
                if (staff.length && !by) throw new UserError('Choose who is serving.');
                const name = by?.name || t.name || 'POS tablet';
                req.auditUser = { id: null, name, role: 'pos_tablet', branch: t.branch_code };
                const out = await asStaff(t, name, 'POST', {}, { action: b.kind, lines: b.lines, awb: b.awb, customer_name: b.customer_name, pay_method: b.pay_method, pay_account: b.pay_account, card_fee_pct: b.card_fee_pct });
                return res.status(out.code).json(out.code < 500 ? out.body : { error: 'Something went wrong. Try again.' });
            }
            if (!t.last_seen_at || Date.now() - new Date(t.last_seen_at) > 5 * 60e3) { await db(`pos_tablets?id=eq.${t.id}`, 'PATCH', { last_seen_at: now() }); setKey(res, token); }   // keeps the cookie from running out
            const [sells, banks] = await Promise.all([asStaff(t, 'POS', 'GET', { view: 'counter_sale' }), asStaff(t, 'POS', 'GET', { view: 'pay_accounts' })]);
            if (sells.code !== 200) return res.status(500).json({ error: 'Something went wrong. Try again.' });
            return res.status(200).json({ status: 'active', tablet: t.name, staff, ...sells.body,
                // only what the bank choice needs
                accounts: (banks.body?.accounts || []).map(a => ({ account_code: a.account_code, name: a.name, pos: a.pos, main_office: a.main_office, card_fee_pct: a.card_fee_pct })) });
        }

        // ---------- the manager ----------
        const session = await requireSession(req, res, [...ADMIN_ROLES, 'branch_manager']);
        if (!session) return;
        const full = ADMIN_ROLES.includes(session.role), by = session.employee?.full_name || session.user.email;
        const branch = full ? str(q.branch || b.branch, 20).toUpperCase() : session.branch;
        if (!branch) throw new UserError('Choose the branch.');
        const br = (await db(`branches?branch_code=eq.${enc(branch)}&select=branch_code,branch_name,branch_type`))[0];
        if (!br || br.branch_type === 'main_office') throw new UserError('Choose a branch that sells at the counter.');

        if (req.method === 'GET') {
            const [tablets, staff] = await Promise.all([
                db(`pos_tablets?branch_code=eq.${enc(branch)}&removed_at=is.null&select=id,name,activated_at,activated_by,last_seen_at&order=activated_at.desc`),
                db(`pos_staff?branch_code=eq.${enc(branch)}&active=is.true&select=id,name&order=name`)
            ]);
            return res.status(200).json({ branch, name: br.branch_name, tablets, staff });
        }
        if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
        if (b.action === 'lookup' || b.action === 'activate') {
            const code = String(b.code || '').replace(/\D/g, '');
            if (code.length !== 6) throw new UserError('Enter the 6 digits shown on the tablet.');
            if (b.action === 'lookup') {
                const w = (await db(`pos_tablets?code=eq.${code}&branch_code=is.null&removed_at=is.null&code_expires_at=gt.${enc(now())}&select=device,place,ip,created_at`))[0];
                if (!w) throw new UserError('That code is wrong or has expired. Check the tablet.');
                return res.status(200).json({ device: w.device, place: w.place, minutes: Math.max(0, Math.round((Date.now() - new Date(w.created_at)) / 60e3)), same_network: w.ip === ipOf(req) });
            }
            // one update decides: the code must still be waiting, and it is used up
            const done = await db(`pos_tablets?code=eq.${code}&branch_code=is.null&removed_at=is.null&code_expires_at=gt.${enc(now())}`, 'PATCH',
                { branch_code: branch, name: str(b.name, 40) || 'POS tablet', code: null, code_expires_at: null, activated_at: now(), activated_by: by });
            if (!done.length) throw new UserError('That code is wrong or has expired. Check the tablet.');
            return res.status(200).json({ success: true, id: done[0].id, name: done[0].name, branch_name: br.branch_name });
        }
        if (b.action === 'remove') {
            const out = await db(`pos_tablets?id=eq.${enc(b.id)}&branch_code=eq.${enc(branch)}&removed_at=is.null`, 'PATCH', { removed_at: now() });
            if (!out.length) throw new UserError('Tablet not found.', 404);
            return res.status(200).json({ success: true });
        }
        if (b.action === 'staff_add') {
            const name = str(b.name, 40);
            if (name.length < 2) throw new UserError('Enter the name.');
            try { await db('pos_staff', 'POST', { branch_code: branch, name, created_by: by }); } catch (e) { throw e.code === '23505' ? new UserError(`${name} is already in the list.`) : e; }
            return res.status(200).json({ success: true });
        }
        if (b.action === 'staff_remove') {
            const out = await db(`pos_staff?id=eq.${enc(b.id)}&branch_code=eq.${enc(branch)}&active=is.true`, 'PATCH', { active: false });
            if (!out.length) throw new UserError('Name not found.', 404);
            return res.status(200).json({ success: true });
        }
        throw new UserError('Unknown action.');
    } catch (e) {
        if (!(e instanceof UserError)) console.error('[pos]', e.message);
        return res.status(e.status || 500).json({ error: e instanceof UserError ? e.message : 'Something went wrong. Try again.' });
    }
}
