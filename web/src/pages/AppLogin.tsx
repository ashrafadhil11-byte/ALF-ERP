// Sign-in inside the installed phone app (Login.tsx shows this only there):
//   PIN       this phone has a PIN (also after signing out): "Welcome back" + keypad; "Use password instead"
//   password  first time on this phone (or after 5 wrong PINs): username + password
//   set PIN   only when this phone has no PIN yet: 6 digits, then once more to confirm; "Not now" skips it
// A password sign-in on a phone that has a PIN keeps that PIN. ChangePin (profile) sets a new one.
import { useEffect, useLayoutEffect, useState } from 'react';
import { usePublicPage } from '../lib/publicPage';
import { buzz } from '../lib/haptic';
import { changePin, device, dropDevice, keepSignIn, pinSignIn, renewPin, setupPin, PIN_LENGTH, type SignIn } from '../lib/appLock';

const CORAL = '#D55C48', PLUM = '#3B1F5E';
// the sign-in screen: deep navy, with the logo's orange and purple as a gradient
const NAVY = '#0D2330', ORANGE = '#EE7E05', PURPLE = '#703280';
const LOGO_GRADIENT = `linear-gradient(120deg, ${ORANGE} 0%, #C2502F 45%, ${PURPLE} 100%)`;

/** The page's own colour, also behind the phone's clock (the iPhone home-screen app tints that area from the page), and
 *  the browser bar colour. Put back when the screen closes. */
function usePageColor(color: string) {
    useLayoutEffect(() => {
        const html = document.documentElement, body = document.body;
        const meta = document.querySelector('meta[name="theme-color"]');
        const before = { html: html.style.backgroundColor, body: body.style.backgroundColor, meta: meta?.getAttribute('content') };
        html.style.backgroundColor = color; body.style.backgroundColor = color; meta?.setAttribute('content', color);
        return () => {
            html.style.backgroundColor = before.html; body.style.backgroundColor = before.body;
            if (meta && before.meta) meta.setAttribute('content', before.meta);
        };
    }, [color]);
}
/** iPhone keeps a zoom it made on a text box (under 16px) on the next screen: undo it when the screen changes. */
export function resetZoom() {
    const m = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
    (document.activeElement as HTMLElement | null)?.blur?.();
    if (!m) return;
    const was = m.content;
    if (/maximum-scale/.test(was)) return;
    m.content = `${was}, maximum-scale=1`;
    setTimeout(() => { m.content = was; }, 400);
}
const initials = (n: string) => n.trim().split(/\s+/).slice(0, 2).map(w => w[0]?.toUpperCase() || '').join('') || 'AF';
const first = (n: string) => n.trim().split(/\s+/)[0] || '';
const nextPage = () => {
    const next = new URLSearchParams(location.search).get('next') || '';
    return next.startsWith('/app/') && !next.startsWith('/app/login') && !/[\s\\]/.test(next) ? next : '/app/super-dashboard';
};

function Dots({ n, shake }: { n: number; shake?: boolean }) {
    return (
        <div className={`flex justify-center gap-3.5 my-6 ${shake ? 'animate-[pinshake_0.35s]' : ''}`} data-pin-dots={n} aria-hidden="true">
            {Array.from({ length: PIN_LENGTH }, (_, i) => (
                <span key={i} className="w-3.5 h-3.5 rounded-full border-2 transition-colors" style={{ borderColor: CORAL, background: i < n ? CORAL : 'transparent' }} />
            ))}
        </div>
    );
}

function Keypad({ onKey, disabled }: { onKey: (k: string) => void; disabled?: boolean }) {
    const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'del'];
    return (
        <div className="grid grid-cols-3 gap-x-6 gap-y-3.5 justify-center mx-auto w-max touch-manipulation" data-keypad>
            {keys.map((k, i) => k === '' ? <span key={i} /> : (
                <button key={i} type="button" disabled={disabled} onClick={() => onKey(k)} aria-label={k === 'del' ? 'Delete' : k}
                    className={`w-[4.5rem] h-[4.5rem] rounded-full flex items-center justify-center text-2xl font-semibold text-gray-900 select-none touch-manipulation transition-transform active:scale-90 disabled:opacity-40 ${k === 'del' ? 'bg-transparent' : 'bg-[#F3F3F5] active:bg-[#E7E7EA]'}`}>
                    {k === 'del'
                        ? <svg className="w-7 h-7" fill="none" stroke="currentColor" strokeWidth="1.8" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M21 5H9l-6 7 6 7h12a1 1 0 001-1V6a1 1 0 00-1-1zM17 9l-6 6M11 9l6 6" /></svg>
                        : k}
                </button>
            ))}
        </div>
    );
}

