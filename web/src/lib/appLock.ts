// The installed phone app (home-screen app, not the browser): after the first password sign-in, staff set a 6-digit PIN
// once; from then on the PIN signs them in on this phone, also after signing out (api/_routes/login.js, migration 057).
// A later password sign-in keeps the same PIN. Change it in the profile.
// The phone keeps only its device id and random secret; the server keeps the PIN and the sign-in renewal, locked.
import { isStandalone } from './install';

const KEY = 'alf_app_device';
export const PIN_LENGTH = 6;

export type Device = { id: string; secret: string; name: string };
export type SignIn = { access_token?: string; refresh_token?: string; role?: string; name?: string; is_warehouse?: boolean; is_cashier?: boolean; user?: unknown; error?: string; forget?: boolean };

/** true only in the app installed on a phone or tablet (touch screen); an app installed on a computer is not */
export const inApp = () => {
    try { return isStandalone() && window.matchMedia('(pointer: coarse)').matches && !window.matchMedia('(any-pointer: fine)').matches; }
    catch { return false; }
};

export function device(): Device | null {
    try { const d = JSON.parse(localStorage.getItem(KEY) || 'null'); return d?.id && d?.secret ? d : null; } catch { return null; }
}
export function saveDevice(d: Device) { try { localStorage.setItem(KEY, JSON.stringify(d)); } catch { /* private mode */ } }
export function dropDevice() { try { localStorage.removeItem(KEY); } catch { /* ignore */ } }

/** Keep the sign-in, same keys as the password sign-in. */
export function keepSignIn(r: SignIn) {
    localStorage.setItem('cargo_auth_token', r.access_token || '');
    localStorage.setItem('cargo_user_role', r.role || 'staff');
    localStorage.setItem('cargo_is_warehouse', r.is_warehouse ? '1' : '');
    localStorage.setItem('cargo_is_cashier', r.is_cashier ? '1' : '');
    if (r.name) localStorage.setItem('cargo_user_name', r.name);
}

async function post(body: unknown, token?: string): Promise<{ ok: boolean; status: number; data: SignIn & Record<string, any> }> {
    const res = await fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify(body)
    });
    return { ok: res.ok, status: res.status, data: await res.json().catch(() => ({})) };
}

/** Save a PIN for this phone right after the password sign-in. */
export async function setupPin(pin: string, refreshToken: string, name: string) {
    const r = await post({ action: 'pin_setup', pin, refresh_token: refreshToken }, localStorage.getItem('cargo_auth_token') || '');
    if (!r.ok) throw new Error(r.data.error || 'Could not save the PIN.');
    saveDevice({ id: r.data.device_id, secret: r.data.device_secret, name });
}

/** Sign in with the PIN. A "forget" answer (wrong 5 times, account off, sign-in ended) drops the phone's PIN. */
export async function pinSignIn(pin: string): Promise<SignIn> {
    const d = device();
    if (!d) throw Object.assign(new Error('This phone has no PIN yet.'), { forget: true });
    const r = await post({ action: 'pin', device_id: d.id, device_secret: d.secret, pin });
    if (!r.ok) {
        if (r.data.forget) dropDevice();
        throw Object.assign(new Error(r.data.error || 'Could not sign in.'), { forget: !!r.data.forget });
    }
    keepSignIn(r.data);
    if (r.data.name && r.data.name !== d.name) saveDevice({ ...d, name: r.data.name });
    return r.data;
}

/** Signed in with the password on a phone that already has a PIN: keep that PIN. false = set a new one
 *  (the PIN was someone else's, or was forgotten after 5 wrong tries). */
export async function renewPin(refreshToken: string, name: string): Promise<boolean> {
    const d = device();
    if (!d) return false;
    const r = await post({ action: 'pin_renew', device_id: d.id, device_secret: d.secret, refresh_token: refreshToken }, localStorage.getItem('cargo_auth_token') || '').catch(() => null);
    if (r?.ok) { saveDevice({ ...d, name: name || d.name }); return true; }
    if (!r || r.data.forget) dropDevice();
    return false;
}

/** A new PIN, checked with the current PIN or (forgotten PIN) the account password. */
export async function changePin(check: { pin: string } | { password: string }, newPin: string) {
    const d = device();
    if (!d) throw new Error('This phone has no PIN.');
    const r = await post({ action: 'pin_change', device_id: d.id, device_secret: d.secret, new_pin: newPin, ...check }, localStorage.getItem('cargo_auth_token') || '');
    if (!r.ok) {
        if (r.data.forget) dropDevice();
        throw Object.assign(new Error(r.data.error || 'Could not change the PIN.'), { forget: !!r.data.forget, status: r.status });
    }
}
