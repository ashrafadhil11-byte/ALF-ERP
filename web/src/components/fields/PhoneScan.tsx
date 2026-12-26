// "Use phone as scanner" — the computer side (the phone side is pages/PhoneScan.tsx, api/_routes/scanner.js).
// The computer waits; on the phone (same login) Scan → Connect to computer lists it; one tap pairs them.
// Each code the phone reads arrives here about a second later and goes into the box exactly like a USB scanner
// would type it, so the page runs its normal checks. What the page says back (its toast, or just its beep) is sent
// to the phone: green beep or red buzz with the reason. A USB / Bluetooth handheld keeps working as before.
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../../lib/api';
import { session } from '../../lib/session';
import { nextFeedback } from '../../lib/toast';
import { Icon, Svg } from '../Icon';

type State = 'idle' | 'waiting' | 'paired';
export const PHONE_ICON = '<rect x="6" y="2" width="12" height="20" rx="2.5"/><path d="M11 18h2"/>';

/** Close the link even when the tab is closing (fetch keepalive carries the sign-in). */
function closeLink(id: string) {
    try {
        fetch('/api/scanner', {
            method: 'POST', keepalive: true,
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.token()}` },
            body: JSON.stringify({ action: 'close', id })
        }).catch(() => {});
    } catch { /* ignore */ }
}

/** `place`: where the button sits; inside a scan box unless the page says otherwise */
export function PhoneScanButton({ label, onCode, place = 'hidden sm:flex absolute right-[3.25rem] top-1/2 -translate-y-1/2 w-10 h-10' }: { label: string; onCode: (code: string) => void; place?: string }) {
    const [state, setState] = useState<State>('idle');
    const [count, setCount] = useState(0);
    const [last, setLast] = useState<{ code: string; ok: boolean; msg: string } | null>(null);
    const link = useRef<string | null>(null);
    const handler = useRef(onCode);
    handler.current = onCode;

    const stop = () => {
        if (link.current) closeLink(link.current);
        link.current = null; setState('idle'); setCount(0); setLast(null);
    };

    const start = async () => {
        try {
            const page = document.title.replace(/^\(\d+\+?\) /, '').split(' - ')[0] || 'ERP';
            const r = await api<{ id: string }>('/api/scanner', { method: 'POST', body: { action: 'open', label: `${page} · ${label}` } });
            link.current = r.id; setState('waiting');
        } catch (e) { setLast({ code: '', ok: false, msg: (e as Error).message }); }
    };

    // while linked: pull new codes about once a second, one at a time through the page
    useEffect(() => {
        if (state === 'idle') return;
        const id = link.current;
        if (!id) return;
        let alive = true, after = 0, timer: ReturnType<typeof setTimeout>;
        const tick = async () => {
            if (!alive) return;
            try {
                const r = await api<{ open: boolean; phone: boolean; scans: { id: number; code: string }[] }>(`/api/scanner?view=pull&id=${encodeURIComponent(id)}&after=${after}`);
                if (!alive) return;
                if (!r.open) { stop(); return; }
                if (r.phone || r.scans.length) setState('paired'); else setState(s => (s === 'paired' ? 'waiting' : s));
                for (const s of r.scans) {
                    if (!alive) return;
                    after = Math.max(after, s.id);
                    const heard = nextFeedback(3000);
                    handler.current(s.code);
                    const fb = await heard;
                    const ans = fb || { ok: true, msg: 'Sent to the computer' };
                    setLast({ code: s.code, ...ans });
                    if (ans.ok) setCount(c => c + 1);
                    await api('/api/scanner', { method: 'POST', body: { action: 'answer', id, scan_id: s.id, ok: ans.ok, msg: ans.msg } }).catch(() => {});
                }
            } catch (e) {
                if ((e as { status?: number }).status === 404) { stop(); return; }
            }
            if (alive) timer = setTimeout(tick, 1000);
        };
        tick();
        const bye = () => closeLink(id);
        window.addEventListener('pagehide', bye);
        return () => { alive = false; clearTimeout(timer); window.removeEventListener('pagehide', bye); };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [state === 'idle']);

    // leaving the page ends the link
    useEffect(() => () => { if (link.current) closeLink(link.current); }, []);

    const on = state !== 'idle';
    return (
        <>
            <button type="button" onClick={on ? stop : start} aria-pressed={on}
                aria-label={on ? 'Stop using the phone as scanner' : 'Use phone as scanner'} title={on ? 'Phone scanner on: click to stop' : 'Use phone as scanner'}
                data-phone-scan={state}
                className={`${place} rounded-full items-center justify-center transition-colors ${state === 'paired' ? 'bg-emerald-500 text-white' : state === 'waiting' ? 'bg-amber-400 text-white animate-pulse' : 'bg-[#F1F1F4] text-gray-600 hover:bg-[#E86D58] hover:text-white'}`}>
                <Svg d={PHONE_ICON} cls="w-[18px] h-[18px]" />
            </button>
            {on && createPortal(
                <div role="status" aria-live="polite" data-phone-panel
                    className="fixed left-4 bottom-4 z-[60] w-[19rem] bg-[#111827] text-white rounded-[1.5rem] shadow-2xl p-4 flex flex-col gap-3">
                    <div className="flex items-center gap-3">
                        <span className={`w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0 ${state === 'paired' ? 'bg-emerald-500' : 'bg-amber-400 animate-pulse'}`}><Svg d={PHONE_ICON} cls="w-5 h-5" /></span>
                        <div className="min-w-0 flex-1">
                            <p className="text-sm font-extrabold">{state === 'paired' ? 'Phone connected' : 'Waiting for phone…'}</p>
                            <p className="text-[11px] text-white/60 truncate">{label}</p>
                        </div>
                        {state === 'paired' && <span className="pill-tag !bg-white/10 !text-white" data-phone-count>{count}</span>}
                    </div>
                    {state === 'waiting' && <p className="text-[11px] leading-relaxed text-white/70">On your phone, sign in with the same account and open <b className="text-white">Scan → Connect to computer</b> ({location.host}/app/phone-scan). Tap this computer in the list.</p>}
                    {last && <p className={`text-[11px] font-bold truncate ${last.ok ? 'text-emerald-300' : 'text-[#FFB4A6]'}`}>{last.code ? `${last.code} · ` : ''}{last.msg}</p>}
                    <button type="button" onClick={stop} className="btn !bg-white/10 !text-white hover:!bg-white/20 w-full"><Icon name="x" /> Stop phone scanner</button>
                </div>, document.body)}
        </>
    );
}