/** Typing a PIN: keypad, plus the phone's own number keys. Calls done() when it has 6 digits. */
function usePin(done: (pin: string) => void, busy: boolean) {
    const [pin, setPin] = useState('');
    const key = (k: string) => {
        if (busy) return;
        buzz('tap');
        setPin(p => {
            const v = k === 'del' ? p.slice(0, -1) : (p + k).slice(0, PIN_LENGTH);
            if (v.length === PIN_LENGTH && p.length < PIN_LENGTH) setTimeout(() => done(v), 120);
            return v;
        });
    };
    useEffect(() => {
        const on = (e: KeyboardEvent) => { if (/^\d$/.test(e.key)) key(e.key); else if (e.key === 'Backspace') key('del'); };
        window.addEventListener('keydown', on);
        return () => window.removeEventListener('keydown', on);
    });
    return { pin, key, clear: () => setPin('') };
}

const Screen = ({ children }: { children: React.ReactNode }) => (
    <div className="min-h-[100dvh] w-full bg-white flex flex-col text-gray-900" style={{ paddingTop: 'env(safe-area-inset-top)', paddingBottom: 'env(safe-area-inset-bottom)' }}>{children}</div>
);

function PinUnlock({ name, onPassword }: { name: string; onPassword: () => void }) {
    const [busy, setBusy] = useState(false), [err, setErr] = useState(''), [shake, setShake] = useState(false);
    const p = usePin(async (pin) => {
        setBusy(true); setErr('');
        try { await pinSignIn(pin); buzz('ok'); window.location.replace(nextPage()); }
        catch (e) {
            const forget = (e as { forget?: boolean }).forget;
            setErr((e as Error).message); setShake(true); buzz('error'); setTimeout(() => setShake(false), 400); p.clear(); setBusy(false);
            if (forget) setTimeout(onPassword, 1600);
        }
    }, busy);
    return (
        <Screen>
            <div className="flex-1 flex flex-col items-center text-center px-6 pt-14" data-app-login="pin">
                <span className="w-[4.5rem] h-[4.5rem] rounded-full text-white flex items-center justify-center text-2xl font-bold" style={{ background: PLUM }}>{initials(name)}</span>
                <h1 className="mt-4 text-[22px] font-bold">{name ? `Welcome back, ${first(name)}` : 'Welcome back'}</h1>
                <p className="text-sm text-gray-500 mt-1">{busy ? 'Signing in…' : 'Enter your PIN to continue'}</p>
                <Dots n={p.pin.length} shake={shake} />
                <p className="h-5 -mt-3 mb-4 text-xs font-semibold" style={{ color: CORAL }} role="alert">{err}</p>
                <Keypad onKey={p.key} disabled={busy} />
            </div>
            <button type="button" onClick={onPassword} className="mx-auto mb-7 mt-4 text-sm font-semibold px-4 py-2" style={{ color: PLUM }}>Use password instead</button>
        </Screen>
    );
}

