// /app/till (link: /pos) — the POS on a counter tablet, without an ERP account. First it shows a 6-digit code; the branch
// manager enters it in the ERP (POS → Tablets) and this tablet becomes that branch's till until they remove it.
// Data: /api/pos. The tablet's own key is a cookie this page cannot read. The POS does not open while the ERP is signed in
// on the same tablet: whoever stands at the counter could open the ERP.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../components/Icon';
import { DialogHost } from '../lib/dialogs';
import { Toaster } from '../lib/toast';
import { dropDevice } from '../lib/appLock';
import { session } from '../lib/session';
import { forgetAll } from '../lib/warm';
import { TillView, type TillClient, type TillData } from './Pos';

type Reply = { status: 'waiting' | 'expired' | 'removed' | 'active' } & Partial<TillData> & { tablet?: string; staff?: { id: number; name: string }[] };

async function pos<T>(path: string, body?: object): Promise<T> {
    const r = await fetch(`/api/pos${path}`, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) })
        .catch(() => { throw new Error('No connection. Check the internet and try again.'); });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(d.error || `Request failed (${r.status})`), { removed: !!d.removed });
    return d;
}

export function Till() {
    const [code, setCode] = useState('');
    const [d, setD] = useState<Reply | null>(null);
    const [err, setErr] = useState('');
    const [who, setWho] = useState<{ id: number; name: string } | null>(null);
    const starting = useRef(false);
    const [erp, setErp] = useState(() => !!session.token());
    useEffect(() => { const t = setInterval(() => setErp(!!session.token()), 3000); return () => clearInterval(t); }, []);
    const leaveErp = () => {
        forgetAll(); dropDevice();
        for (const k of ['cargo_auth_token', 'cargo_user_role', 'cargo_user_name', 'cargo_is_warehouse', 'cargo_is_cashier']) localStorage.removeItem(k);
        try { sessionStorage.clear(); } catch { /* private mode */ }
        setErp(false);
    };

    const start = useCallback(async () => {
        if (starting.current) return;
        starting.current = true;
        try { const r = await pos<{ code: string }>('', { action: 'start' }); setCode(r.code); setD(null); setWho(null); setErr(''); }
        catch (e) { setCode(''); setErr((e as Error).message); }
        starting.current = false;
    }, []);
    const check = useCallback(async () => {
        try {
            const r = await pos<Reply>('?view=tablet');
            setErr('');
            if (r.status === 'active') setD(r); else if (r.status !== 'waiting') await start();
            return r;
        } catch (e) { setErr((e as Error).message); return null; }
    }, [start]);

    useEffect(() => {
        document.title = 'POS - Al-Farha Cargo';
        // a tablet reopened while waiting has no code to show any more: ask for a new one
        if (erp) return;
        check().then(r => { if (r?.status === 'waiting') start(); });
    }, [check, start, erp]);
    // waiting for the manager: look every 3 seconds; active: every minute (removed tablets go back to the code)
    const active = d?.status === 'active';
    useEffect(() => { if ((!code && !active) || erp) return; const t = setInterval(() => { if (!document.hidden) check(); }, active ? 60000 : 3000); return () => clearInterval(t); }, [code, active, check, erp]);

    const live = active ? d as TillData : undefined;
    const staffId = who?.id;
    const client: TillClient = useMemo(() => ({
        load: async () => { const r = await pos<Reply>('?view=tablet'); if (r.status !== 'active') { await start(); throw new Error('This tablet is not active any more.'); } setD(r); return r as TillData; },
        sell: async ({ action, ...sale }) => { try { return await pos<any>('', { action: 'sale', kind: action, staff_id: staffId, ...sale }); } catch (e) { if ((e as any).removed) await start(); throw e; } }
    }), [staffId, start]);

    let body;
    if (erp) body = <Center>
        <h1 className="text-2xl font-extrabold">The ERP is signed in on this device</h1>
        <p className="text-base text-gray-600 leading-relaxed mt-3">Anyone at the counter could open it. Sign out of the ERP here to use this device as the POS.</p>
        <button type="button" className="btn btn-dark w-full mt-6 !min-h-[52px]" onClick={leaveErp} data-leave-erp>Sign out of the ERP and open the POS</button>
    </Center>;
    else if (active && d.staff?.length && !d.staff.some(s => s.id === who?.id)) body = <Center>
        <p className="text-sm font-extrabold text-gray-500">{d.name}</p>
        <h1 className="text-2xl font-extrabold mt-1 mb-6">Who is serving?</h1>
        <div className="grid grid-cols-2 gap-3 w-full" data-who-list>{d.staff.map(s => <button key={s.id} type="button" className="min-h-[72px] rounded-[1.25rem] bg-[#F8F8FA] border border-gray-100 px-4 text-base font-extrabold active:scale-[.98] transition-transform" onClick={() => setWho(s)}>{s.name}</button>)}</div>
    </Center>;
    else if (active) return <Shell><TillView client={client} by={who?.name || d.tablet || ''} live={live}
        top={who && <button type="button" className="btn btn-light btn-sm !min-h-[44px]" onClick={() => setWho(null)} data-serving><Icon name="user" />{who.name}<span className="font-medium text-gray-500">· change</span></button>}
        frame={(page, popups) => <><main className="flex-1 min-w-0 min-h-[calc(100dvh-1.5rem)] lg:min-h-[calc(100dvh-2.5rem)] bg-white rounded-[2rem] p-4 lg:p-6 flex flex-col border border-white">{page}</main>{popups}</>} /></Shell>;
    else body = <Center>
        <img src="/assets/LOGO%20BG%20W.svg" alt="Al-Farha Cargo" className="h-12 mb-8" />
        {err ? <><p className="text-sm font-bold text-[#B4432F]" role="alert">{err}</p><button type="button" className="btn btn-dark mt-5 !min-h-[48px]" onClick={() => (code ? check() : start())}>Try again</button></>
            : code ? <>
                <p className="text-sm font-bold text-gray-500">Code for this tablet</p>
                <p className="text-6xl sm:text-7xl font-extrabold font-mono tabular-nums tracking-wider my-4" data-code={code}>{code.slice(0, 3)} {code.slice(3)}</p>
                <p className="text-base font-bold leading-relaxed">Ask your branch manager to open the ERP, go to POS → Tablets, and enter this code.</p>
                <p className="text-sm text-gray-500 mt-3">This screen opens the POS by itself. A new code appears every 10 minutes.</p>
            </> : <p className="text-sm text-gray-500">Opening the POS…</p>}
    </Center>;
    return <Shell>{body}</Shell>;
}

const Shell = ({ children }: { children: React.ReactNode }) => <>{children}<DialogHost /><Toaster /></>;
const Center = ({ children }: { children: React.ReactNode }) => <main className="flex-1 min-h-[calc(100dvh-1.5rem)] lg:min-h-[calc(100dvh-2.5rem)] bg-white rounded-[2rem] flex items-center justify-center p-6"><div className="max-w-md w-full flex flex-col items-center text-center">{children}</div></main>;
