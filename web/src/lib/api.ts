// Same behaviour as UI.api in admin/components/ui.js:
// bearer token, JSON in/out, identical GETs in flight share one request, 401 signs out.
import { session } from './session';
import { changed, quiet } from './live';

export class ApiError extends Error {
    constructor(message: string, public status: number, public data: any = {}) { super(message); }
}

type Opts = { method?: string; body?: unknown; headers?: Record<string, string> };

const inflight = new Map<string, Promise<any>>();

export function api<T = any>(path: string, opts: Opts = {}): Promise<T> {
    const method = (opts.method || 'GET').toUpperCase();
    if (method !== 'GET') {
        return request<T>(path, opts).then((out) => {
            // a save changed data: reads that started before it must not be shared any more, and screens reload
            if (!quiet(path, opts.body)) { inflight.clear(); changed(path); }
            // an agent name nobody answered for yet: components/AgentAsk.tsx asks how to track it
            const fresh = (out as any)?.new_agents;
            if (Array.isArray(fresh) && fresh.length) window.dispatchEvent(new CustomEvent('alf:new-agents', { detail: fresh }));
            return out;
        });
    }
    const key = path + '|' + JSON.stringify(opts.headers || {});
    const hit = inflight.get(key);
    if (hit) return hit;
    const p = request<T>(path, opts).finally(() => inflight.delete(key));
    inflight.set(key, p);
    return p;
}

/** Operations staff's 30-minute unlock (components/OpsUnlock.tsx), sent with every Loads call (for=load on the shared ones) */
export const OPS_KEY = 'alf_ops_token';
export function opsToken(): { token: string; expires_at: string } | null {
    try { const t = JSON.parse(sessionStorage.getItem(OPS_KEY) || 'null'); return t?.token && new Date(t.expires_at) > new Date() ? t : null; } catch { return null; }
}

async function request<T>(path: string, { method = 'GET', body, headers = {} }: Opts): Promise<T> {
    const ops = path.startsWith('/api/consolidation') || /[?&]for=load\b/.test(path) ? opsToken() : null;
    if (ops) headers = { 'x-ops-token': ops.token, ...headers };
    const res = await fetch(path, {
        method,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.token()}`, ...headers },
        body: body ? JSON.stringify(body) : undefined
    });
    if (res.status === 401) {
        localStorage.removeItem('cargo_auth_token');
        location.replace('/app/login');
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new ApiError(data.error || `Request failed (${res.status})`, res.status, data);
    return data as T;
}