function SetPin({ name, refresh }: { name: string; refresh: string }) {
    const [firstPin, setFirstPin] = useState(''), [busy, setBusy] = useState(false), [err, setErr] = useState(''), [shake, setShake] = useState(false);
    const fail = (m: string) => { setErr(m); setShake(true); buzz('error'); setTimeout(() => setShake(false), 400); };
    const p = usePin(async (pin) => {
        if (!firstPin) { setFirstPin(pin); setErr(''); p.clear(); return; }
        if (pin !== firstPin) { fail('The PINs did not match. Start again.'); setFirstPin(''); p.clear(); return; }
        setBusy(true);
        try { await setupPin(pin, refresh, name); buzz('ok'); window.location.replace(nextPage()); }
        catch (e) { fail((e as Error).message); setFirstPin(''); p.clear(); setBusy(false); }
    }, busy);
    return (
        <Screen>
            <div className="flex-1 flex flex-col items-center text-center px-6 pt-14" data-app-login="setpin">
                <span className="w-16 h-16 rounded-[1.25rem] flex items-center justify-center" style={{ background: '#FFF0EC', color: CORAL }}>
                    <svg className="w-8 h-8" fill="none" stroke="currentColor" strokeWidth="1.8" viewBox="0 0 24 24"><rect x="4" y="10" width="16" height="11" rx="2" /><path d="M8 10V7a4 4 0 018 0v3" /><path d="M9 15.5h.01M12 15.5h.01M15 15.5h.01" strokeLinecap="round" strokeWidth="2.6" /></svg>
                </span>
                <h1 className="mt-4 text-[22px] font-bold">{firstPin ? 'Confirm your PIN' : 'Set your PIN'}</h1>
                <p className="text-sm text-gray-500 mt-1 max-w-[16rem]">{busy ? 'Saving…' : firstPin ? 'Enter the same 6 digits again.' : '6 digits. Use it to sign in again on this phone.'}</p>
                <Dots n={p.pin.length} shake={shake} />
                <p className="h-5 -mt-3 mb-4 text-xs font-semibold" style={{ color: CORAL }} role="alert">{err}</p>
                <Keypad onKey={p.key} disabled={busy} />
            </div>
            <button type="button" onClick={() => window.location.replace(nextPage())} className="mx-auto mb-7 mt-4 text-sm font-semibold text-gray-500 px-4 py-2">Not now</button>
        </Screen>
    );
}

function PasswordSignIn({ onSignedIn, hasPin }: { onSignedIn: (r: SignIn, username: string) => void; hasPin: boolean }) {
    const [username, setUsername] = useState(''), [password, setPassword] = useState('');
    const [show, setShow] = useState(false), [busy, setBusy] = useState(false), [err, setErr] = useState('');
    const submit = async (e: React.FormEvent) => {
        e.preventDefault(); setBusy(true); setErr('');
        try {
            const res = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password, device: true }) });
            const r = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(r.error || 'Could not sign in.');
            if (!r.access_token) throw new Error('Invalid response from server. Missing security token.');
            onSignedIn(r, username);
        } catch (e2) { setErr((e2 as Error).message); setBusy(false); }
    };
    const field = 'w-full h-[3.25rem] pl-11 pr-4 rounded-2xl bg-[#F6F6F8] border border-[#ECECEF] text-base text-gray-900 placeholder-gray-400 focus:outline-none focus:ring-2 focus:border-transparent';
    return (
        <div className="min-h-[100dvh] w-full flex flex-col" style={{ background: NAVY }} data-app-login="password">
            {/* the logo's orange and purple as soft light on the navy: a small orange glow in the top-right corner that runs up
                into the clock area, purple low on the left. Plain gradients (blurred layers drew a box around the logo on iPhone) */}
            <div className="px-7 pb-14 text-white" style={{
                paddingTop: 'calc(env(safe-area-inset-top) + 3rem)',
                backgroundImage: `radial-gradient(13rem 11rem at 100% 0%, ${ORANGE}66, ${ORANGE}1f 45%, transparent 75%), radial-gradient(18rem 15rem at 0% 100%, ${PURPLE}80, transparent 70%)`
            }}>
                {/* navy header: the logo with white letters */}
                <img src="/assets/LOGO%20BG%20B.svg" alt="Al-Farha Cargo" className="h-14 w-auto object-contain" />
                <span className="block mt-5 h-[3px] w-14 rounded-full" style={{ background: LOGO_GRADIENT }} aria-hidden="true" />
                <p className="mt-3 text-sm text-white/75">Staff app · sign in to start</p>
            </div>
            <form onSubmit={submit} className="relative z-10 flex-1 -mt-6 rounded-t-[1.75rem] bg-white px-6 pt-7 flex flex-col gap-3.5" style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 1.5rem)' }}>
                <h2 className="text-lg font-bold text-gray-900 mb-1">Welcome back</h2>
                {err && <p className="text-sm text-red-600 bg-red-50 border border-red-100 rounded-xl px-3 py-2.5" role="alert">{err}</p>}
                <label className="relative block">
                    <span className="sr-only">Username</span>
                    <svg className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-400" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" /></svg>
                    <input id="username" className={field} style={{ ['--tw-ring-color' as string]: ORANGE }} placeholder="Username" autoComplete="username" autoCapitalize="none" required value={username} onChange={e => setUsername(e.target.value)} />
                </label>
                <label className="relative block">
                    <span className="sr-only">Password</span>
                    <svg className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-400" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 018 0v4" /></svg>
                    <input id="password" type={show ? 'text' : 'password'} className={`${field} !pr-12`} style={{ ['--tw-ring-color' as string]: ORANGE }} placeholder="Password" autoComplete="current-password" required value={password} onChange={e => setPassword(e.target.value)} />
                    <button type="button" onClick={() => setShow(s => !s)} className="absolute right-3 top-1/2 -translate-y-1/2 p-1.5 text-gray-400" aria-label={show ? 'Hide password' : 'Show password'}>
                        <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">{show ? <path d="M3 3l18 18M10.6 10.6a2 2 0 002.8 2.8M9.9 5.1A9.8 9.8 0 0112 5c4.5 0 8.3 2.9 9.5 7a10 10 0 01-2.6 4.2M6.6 6.6A10 10 0 002.5 12c1.3 4.1 5 7 9.5 7 1.6 0 3.1-.4 4.4-1" /> : <><path d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" /><path d="M2.5 12C3.7 7.9 7.5 5 12 5s8.3 2.9 9.5 7c-1.2 4.1-5 7-9.5 7s-8.3-2.9-9.5-7z" /></>}</svg>
                    </button>
                </label>
                <button type="submit" disabled={busy} className="mt-2 h-[3.25rem] rounded-2xl text-white text-[15px] font-semibold shadow-[0_14px_28px_-14px_rgba(112,50,128,0.9)] active:scale-[0.98] transition-transform disabled:opacity-70" style={{ background: LOGO_GRADIENT }}>
                    {busy ? 'Signing in…' : 'Sign in'}
                </button>
                <p className="text-center text-xs text-gray-400">Forgot password? Ask your admin.</p>
                {!hasPin && (
                    <div className="mt-auto flex items-center gap-2.5 rounded-2xl px-3.5 py-3 text-xs" style={{ background: '#FFF6F3', color: '#9A3B2C' }}>
                        <svg className="w-5 h-5 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth="1.8" viewBox="0 0 24 24"><path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3z" /><rect x="9" y="11" width="6" height="5" rx="1" /><path d="M10.5 11V9.5a1.5 1.5 0 013 0V11" /></svg>
                        After this, a 6-digit PIN signs you in on this phone.
                    </div>
                )}
            </form>
        </div>
    );
}

