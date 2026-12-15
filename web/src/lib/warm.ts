// Faster opening: the last data of a page is kept on this device, so the page shows it at once when the app opens
// and then refreshes it. Kept per signed-in person, for 7 days; removed when they sign out (session.signOut).
// The Home numbers are also asked for as soon as the app starts (startEarly, main.tsx), while the page's code loads.
const PREFIX = 'alf_warm:';
const WEEK = 7 * 864e5;

function who(): string {
    try {
        const part = (localStorage.getItem('cargo_auth_token') || '').split('.')[1] || '';
        return JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/'))).sub || '';
    } catch { return ''; }
}

export function recall<T>(key: string): T | null {
    try {
        const v = JSON.parse(localStorage.getItem(PREFIX + key) || 'null');
        const me = who();
        return v && me && v.who === me && Date.now() - v.at < WEEK ? v.data as T : null;
    } catch { return null; }
}
export function remember(key: string, data: unknown) {
    const me = who();
    if (!me) return;
    try { localStorage.setItem(PREFIX + key, JSON.stringify({ who: me, at: Date.now(), data })); } catch { /* full or private mode */ }
}
export function forgetAll() {
    try { for (const k of Object.keys(localStorage)) if (k.startsWith(PREFIX)) localStorage.removeItem(k); } catch { /* ignore */ }
}

// ---------- the Home numbers, asked for at app start ----------
let early: { url: string; res: Promise<Response> } | null = null;
export const dashUrl = (branch: string) => `/api/dashboard${branch ? `?branch=${encodeURIComponent(branch)}` : ''}`;

export function startEarly() {
    try {
        const token = localStorage.getItem('cargo_auth_token');
        if (!token || !/^\/app\/super-dashboard\/?$/.test(location.pathname)) return;
        const url = dashUrl(localStorage.getItem('alfarha_dash_branch') || '');
        early = { url, res: fetch(url, { headers: { Authorization: `Bearer ${token}` } }) };
        early.res.catch(() => { early = null; });
    } catch { /* ignore */ }
}
/** the early answer for this address, once; null = ask now */
export function takeEarly(url: string): Promise<Response> | null {
    if (!early || early.url !== url) return null;
    const r = early.res; early = null;
    return r;
}
