// Phone / desktop alerts (Web Push): this device subscribes with the server's key and the server sends what is new in
// the bell, also when the ERP is closed (api/_lib/push.js). The service worker (/sw.js) shows them.
// iPhone / iPad: only in the installed app (Add to Home Screen, iOS 16.4 or later), not in a Safari tab.
import { api } from './api';

export type PushState = 'unsupported' | 'needs-install' | 'denied' | 'on' | 'off';

const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent);
const standalone = () => window.matchMedia?.('(display-mode: standalone)').matches || (navigator as unknown as { standalone?: boolean }).standalone === true;
const supported = () => typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

async function registration() {
    const reg = await navigator.serviceWorker.getRegistration();
    return reg || navigator.serviceWorker.register('/sw.js');
}
const toKey = (b64u: string) => {
    const s = atob(b64u.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (b64u.length % 4)) % 4));
    return Uint8Array.from(s, c => c.charCodeAt(0));
};
const save = (sub: PushSubscription) => api('/api/push', { method: 'POST', body: { action: 'subscribe', subscription: sub.toJSON() } });

export async function pushState(): Promise<PushState> {
    if (!supported()) return isIOS() && !standalone() ? 'needs-install' : 'unsupported';
    if (Notification.permission === 'denied') return 'denied';
    try { return (await (await registration()).pushManager.getSubscription()) && Notification.permission === 'granted' ? 'on' : 'off'; } catch { return 'off'; }
}

/** asks the browser (needs a tap), subscribes, and saves this device on the server */
export async function enablePush(): Promise<PushState> {
    if (!supported()) return isIOS() && !standalone() ? 'needs-install' : 'unsupported';
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') return perm === 'denied' ? 'denied' : 'off';
    const { public_key } = await api<{ public_key: string | null }>('/api/push');
    if (!public_key) throw new Error('Phone alerts are not set up on the server yet.');
    const reg = await registration();
    await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toKey(public_key) });
    await save(sub);
    return 'on';
}

export async function disablePush(): Promise<PushState> {
    if (!supported()) return 'unsupported';
    const sub = await (await registration()).pushManager.getSubscription();
    if (sub) {
        await api('/api/push', { method: 'POST', body: { action: 'unsubscribe', endpoint: sub.endpoint } }).catch(() => {});
        await sub.unsubscribe().catch(() => false);
    }
    return 'off';
}

export const testPush = () => api<{ sent: number }>('/api/push', { method: 'POST', body: { action: 'test' } });

/** on app start: a device that already has alerts on tells the server again (keeps it current after a key change) */
export async function syncPush() {
    try {
        if (!supported() || Notification.permission !== 'granted') return;
        const sub = await (await registration()).pushManager.getSubscription();
        if (sub) await save(sub);
    } catch { /* offline or not signed in: next time */ }
}
