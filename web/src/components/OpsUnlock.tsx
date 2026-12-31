// Loads page, for Operations staff: unlock with their PIN to build, plan and export loads for ALL branches.
// Unlocked, it is a small black pill in the tab row (like the iPhone's island): it shows itself for a moment, then shrinks; tap to open.
// The 30-minute token is kept for this tab (sessionStorage) and sent with every /api/consolidation call (lib/api.ts).
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './Icon';
import { api } from '../lib/api';
import { toast } from '../lib/toast';
import { OPS_KEY, opsToken } from '../lib/api';

type Status = { is_operations: boolean; unlocked: boolean; has_pin: boolean; locked_until: string | null };
const time = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

export function OpsUnlock({ onChange, slot }: { onChange: (unlocked: boolean) => void; slot: HTMLElement | null }) {
    const [st, setSt] = useState<Status | null>(null);
    const [pin, setPin] = useState('');
    const [pin2, setPin2] = useState('');
    const [busy, setBusy] = useState(false);
    const [wide, setWide] = useState(false);
    const load = async () => {
        try { const s = await api<Status>('/api/consolidation?view=ops_status'); setSt(s); onChange(s.unlocked); } catch { setSt(null); }
    };
    useEffect(() => { load(); }, []);   // eslint-disable-line react-hooks/exhaustive-deps
    const until = st?.unlocked ? opsToken()?.expires_at : undefined;
    useEffect(() => {   // the 30 minutes are over: back to the PIN and the own branch
        const ms = until ? new Date(until).getTime() - Date.now() : 0;
        if (ms <= 0 || ms > 864e5) return;
        const t = setTimeout(load, ms + 500);
        return () => clearTimeout(t);
    }, [until]);   // eslint-disable-line react-hooks/exhaustive-deps
    if (!st?.is_operations) return null;
    const tok = opsToken();
    const go = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!st.has_pin && pin !== pin2) return toast(false, 'The two PINs are not the same.');
        setBusy(true);
        try {
            const r = await api<{ token: string; expires_at: string }>('/api/consolidation', { method: 'POST', body: { action: st.has_pin ? 'ops_unlock' : 'ops_set_pin', pin } });
            try { sessionStorage.setItem(OPS_KEY, JSON.stringify(r)); } catch { /* private mode */ }
            setPin(''); setPin2(''); toast(true, `Unlocked until ${time(r.expires_at)} — loads for all branches.`);
            await load();
            setWide(true); setTimeout(() => setWide(false), 3000);
        } catch (err) { toast(false, (err as Error).message); }
        setBusy(false);
    };
    const lock = async () => { try { sessionStorage.removeItem(OPS_KEY); } catch { /* ignore */ } await load(); };

    if (st.unlocked && tok) return (
        slot && createPortal(<Island until={time(tok.expires_at)} wide={wide} setWide={setWide} onLock={lock} />, slot)
    );
    return (
        <form id="opsBar" onSubmit={go} className="flex flex-wrap items-end gap-3 mb-4 p-4 rounded-2xl bg-[#FFF8E6] border border-amber-100">
            <div className="min-w-0 flex-1 basis-64">
                <p className="text-sm font-extrabold flex items-center gap-2"><Icon name="key" duo cls="w-5 h-5 text-amber-600" />Operations — loads for all branches</p>
                <p className="text-xs text-gray-500 mt-0.5">{st.locked_until ? `Too many wrong PINs — try again after ${time(st.locked_until)}.`
                    : st.has_pin ? 'Enter your PIN to build, plan and export loads with shipments from every branch (30 minutes).'
                        : 'Choose your personal PIN (4–6 digits) — the same PIN works for warehouse and Main Office.'}</p>
            </div>
            <input type="password" inputMode="numeric" autoComplete="off" maxLength={6} className="field !w-32" placeholder="PIN" aria-label="PIN" value={pin} onChange={e => setPin(e.target.value.replace(/\D/g, ''))} />
            {!st.has_pin && <input type="password" inputMode="numeric" autoComplete="off" maxLength={6} className="field !w-32" placeholder="PIN again" aria-label="PIN again" value={pin2} onChange={e => setPin2(e.target.value.replace(/\D/g, ''))} />}
            <button className="btn btn-dark" disabled={busy || pin.length < 4 || !!st.locked_until}><Icon name="key" />{st.has_pin ? 'Unlock' : 'Set PIN'}</button>
        </form>
    );
}

/** black pill: key and time; opened, it grows over the page (nothing moves) and shows what is open and Lock */
function Island({ until, wide, setWide, onLock }: { until: string; wide: boolean; setWide: (on: boolean) => void; onLock: () => void }) {
    const box = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (!wide) return;
        const out = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setWide(false); };
        const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setWide(false); };
        document.addEventListener('pointerdown', out); document.addEventListener('keydown', esc);
        return () => { document.removeEventListener('pointerdown', out); document.removeEventListener('keydown', esc); };
    }, [wide, setWide]);
    const grow = 'transition-all duration-300 ease-[cubic-bezier(.3,1.25,.5,1)] motion-reduce:transition-none';
    return (
        <div className="relative w-[92px] h-11">
            <div ref={box} id="opsBar" data-wide={wide} className={`absolute z-30 top-1/2 -translate-y-1/2 left-0 lg:left-1/2 lg:-translate-x-1/2 w-max flex items-center bg-[#111827] text-white rounded-full whitespace-nowrap ${grow} ${wide ? 'h-11 pr-1 shadow-[0_16px_34px_-14px_rgba(17,24,39,.6)]' : 'h-8'}`}>
                <button type="button" aria-expanded={wide} aria-label={`Operations unlocked, all branches, until ${until}`} title="Operations unlocked" onClick={() => setWide(!wide)} className="relative flex items-center gap-2 h-full px-3 rounded-full text-[12px] font-bold after:absolute after:inset-x-0 after:-inset-y-1.5">
                    <Icon name="key" cls="w-4 h-4 text-[#6EE7B7]" />
                    <span className={`grid ${grow} ${wide ? 'grid-cols-[1fr] opacity-100' : 'grid-cols-[0fr] opacity-0 -mr-2'}`}><span className="overflow-hidden">All branches open until</span></span>
                    <span className="tabular-nums">{until}</span>
                </button>
                <span className={`grid ${grow} ${wide ? 'grid-cols-[1fr] opacity-100' : 'grid-cols-[0fr] opacity-0'}`}><span className="overflow-hidden">
                    <button type="button" tabIndex={wide ? 0 : -1} aria-hidden={!wide} onClick={onLock} className="flex items-center gap-1.5 h-9 px-4 rounded-full bg-white text-[#111827] text-[12px] font-bold"><Icon name="lock" cls="w-3.5 h-3.5" />Lock</button></span></span>
            </div>
        </div>
    );
}
