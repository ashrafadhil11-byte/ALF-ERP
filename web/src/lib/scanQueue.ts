// Status updates made with no signal wait on this phone (localStorage) and go out by themselves when it is back online.
// Each keeps the time it was scanned (event_at), so the shipment's timeline shows when it really happened.
// An update the server refuses (a wrong AWB, another branch's shipment) stays in the list with the reason, for staff to fix or remove.
import { useSyncExternalStore } from 'react';
import { api, ApiError } from './api';
import { jwtPayload } from './session';

export type Queued = { id: string; at: string; user?: string; status: string; awbs: string[]; body: Record<string, unknown>; error?: string };

const KEY = 'alf_scan_queue';
const EVT = 'alf:scan-queue';
let cache: Queued[] | null = null;

function read(): Queued[] {
    if (cache) return cache;
    try { cache = JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { cache = []; }
    if (!Array.isArray(cache)) cache = [];
    return cache!;
}
function write(list: Queued[]) {
    cache = list;
    try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { /* storage full: the list still lives until reload */ }
    window.dispatchEvent(new Event(EVT));
}
const me = () => String(jwtPayload()?.sub || '');

/** this user's waiting updates, oldest first */
export const queued = () => read().filter(q => !q.user || q.user === me());

/** no connection, or the request never reached the server */
export const isOffline = (e?: unknown) => !navigator.onLine || (e instanceof TypeError && !(e instanceof ApiError));

export function enqueue(status: string, awbs: string[], body: Record<string, unknown>) {
    const at = new Date().toISOString();
    write([...read(), { id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, at, user: me(), status, awbs, body: { ...body, event_at: body.event_at || at } }]);
}
export const removeQueued = (id: string) => write(read().filter(q => q.id !== id));

let running: Promise<{ sent: number; refused: number }> | null = null;
/** sends the waiting updates in order; stops at the first one that cannot reach the server */
export function flushQueue(retryRefused = false): Promise<{ sent: number; refused: number }> {
    if (running) return running;
    running = (async () => {
        let sent = 0, refused = 0;
        for (const q of queued()) {
            if (q.error && !retryRefused) continue;
            if (!navigator.onLine) break;
            try {
                await api('/api/status', { method: 'POST', body: q.body });
                write(read().filter(x => x.id !== q.id));
                sent++;
            } catch (e) {
                if (!(e instanceof ApiError)) break;   // lost the signal again: try later
                write(read().map(x => x.id === q.id ? { ...x, error: e.message } : x));
                refused++;
            }
        }
        return { sent, refused };
    })().finally(() => { running = null; });
    return running;
}

const subscribe = (cb: () => void) => {
    const onStorage = (e: StorageEvent) => { if (e.key === KEY) { cache = null; cb(); } };
    window.addEventListener(EVT, cb); window.addEventListener('storage', onStorage);
    return () => { window.removeEventListener(EVT, cb); window.removeEventListener('storage', onStorage); };
};
let snap: { src: Queued[] | null; out: Queued[] } = { src: null, out: [] };
const snapshot = () => { const src = read(); if (snap.src !== src) snap = { src, out: queued() }; return snap.out; };
export const useScanQueue = () => useSyncExternalStore(subscribe, snapshot);

const subOnline = (cb: () => void) => { window.addEventListener('online', cb); window.addEventListener('offline', cb); return () => { window.removeEventListener('online', cb); window.removeEventListener('offline', cb); }; };
export const useOnline = () => useSyncExternalStore(subOnline, () => navigator.onLine);
