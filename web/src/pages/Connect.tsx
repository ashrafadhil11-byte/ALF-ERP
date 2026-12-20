// /app/connect — the AI connector (ChatGPT, Gemini, Claude).
//  * Opened BY the AI app (with ?client_id&redirect_uri&code_challenge&state…): "Allow <app> to read your ERP data?"
//    Allow → back to the app with a one-time code (api/_routes/oauth.js). Deny → back with access_denied.
//  * Opened directly: how to connect, the connector address, and my connected apps (disconnect any time).
import { useEffect, useState } from 'react';
import { Icon } from '../components/Icon';
import { api } from '../lib/api';
import { toast } from '../lib/toast';
import { session } from '../lib/session';

type App = { id: number; client_name: string; created_at: string; last_used_at?: string | null };
const day = (v?: string | null) => v ? new Date(v).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'not yet';

function Card({ children }: { children: React.ReactNode }) {
    return <div className="min-h-screen w-full flex-1 bg-[#F3F4F6] flex items-center justify-center p-4">
        <div className="w-full max-w-lg bg-white rounded-[2rem] shadow-[0_30px_80px_-30px_rgba(17,24,39,.35)] overflow-hidden">
            <div className="bg-[#111827] px-7 py-6 text-white"><p className="text-[11px] font-extrabold tracking-[0.25em] text-[#F5A25D] uppercase">Al-Farha Cargo ERP</p>
                <p className="text-xl font-extrabold mt-2 flex items-center gap-2"><Icon name="sparkles" duo cls="w-6 h-6 text-[#E86D58]" />AI connector</p></div>
            <div className="p-7">{children}</div>
        </div>
    </div>;
}

export function Connect() {
    const p = new URLSearchParams(location.search);
    const clientId = p.get('client_id');
    return clientId ? <Consent p={p} /> : <MyApps />;
}

function Consent({ p }: { p: URLSearchParams }) {
    const [client, setClient] = useState<{ client_name: string; redirect_ok: boolean } | null>(null);
    const [err, setErr] = useState('');
    const [busy, setBusy] = useState(false);
    const redirect = p.get('redirect_uri') || '';
    useEffect(() => {
        api<{ client: any }>(`/api/oauth?step=client&client_id=${encodeURIComponent(p.get('client_id')!)}&redirect_uri=${encodeURIComponent(redirect)}`)
            .then(d => setClient(d.client)).catch(e => setErr((e as Error).message));
    }, []);   // eslint-disable-line react-hooks/exhaustive-deps
    const allow = async () => {
        setBusy(true);
        try {
            const r = await api<{ redirect: string }>('/api/oauth?step=approve', { method: 'POST', body: { client_id: p.get('client_id'), redirect_uri: redirect, code_challenge: p.get('code_challenge'), state: p.get('state') } });
            location.href = r.redirect;
        } catch (e) { toast(false, (e as Error).message); setBusy(false); }
    };
    const deny = () => { try { const u = new URL(redirect); u.searchParams.set('error', 'access_denied'); if (p.get('state')) u.searchParams.set('state', p.get('state')!); location.href = u.toString(); } catch { history.back(); } };
    if (err) return <Card><p className="text-sm text-[#D55C48] font-bold">{err}</p></Card>;
    if (!client) return <Card><p className="text-sm text-gray-400">Loading…</p></Card>;
    if (!client.redirect_ok) return <Card><p className="text-sm text-[#D55C48] font-bold">The return address does not match this app. Start again from the AI app.</p></Card>;
    return <Card>
        <h1 className="text-lg font-extrabold leading-snug"><span className="text-[#E86D58]">{client.client_name}</span> wants to read your ERP data</h1>
        <p className="text-sm text-gray-500 mt-2">Signed in as <b className="text-gray-900">{session.name() || 'you'}</b>. It will see only what you can see in the ERP{['super_admin', 'head_office'].includes(session.role()) ? ' (all branches)' : ' (your branch)'}.</p>
        <ul className="mt-5 space-y-2 text-sm">
            {[['eye', 'Read shipments, tracking, customers, money, loads and summaries'], ['lock', 'Changes only shipment status, delivery agents, new consolidations and packing lists, after you agree; nothing else'], ['clipboard', 'Every question it asks is in the Activity log'], ['x', 'Disconnect any time: Profile → AI connector']].map(([i, t]) =>
                <li key={t} className="flex items-start gap-3"><span className="w-8 h-8 rounded-xl bg-[#F8F8FA] flex items-center justify-center flex-shrink-0"><Icon name={i as any} cls="w-4 h-4 text-gray-600" /></span><span className="pt-1.5">{t}</span></li>)}
        </ul>
        <p className="text-[11px] text-gray-400 mt-5">What it reads is sent to that AI company and handled under their terms.</p>
        <div className="flex gap-2 mt-6">
            <button type="button" className="btn btn-light flex-1" onClick={deny}>Deny</button>
            <button type="button" id="allowBtn" className="btn btn-coral flex-1" disabled={busy} onClick={allow}><Icon name="check" />{busy ? 'Connecting…' : 'Allow'}</button>
        </div>
    </Card>;
}

