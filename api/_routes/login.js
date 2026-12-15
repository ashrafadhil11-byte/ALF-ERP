// File: api/_routes/login.js — sign in with username (or email) and password.
// Safety: a wrong username and a wrong password get the same answer (no hint which usernames exist).
// After 5 wrong passwords the account is locked for 15 minutes; a good sign-in resets the count.
// Deactivated users (Staff & Users) cannot sign in.
//
// The installed phone app (migration 057): after the password sign-in, staff set a 6-digit PIN for that phone; when the
// sign-in ends, the PIN signs them in again there.
//   POST { username, password, device: true }          → also returns refresh_token (only to set up the PIN)
//   POST { action:'pin_setup', pin, refresh_token }     (signed in) → { device_id, device_secret } kept by the phone
//   POST { action:'pin', device_id, device_secret, pin } → same answer as a password sign-in
//   POST { action:'pin_renew', device_id, device_secret, refresh_token } (signed in with the password again) → the same PIN
//        keeps working with the new sign-in; another person's phone answers "forget" (then that person sets their own PIN)
//   POST { action:'pin_change', device_id, device_secret, pin | password, new_pin } (signed in) → a new PIN for this phone
//   POST { action:'pin_forget', device_id, device_secret } → the phone needs the password again
// Signing out keeps the PIN: the PIN is set once and used from then on.
// The renewal token is stored encrypted with a key made from the phone's secret; 5 wrong PINs forget the phone.
import crypto from 'node:crypto';
import { normalizeRole, serviceHeaders, requireSession } from '../_lib/auth.js';

const PIN_TRIES = 5;
const PIN_RE = /^\d{6}$/;
/** why this PIN can't be used, or '' */
export function pinProblem(pin) {
    if (!PIN_RE.test(pin)) return 'The PIN must be 6 digits.';
    if (/^(\d)\1{5}$/.test(pin) || '0123456789'.includes(pin) || '9876543210'.includes(pin)) return 'Choose a PIN that is harder to guess (not 111111 or 123456).';
    return '';
}
const sha = (v) => crypto.createHash('sha256').update(String(v)).digest();
const keyOf = (secret) => sha(`alf-device:${secret}`);
export function sealToken(token, secret) {
    const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', keyOf(secret), iv);
    const ct = Buffer.concat([c.update(String(token), 'utf8'), c.final()]);
    return Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64');
}
export function openToken(sealed, secret) {
    const b = Buffer.from(String(sealed), 'base64'), d = crypto.createDecipheriv('aes-256-gcm', keyOf(secret), b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
}
export function hashPin(pin, salt = crypto.randomBytes(16).toString('hex')) {
    return `${salt}:${crypto.scryptSync(String(pin), salt, 32).toString('hex')}`;
}
export function pinMatches(pin, stored) {
    const [salt, hash] = String(stored || '').split(':');
    if (!salt || !hash) return false;
    const a = Buffer.from(hashPin(pin, salt).split(':')[1], 'hex'), b = Buffer.from(hash, 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const MAX_TRIES = 5;
const LOCK_MIN = 15;
const BAD = 'Wrong username or password.';

export default async function handler(req, res) {
    if (req.method !== 'POST') {
        return res.status(405).json({ error: 'Method not allowed' });
    }

    const body = req.body || {};
    if (['pin_setup', 'pin', 'pin_renew', 'pin_change', 'pin_forget'].includes(body.action)) return pinAction(req, res, body);
    const { username, password } = body;
    if (!username || !password) {
        return res.status(400).json({ error: 'Username and password are required.' });
    }

    const SUPABASE_URL = process.env.SUPABASE_URL;
    const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY;
    const rest = `${SUPABASE_URL}/rest/v1`;
    const name = String(username).trim();

    try {
        // 1. Who is this? (by username, or by the account email)
        const col = name.includes('@') ? 'recovery_email' : 'username';
        const find = (cols) => fetch(`${rest}/employees?${col}=eq.${encodeURIComponent(name)}&select=${cols}&limit=1`, { headers: serviceHeaders() });
        let lookup = await find('id,recovery_email,active,login_failed,login_locked_until');
        if (!lookup.ok) lookup = await find('id,recovery_email,active');      // lock columns not added yet (migration 024): sign-in still works
        if (!lookup.ok) return res.status(500).json({ error: 'Internal server error connecting to database.' });
        const emp = (await lookup.json())[0] || null;
        if (!emp && col === 'username') return res.status(401).json({ error: BAD });
        if (emp && emp.active === false) return res.status(403).json({ error: 'This account is switched off. Ask an admin.' });
        if (emp?.login_locked_until && new Date(emp.login_locked_until) > new Date()) {
            const min = Math.max(1, Math.ceil((new Date(emp.login_locked_until) - Date.now()) / 60000));
            return res.status(429).json({ error: `Too many wrong passwords. Try again in ${min} minute${min === 1 ? '' : 's'}, or ask an admin to reset your password.` });
        }
        const patchEmp = (body) => emp ? fetch(`${rest}/employees?id=eq.${encodeURIComponent(emp.id)}`, { method: 'PATCH', headers: serviceHeaders(), body: JSON.stringify(body) }).catch(() => {}) : null;

        // 2. Ask Supabase for the session token
        const response = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'apikey': SUPABASE_ANON_KEY },
            body: JSON.stringify({ email: emp?.recovery_email || name, password })
        });
        const data = await response.json();

        if (!response.ok) {
            if (data.error_description && data.error_description.includes('Email not confirmed')) {
                return res.status(403).json({ error: 'Please verify your email address before logging in.' });
            }
            if (response.status === 429) return res.status(429).json({ error: 'Too many attempts. Wait a minute and try again.' });
            // count the wrong password; lock after MAX_TRIES
            if (emp) {
                const tries = (+emp.login_failed || 0) + 1;
                const lock = tries >= MAX_TRIES;
                await patchEmp({ login_failed: lock ? 0 : tries, login_locked_until: lock ? new Date(Date.now() + LOCK_MIN * 60000).toISOString() : null });
                if (lock) return res.status(429).json({ error: `Too many wrong passwords. Locked for ${LOCK_MIN} minutes.` });
                const left = MAX_TRIES - tries;
                if (left <= 2) return res.status(401).json({ error: `${BAD} ${left} tr${left === 1 ? 'y' : 'ies'} left before a ${LOCK_MIN}-minute lock.` });
            }
            return res.status(401).json({ error: BAD });
        }

        // 3. Role from the employees table / app_metadata (never user_metadata, which users can edit)
        const empRes = await fetch(`${rest}/employees?id=eq.${encodeURIComponent(data.user.id)}&select=*`, { headers: serviceHeaders() });
        const empRows = empRes.ok ? await empRes.json() : [];
        if (empRows[0]?.active === false) return res.status(403).json({ error: 'This account is switched off. Ask an admin.' });
        if (empRows[0] && (empRows[0].login_failed || empRows[0].login_locked_until)) {
            await fetch(`${rest}/employees?id=eq.${encodeURIComponent(data.user.id)}`, { method: 'PATCH', headers: serviceHeaders(), body: JSON.stringify({ login_failed: 0, login_locked_until: null }) }).catch(() => {});
        }
        const role = normalizeRole(empRows[0]?.role) || normalizeRole(data.user.app_metadata?.role) || 'staff';

        return res.status(200).json({
            success: true,
            access_token: data.access_token,
            // the installed app keeps this only to set up its PIN (never stored on the phone as it is)
            ...(body.device === true && data.refresh_token ? { refresh_token: data.refresh_token } : {}),
            user: data.user,
            role,
            name: empRows[0]?.full_name || '',
            is_warehouse: Boolean(empRows[0]?.is_warehouse && empRows[0]?.warehouse_code),
            is_cashier: Boolean(empRows[0]?.is_cashier)
        });

    } catch (error) {
        return res.status(500).json({ error: 'Internal server error connecting to database.' });
    }
}

