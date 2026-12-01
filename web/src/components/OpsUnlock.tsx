// Loads page, for Operations staff: unlock with their PIN to build, plan and export loads for ALL branches.
// The 30-minute token is kept for this tab (sessionStorage) and sent with every /api/consolidation call (lib/api.ts).
import { useEffect, useState } from 'react';
import { Icon } from './Icon';
import { api } from '../lib/api';
import { toast } from '../lib/toast';
import { OPS_KEY, opsToken } from '../lib/api';

type Status = { is_operations: boolean; unlocked: boolean; has_pin: boolean; locked_until: string | null };
const time = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

export function OpsUnlock({ onChange }: { onChange: (unlocked: boolean) => void }) {
    const [st, setSt] = useState<Status | null>(null);
    const [pin, setPin] = useState('');
    const [pin2, setPin2] = useState('');
    const [busy, setBusy] = useState(false);
    const load = async () => {
        try { const s = await api<Status>('/api/consolidation?view=ops_status'); setSt(s); onChange(s.unlocked); } catch { setSt(null); }
    };
    useEffect(() => { load(); }, []);   // eslint-disable-line react-hooks/exhaustive-deps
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
        } catch (err) { toast(false, (err as Error).message); }
        setBusy(false);
    };
    const lock = async () => { try { sessionStorage.removeItem(OPS_KEY); } catch { /* ignore */ } await load(); };

    if (st.unlocked && tok) return (
        <div id="opsBar" className="flex flex-wrap items-center justify-between gap-2 mb-4 px-4 py-2.5 rounded-2xl bg-emerald-50 border border-emerald-100 text-xs">
            <span className="flex items-center gap-2 font-bold text-emerald-800"><Icon name="key" duo cls="w-4 h-4" />{`Operations unlocked — all branches · until ${time(tok.expires_at)}`}</span>
            <button type="button" className="btn btn-light btn-sm" onClick={lock}><Icon name="lock" cls="w-3.5 h-3.5" />Lock</button>
        </div>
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