function MyApps() {
    const [d, setD] = useState<{ apps: App[]; url: string } | null>(null);
    const load = () => api<{ apps: App[]; url: string }>('/api/oauth?step=apps').then(setD).catch(e => toast(false, (e as Error).message));
    useEffect(() => { load(); }, []);
    const revoke = async (a: App) => { await api('/api/oauth?step=revoke', { method: 'POST', body: { id: a.id } }).catch(e => toast(false, (e as Error).message)); load(); };
    const url = d?.url || `${location.origin}/api/mcp`;
    const copy = async () => { try { await navigator.clipboard.writeText(url); toast(true, 'Copied.'); } catch { toast(false, 'Select the address and copy it.'); } };
    return <Card>
        <p className="text-sm text-gray-600">Ask <b>ChatGPT</b>, <b>Gemini</b> or <b>Claude</b> about your ERP — shipments, customers, money, loads — in their own chat. It sees what you can see, and can update shipment status, delivery agents and packing lists, and create consolidations, when you agree.</p>
        <label className="ui-label mt-5 block" htmlFor="mcpUrl">Connector address</label>
        <div className="flex gap-2"><input id="mcpUrl" readOnly className="field font-mono text-xs" value={url} onFocus={e => e.target.select()} /><button type="button" className="btn btn-dark" onClick={copy}><Icon name="copy" />Copy</button></div>
        <div className="mt-5 space-y-3 text-xs text-gray-600">
            <p><b className="text-gray-900">Claude</b> — Settings → Connectors → Add custom connector → paste the address → Connect.</p>
            <p><b className="text-gray-900">ChatGPT</b> — Settings → Apps &amp; Connectors → Advanced → turn on Developer mode → Create → paste the address, authentication OAuth.</p>
            <p><b className="text-gray-900">Gemini</b> — Settings → Connected apps → Add a custom app → paste the address.</p>
            <p className="text-gray-400">Each one opens this ERP to sign in and asks you to Allow.</p>
        </div>
        <p className="sd-label mt-6 mb-2">Connected apps</p>
        {d && !d.apps.length && <p className="text-xs text-gray-400">None yet.</p>}
        <ul className="space-y-2">{(d?.apps || []).map(a => <li key={a.id} className="flex items-center justify-between gap-3 bg-[#F8F8FA] rounded-2xl px-4 py-3 text-xs">
            <span><b className="block text-sm">{a.client_name}</b>{`Connected ${day(a.created_at)} · last used ${day(a.last_used_at)}`}</span>
            <button type="button" className="btn btn-light btn-sm" onClick={() => revoke(a)}>Disconnect</button></li>)}</ul>
        <a href="/app/super-dashboard" className="btn btn-light w-full mt-6 no-underline">Back to the ERP</a>
    </Card>;
}