export function AppLogin() {
    usePublicPage('login', 'bg-white antialiased', 'Sign in - Al-Farha Cargo');
    const d = device();
    const [step, setStep] = useState<'pin' | 'password' | 'setpin'>(d ? 'pin' : 'password');
    const [setup, setSetup] = useState<{ name: string; refresh: string } | null>(null);
    usePageColor((step === 'pin' && d) || (step === 'setpin' && setup) ? '#ffffff' : NAVY);
    useEffect(() => { resetZoom(); }, [step]);
    if (step === 'pin' && d) return <PinUnlock name={d.name} onPassword={() => setStep('password')} />;
    if (step === 'setpin' && setup) return <SetPin name={setup.name} refresh={setup.refresh} />;
    return <PasswordSignIn hasPin={!!d} onSignedIn={async (r, username) => {
        keepSignIn(r);
        const name = r.name || username;
        // the PIN is set once: a phone that has one keeps it
        if (r.refresh_token && d && await renewPin(r.refresh_token, name)) { window.location.replace(nextPage()); return; }
        dropDevice();
        if (r.refresh_token) { setSetup({ name, refresh: r.refresh_token }); setStep('setpin'); }
        else window.location.replace(nextPage());
    }} />;
}

/** Profile → Change PIN (installed app): current PIN (or the password, if forgotten), then the new PIN twice. */
export function ChangePin({ onClose }: { onClose: (changed: boolean) => void }) {
    const [step, setStep] = useState<'current' | 'password' | 'new' | 'confirm'>('current');
    const [check, setCheck] = useState<{ pin: string } | { password: string } | null>(null);
    const [newPin, setNewPin] = useState(''), [password, setPassword] = useState('');
    const [busy, setBusy] = useState(false), [err, setErr] = useState(''), [shake, setShake] = useState(false);
    useEffect(() => { resetZoom(); }, [step]);
    const fail = (m: string) => { setErr(m); setShake(true); buzz('error'); setTimeout(() => setShake(false), 400); };
    const save = async (c: { pin: string } | { password: string }, pin: string) => {
        setBusy(true);
        try { await changePin(c, pin); onClose(true); }
        catch (e) {
            const x = e as Error & { forget?: boolean; status?: number };
            setBusy(false); fail(x.message);
            if (x.forget) { setTimeout(() => onClose(false), 1800); return; }
            // a wrong current PIN or password: ask for it again
            if (x.status === 401) { setCheck(null); setNewPin(''); setStep('pin' in c ? 'current' : 'password'); }
            else { setNewPin(''); setStep('new'); }
        }
    };
    const p = usePin(async (pin) => {
        p.clear();
        if (step === 'current') { setCheck({ pin }); setErr(''); setStep('new'); return; }
        if (step === 'new') { setNewPin(pin); setErr(''); setStep('confirm'); return; }
        if (pin !== newPin) { fail('The PINs did not match. Start again.'); setNewPin(''); setStep('new'); return; }
        if (check) await save(check, pin);
    }, busy || step === 'password');
    const title = { current: 'Enter your current PIN', password: 'Enter your password', new: 'Choose a new PIN', confirm: 'Confirm your new PIN' }[step];
    const hint = busy ? 'Saving…' : { current: 'The 6 digits you sign in with.', password: 'Your account password, to set a new PIN.', new: '6 digits. Not 111111 or 123456.', confirm: 'Enter the same 6 digits again.' }[step];
    return (
        <div className="fixed inset-0 z-[70] bg-white flex flex-col text-gray-900 overscroll-contain" role="dialog" aria-modal="true" aria-label="Change PIN"
            style={{ paddingTop: 'env(safe-area-inset-top)', paddingBottom: 'env(safe-area-inset-bottom)' }} data-change-pin={step}>
            <div className="flex justify-end px-3 pt-2">
                <button type="button" onClick={() => onClose(false)} className="w-11 h-11 rounded-full flex items-center justify-center text-gray-500 touch-manipulation" aria-label="Close">
                    <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" d="M6 18L18 6M6 6l12 12" /></svg>
                </button>
            </div>
            <div className="flex-1 flex flex-col items-center text-center px-6 pt-4">
                <span className="w-16 h-16 rounded-[1.25rem] flex items-center justify-center" style={{ background: '#FFF0EC', color: CORAL }}>
                    <svg className="w-8 h-8" fill="none" stroke="currentColor" strokeWidth="1.8" viewBox="0 0 24 24"><rect x="4" y="10" width="16" height="11" rx="2" /><path d="M8 10V7a4 4 0 018 0v3" /><path d="M9 15.5h.01M12 15.5h.01M15 15.5h.01" strokeLinecap="round" strokeWidth="2.6" /></svg>
                </span>
                <h1 className="mt-4 text-[22px] font-bold">{title}</h1>
                <p className="text-sm text-gray-500 mt-1 max-w-[17rem]">{hint}</p>
                {step === 'password' ? (
                    <form className="w-full max-w-sm mt-6 flex flex-col gap-3" onSubmit={e => { e.preventDefault(); if (!password) return; setCheck({ password }); setPassword(''); setErr(''); setStep('new'); }}>
                        <input type="password" autoComplete="current-password" autoFocus value={password} onChange={e => setPassword(e.target.value)} placeholder="Password" aria-label="Password"
                            className="w-full h-[3.25rem] px-4 rounded-2xl bg-[#F6F6F8] border border-[#ECECEF] text-base focus:outline-none focus:ring-2" style={{ ['--tw-ring-color' as string]: ORANGE }} />
                        <p className="h-5 text-xs font-semibold" style={{ color: CORAL }} role="alert">{err}</p>
                        <button type="submit" className="h-[3.25rem] rounded-2xl text-white font-semibold" style={{ background: LOGO_GRADIENT }}>Next</button>
                    </form>
                ) : (<>
                    <Dots n={p.pin.length} shake={shake} />
                    <p className="h-5 -mt-3 mb-4 text-xs font-semibold" style={{ color: CORAL }} role="alert">{err}</p>
                    <Keypad onKey={p.key} disabled={busy} />
                </>)}
            </div>
            {step === 'current' && (
                <button type="button" onClick={() => { setErr(''); setStep('password'); }} className="mx-auto mb-7 mt-4 text-sm font-semibold px-4 py-2" style={{ color: PLUM }}>Forgot your PIN? Use your password</button>
            )}
        </div>
    );
}