// ---------- the installed phone app's PIN ----------
async function pinAction(req, res, body) {
    const SUPABASE_URL = process.env.SUPABASE_URL, rest = `${SUPABASE_URL}/rest/v1`;
    const db = (path, opts = {}) => fetch(`${rest}/${path}`, { ...opts, headers: { ...serviceHeaders(), ...(opts.headers || {}) } });
    const forget = (id) => db(`app_devices?id=eq.${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => {});
    try {
        if (body.action === 'pin_setup') {
            const session = await requireSession(req, res);
            if (!session) return;
            const pin = String(body.pin ?? '');
            const bad = pinProblem(pin);
            if (bad) return res.status(400).json({ error: bad });
            if (!body.refresh_token) return res.status(400).json({ error: 'Sign in with your password again to set a PIN.' });
            const secret = crypto.randomBytes(32).toString('base64url');
            const r = await db('app_devices', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify({
                employee_id: session.user.id, secret_hash: sha(secret).toString('hex'), pin_hash: hashPin(pin),
                enc_refresh: sealToken(body.refresh_token, secret), label: String(req.headers?.['user-agent'] || '').slice(0, 160) || null
            }) });
            const row = r.ok ? (await r.json())[0] : null;
            if (!row) return res.status(500).json({ error: 'Could not save the PIN. Try again.' });
            return res.status(200).json({ success: true, device_id: row.id, device_secret: secret });
        }

        const id = String(body.device_id || ''), secret = String(body.device_secret || '');
        if (!/^[0-9a-f-]{36}$/i.test(id) || !secret) return res.status(400).json({ error: 'This phone is not set up for a PIN.' });
        const dev = (await (await db(`app_devices?id=eq.${id}&select=*`)).json().catch(() => []))[0];
        const secretOk = dev && crypto.timingSafeEqual(sha(secret), Buffer.from(dev.secret_hash, 'hex'));
        if (body.action === 'pin_forget') {
            if (secretOk) await forget(id);
            return res.status(200).json({ success: true });
        }
        const gone = (msg = 'Sign in with your password.') => res.status(410).json({ error: msg, forget: true });
        if (!secretOk) return gone();

        // signed in again with the password on this phone: keep its PIN, with the new sign-in behind it
        if (body.action === 'pin_renew' || body.action === 'pin_change') {
            const session = await requireSession(req, res);
            if (!session) return;
            if (dev.employee_id !== session.user.id) return gone('This phone\'s PIN belongs to someone else.');
            if (body.action === 'pin_renew') {
                if (!body.refresh_token) return res.status(400).json({ error: 'Sign in with your password again.' });
                await db(`app_devices?id=eq.${id}`, { method: 'PATCH', body: JSON.stringify({ pin_failed: 0, enc_refresh: sealToken(body.refresh_token, secret), last_used_at: new Date().toISOString() }) });
                return res.status(200).json({ success: true, kept: true });
            }
            // change the PIN: the current PIN, or the account password when the PIN is forgotten
            const next = String(body.new_pin ?? '');
            const bad = pinProblem(next);
            if (bad) return res.status(400).json({ error: bad });
            if (body.password != null) {
                const emp = (await (await db(`employees?id=eq.${session.user.id}&select=recovery_email`)).json().catch(() => []))[0];
                const t = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
                    method: 'POST', headers: { 'Content-Type': 'application/json', apikey: process.env.SUPABASE_ANON_KEY },
                    body: JSON.stringify({ email: emp?.recovery_email || session.user.email, password: String(body.password) })
                });
                if (!t.ok) return res.status(t.status === 429 ? 429 : 401).json({ error: t.status === 429 ? 'Too many attempts. Wait a minute and try again.' : 'Wrong password.' });
            } else if (!pinMatches(String(body.pin ?? ''), dev.pin_hash)) {
                const tries = (+dev.pin_failed || 0) + 1;
                if (tries >= PIN_TRIES) { await forget(id); return gone(`Wrong PIN ${PIN_TRIES} times. Sign in with your password next time.`); }
                await db(`app_devices?id=eq.${id}`, { method: 'PATCH', body: JSON.stringify({ pin_failed: tries }) });
                const left = PIN_TRIES - tries;
                return res.status(401).json({ error: `Wrong PIN. ${left} tr${left === 1 ? 'y' : 'ies'} left.` });
            }
            await db(`app_devices?id=eq.${id}`, { method: 'PATCH', body: JSON.stringify({ pin_hash: hashPin(next), pin_failed: 0 }) });
            return res.status(200).json({ success: true });
        }

        const emp = (await (await db(`employees?id=eq.${dev.employee_id}&select=*`)).json().catch(() => []))[0];
        if (!emp || emp.active === false) { await forget(id); return gone('This account is switched off. Ask an admin.'); }
        if (!pinMatches(String(body.pin ?? ''), dev.pin_hash)) {
            const tries = (+dev.pin_failed || 0) + 1;
            if (tries >= PIN_TRIES) { await forget(id); return gone(`Wrong PIN ${PIN_TRIES} times. Sign in with your password.`); }
            await db(`app_devices?id=eq.${id}`, { method: 'PATCH', body: JSON.stringify({ pin_failed: tries }) });
            const left = PIN_TRIES - tries;
            return res.status(401).json({ error: `Wrong PIN. ${left} tr${left === 1 ? 'y' : 'ies'} left.` });
        }

        // a new sign-in from the stored renewal token (the new renewal token replaces it)
        let refresh;
        try { refresh = openToken(dev.enc_refresh, secret); } catch { await forget(id); return gone(); }
        const t = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`, {
            method: 'POST', headers: { 'Content-Type': 'application/json', apikey: process.env.SUPABASE_ANON_KEY }, body: JSON.stringify({ refresh_token: refresh })
        });
        const data = await t.json().catch(() => ({}));
        if (!t.ok || !data.access_token) { await forget(id); return gone('Your sign-in on this phone has ended. Sign in with your password.'); }
        await db(`app_devices?id=eq.${id}`, { method: 'PATCH', body: JSON.stringify({ pin_failed: 0, last_used_at: new Date().toISOString(), ...(data.refresh_token ? { enc_refresh: sealToken(data.refresh_token, secret) } : {}) }) });
        return res.status(200).json({
            success: true, access_token: data.access_token, user: data.user,
            role: normalizeRole(emp.role) || normalizeRole(data.user?.app_metadata?.role) || 'staff',
            name: emp.full_name || '', is_warehouse: Boolean(emp.is_warehouse && emp.warehouse_code), is_cashier: Boolean(emp.is_cashier)
        });
    } catch (e) {
        return res.status(500).json({ error: 'Could not check the PIN. Try again.' });
    }
}
