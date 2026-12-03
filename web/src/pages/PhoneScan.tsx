// /app/phone-scan — the phone as a wireless barcode scanner for a computer (api/_routes/scanner.js).
// 1. Connect to computer: the computers waiting for a phone (same login), e.g. "Loads · AWB  ·  ALFSLL". Tap one.
// 2. Scanning: the camera stays on; each code goes to the computer, which runs its normal checks.
//    Green beep + short buzz = accepted; two low buzzes + the reason = not accepted. Running count, last 5 scans.
// Full screen, no side menu: made for one hand on the warehouse floor.
import { useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { scanSound } from '../lib/sounds';
import { Icon, Svg } from '../components/Icon';
import { PHONE_ICON } from '../components/fields/PhoneScan';

type Waiting = { id: string; label: string; branch_code?: string; created_at: string; joined: boolean };
type Scan = { id: number; code: string; ok: boolean | null; msg?: string | null };
type Pair = { id: string; label: string };

const buzz = (p: number | number[]) => { try { navigator.vibrate?.(p); } catch { /* ignore */ } };
const PAIR_KEY = 'alf_phone_pair';
const PC_ICON = '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>';

export function PhoneScan() {
    const [pair, setPair] = useState<Pair | null>(() => { try { return JSON.parse(sessionStorage.getItem(PAIR_KEY) || 'null'); } catch { return null; } });
    const [ended, setEnded] = useState<string | null>(null);
    useEffect(() => { document.title = 'Phone scanner - Al-Farha Cargo'; }, []);
    const choose = (p: Pair | null, why?: string) => {
        if (p) sessionStorage.setItem(PAIR_KEY, JSON.stringify(p)); else sessionStorage.removeItem(PAIR_KEY);
        setPair(p); setEnded(why || null);
    };
    return (
        <div className="min-h-[100dvh] bg-[#F4F4F6] text-[#111827] flex flex-col">
            {pair ? <Scanning pair={pair} onEnd={(why) => choose(null, why)} /> : <Connect ended={ended} onPick={(p) => choose(p)} />}
        </div>
    );
}

function Connect({ ended, onPick }: { ended: string | null; onPick: (p: Pair) => void }) {
    const [items, setItems] = useState<Waiting[] | null>(null);
    const [err, setErr] = useState<string | null>(null);
    const [busy, setBusy] = useState<string | null>(null);

    useEffect(() => {
        let alive = true, t: ReturnType<typeof setTimeout>;
        const load = async () => {
            try { const r = await api<{ items: Waiting[] }>('/api/scanner?view=waiting'); if (alive) { setItems(r.items); setErr(null); } }
            catch (e) { if (alive) setErr((e as Error).message); }
            if (alive) t = setTimeout(load, 3000);
        };
        load();
        return () => { alive = false; clearTimeout(t); };
    }, []);

    const join = async (w: Waiting) => {
        setBusy(w.id);
        try { await api('/api/scanner', { method: 'POST', body: { action: 'join', id: w.id } }); buzz(40); onPick({ id: w.id, label: w.label }); }
        catch (e) { setErr((e as Error).message); setBusy(null); }
    };

    return (
        <div className="flex-1 flex flex-col px-5 pt-[max(1.25rem,env(safe-area-inset-top))] pb-8 max-w-md w-full mx-auto">
            <div className="flex items-center justify-between">
                <Link to="/" className="w-10 h-10 rounded-full bg-white flex items-center justify-center shadow-sm" aria-label="Back"><Icon name="arrowLeft" /></Link>
                <span className="pill-tag pill-gray">Phone scanner</span>
            </div>
            <div className="mt-8 mb-6">
                <span className="w-14 h-14 rounded-[1.25rem] bg-[#111827] text-white flex items-center justify-center mb-4"><Svg d={PHONE_ICON} cls="w-7 h-7" /></span>
                <h1 className="text-2xl font-extrabold tracking-tight">Connect to computer</h1>
                <p className="text-sm text-gray-500 mt-1 leading-relaxed">On the computer, click the phone button in the scan box. It shows up here. Tap it to start scanning.</p>
            </div>
            {ended && <p className="mb-4 rounded-2xl bg-[#FFF5F3] text-[#D55C48] text-xs font-bold px-4 py-3">{ended}</p>}
            {err && <p className="mb-4 rounded-2xl bg-[#FFF5F3] text-[#D55C48] text-xs font-bold px-4 py-3">{err}</p>}
            <div className="flex flex-col gap-3" data-waiting>
                {items === null && <p className="text-xs text-gray-400 font-bold">Looking for computers…</p>}
                {items?.length === 0 && (
                    <div className="rounded-[1.5rem] bg-white p-5 text-center">
                        <span className="inline-block w-3 h-3 rounded-full bg-amber-400 animate-pulse mb-2"></span>
                        <p className="text-sm font-extrabold">No computer is waiting</p>
                        <p className="text-xs text-gray-400 mt-1">Use the same sign-in on both. This list refreshes by itself.</p>
                    </div>)}
                {items?.map(w => (
                    <button key={w.id} type="button" onClick={() => join(w)} disabled={!!busy}
                        className="text-left rounded-[1.5rem] bg-white p-4 flex items-center gap-3 shadow-sm active:scale-[0.98] transition-transform disabled:opacity-60">
                        <span className="w-11 h-11 rounded-2xl bg-[#F4F4F6] flex items-center justify-center flex-shrink-0"><Svg d={PC_ICON} cls="w-5 h-5" /></span>
                        <span className="flex-1 min-w-0">
                            <span className="block text-sm font-extrabold truncate">{w.label}</span>
                            <span className="block text-[11px] text-gray-400">{[w.branch_code, `waiting since ${new Date(w.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`, w.joined && 'another phone was linked'].filter(Boolean).join(' · ')}</span>
                        </span>
                        <span className="btn btn-dark !px-4 !py-2 text-xs">{busy === w.id ? '…' : 'Connect'}</span>
                    </button>))}
            </div>
        </div>
    );
}

function Scanning({ pair, onEnd }: { pair: Pair; onEnd: (why?: string) => void }) {
    const readerId = 'phone-reader-' + useId().replace(/:/g, '');
    const [cam, setCam] = useState<string | null>('Starting camera…');
    const [recent, setRecent] = useState<Scan[]>([]);
    const [count, setCount] = useState(0);
    const [typed, setTyped] = useState('');
    const [flash, setFlash] = useState<'ok' | 'bad' | null>(null);
    const heard = useRef<Set<number>>(new Set());
    const pending = useRef<Scan[]>([]);
    const scanner = useRef<any>(null);
    const ending = useRef(false);

    const end = (why?: string, tell = true) => {
        if (ending.current) return;
        ending.current = true;
        if (tell) api('/api/scanner', { method: 'POST', body: { action: 'leave', id: pair.id } }).catch(() => {});
        onEnd(why);
    };

    const send = async (raw: string) => {
        const code = raw.trim();
        if (!code) return;
        buzz(25);
        const temp: Scan = { id: -Date.now(), code, ok: null };
        pending.current = [temp, ...pending.current].slice(0, 5);
        setRecent(r => [temp, ...r].slice(0, 5));
        try {
            const r = await api<{ scan_id: number }>('/api/scanner', { method: 'POST', body: { action: 'scan', id: pair.id, code } });
            temp.id = r.scan_id;
        } catch (e) {
            temp.ok = false; temp.msg = (e as Error).message; scanSound(false); buzz([120, 80, 120]);
            setRecent(r => [...r]);
            if ((e as { status?: number }).status === 404 || (e as { status?: number }).status === 410) end('The computer stopped the phone scanner.', false);
        }
    };

    // camera: always on while connected
    useEffect(() => {
        let last = '', lastAt = 0, stopped = false;
        (async () => {
            try {
                const { Html5Qrcode } = await import('html5-qrcode');
                if (stopped) return;
                scanner.current = new Html5Qrcode(readerId, { verbose: false } as any);
                await scanner.current.start({ facingMode: 'environment' },
                    { fps: 12, qrbox: (w: number, h: number) => ({ width: Math.round(w * 0.86), height: Math.round(h * 0.42) }) },
                    (text: string) => {
                        const code = String(text).trim();
                        if (!code || (code === last && Date.now() - lastAt < 2500)) return;   // same code held in view
                        last = code; lastAt = Date.now();
                        send(code);
                    }, () => {});
                setCam(null);
            } catch (err) {
                const s = String(err);
                setCam(/permission|notallowed/i.test(s) ? 'Camera permission was denied. Allow the camera for this site, or type codes below.'
                    : /notfound|no camera|devices/i.test(s) ? 'No camera found. Type codes below.' : ((err as Error).message || s));
            }
        })();
        return () => { stopped = true; try { if (scanner.current?.isScanning) scanner.current.stop(); } catch { /* ignore */ } };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // answers from the computer, about once a second
    useEffect(() => {
        let alive = true, t: ReturnType<typeof setTimeout>, first = true;
        const poll = async () => {
            try {
                const r = await api<{ open: boolean; count: number; recent: Scan[] }>(`/api/scanner?view=results&id=${encodeURIComponent(pair.id)}`);
                if (!alive) return;
                if (!r.open) { end('The computer closed the page or stopped the phone scanner.', false); return; }
                setCount(r.count);
                // new answers: sound + buzz (not for what was already answered when this screen opened)
                const fresh = r.recent.filter(s => s.ok !== null && !heard.current.has(s.id));
                r.recent.filter(s => s.ok !== null).forEach(s => heard.current.add(s.id));
                if (!first && fresh.length) {
                    const ok = fresh.every(s => s.ok);
                    scanSound(ok); buzz(ok ? 60 : [120, 80, 120]);
                    setFlash(ok ? 'ok' : 'bad'); setTimeout(() => setFlash(null), 450);
                }
                first = false;
                const known = new Set(r.recent.map(s => s.id));
                const waiting = pending.current.filter(p => !known.has(p.id) && (p.id < 0 || p.ok === null || p.ok === false));
                pending.current = waiting;
                setRecent([...waiting, ...r.recent].slice(0, 5));
            } catch (e) {
                const st = (e as { status?: number }).status;
                if (st === 404) { end('This scanner link has ended.', false); return; }
            }
            if (alive) t = setTimeout(poll, 1000);
        };
        poll();
        return () => { alive = false; clearTimeout(t); };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [pair.id]);

    const latest = recent[0];
    return (
        <div className="flex-1 flex flex-col max-w-md w-full mx-auto">
            <div className="flex items-center gap-3 px-5 pt-[max(1rem,env(safe-area-inset-top))] pb-3">
                <span className="w-10 h-10 rounded-full bg-emerald-500 text-white flex items-center justify-center flex-shrink-0"><Svg d={PHONE_ICON} cls="w-5 h-5" /></span>
                <div className="flex-1 min-w-0">
                    <p className="text-[11px] font-bold text-emerald-600">Connected</p>
                    <p className="text-sm font-extrabold truncate">{pair.label}</p>
                </div>
                <button type="button" onClick={() => end()} className="btn btn-light !px-4 !py-2 text-xs">Disconnect</button>
            </div>

            <div className={`relative mx-4 rounded-[2rem] overflow-hidden bg-black aspect-[3/4] max-h-[52dvh] ring-4 transition-colors ${flash === 'ok' ? 'ring-emerald-400' : flash === 'bad' ? 'ring-[#E86D58]' : 'ring-transparent'}`}>
                <div id={readerId} className="w-full h-full"></div>
                {cam && <p className="absolute inset-0 flex items-center justify-center px-8 text-center text-xs font-bold text-white/80 leading-relaxed">{cam}</p>}
                <div className="absolute left-3 top-3 rounded-full bg-black/50 text-white px-3 py-1.5 text-xs font-extrabold" data-count>{count} scanned</div>
            </div>

            {latest && (
                <div data-latest className={`mx-4 mt-3 rounded-[1.5rem] px-4 py-3 flex items-center gap-3 ${latest.ok === null ? 'bg-white' : latest.ok ? 'bg-emerald-50 text-emerald-700' : 'bg-[#FFF5F3] text-[#D55C48]'}`}>
                    <span className={`w-9 h-9 rounded-full flex items-center justify-center flex-shrink-0 ${latest.ok === null ? 'bg-gray-100 text-gray-500' : latest.ok ? 'bg-emerald-500 text-white' : 'bg-[#E86D58] text-white'}`}>
                        <Icon name={latest.ok === null ? 'clock' : latest.ok ? 'check' : 'x'} /></span>
                    <div className="min-w-0">
                        <p className="font-mono text-base font-extrabold truncate">{latest.code}</p>
                        <p className="text-xs font-bold truncate">{latest.ok === null ? 'Sending…' : latest.msg || (latest.ok ? 'OK' : 'Not accepted')}</p>
                    </div>
                </div>)}

            <ul className="mx-4 mt-2 flex flex-col" data-recent>
                {recent.slice(1).map(s => (
                    <li key={s.id} className="flex items-center gap-2 py-2 border-b border-gray-200/70 text-xs">
                        <span className={`w-2 h-2 rounded-full flex-shrink-0 ${s.ok === null ? 'bg-gray-300' : s.ok ? 'bg-emerald-500' : 'bg-[#E86D58]'}`}></span>
                        <span className="font-mono font-bold">{s.code}</span>
                        <span className="text-gray-400 truncate">{s.ok === null ? 'sending…' : s.msg}</span>
                    </li>))}
            </ul>

            <form className="mx-4 mt-auto mb-[max(1rem,env(safe-area-inset-bottom))] pt-4 flex gap-2" onSubmit={(e) => { e.preventDefault(); send(typed); setTyped(''); }}>
                <input className="field flex-1 font-mono uppercase placeholder:normal-case placeholder:font-sans" value={typed} onChange={e => setTyped(e.target.value)} placeholder="Or type a code" aria-label="Type a code" autoComplete="off" enterKeyHint="send" />
                <button className="btn btn-dark" disabled={!typed.trim()}>Send</button>
            </form>
        </div>
    );
}
